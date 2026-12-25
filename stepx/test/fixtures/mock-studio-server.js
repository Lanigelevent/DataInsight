/* =============================================================================
 * stepx/test/fixtures/mock-studio-server.js —— Step Studio 的离线忠实复刻（门禁用）
 *
 * 照 `mock-mcp-server.js` / `mock-mcp-stdio.js` 的先例：把站点在这一条链路上
 * **真实用到的形状**复刻出来（HTTP 三件套 + 一条最小 WS 帧读写），让 CI 在
 * 不联网、不带任何真实 cookie 的前提下，把 model-studio.js 的取舍逐条验到。
 *
 * 刻意不复用 model-studio.js 的帧编解码：复刻件若和被测件共用同一段代码，
 * 帧写错了会互相抵消。这里独立实现；门禁另用 Node 内置 WebSocket 当外部裁判
 * 连上来收同一段脚本，三方对照。
 *
 * 用法：
 *   const mock = await createMockStudio({ requireCookie: true, setCookies: ['_uticket=r2; Path=/'] })
 *   ... mock.baseUrl / mock.wsUrl / mock.state / await mock.close()
 * ============================================================================= */
'use strict';

const http = require('node:http');
const net = require('node:net');
const { createHash } = require('node:crypto');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DEFAULT_COOKIE = 'DSESSIONID=test-session; _uticket=test-ticket';

/**
 * 地址自我证明（EX-10 第 7 步）：`listen(0)` 之后，先用一条**裸 TCP** 连接确认这个
 * 随机端口真的连得上去，再把地址交给被测客户端。
 *
 * 为什么要有：没有这一步，"mock 夹具没起来"与"被测客户端把地址拼错了"会红成同一条，
 * 而这两种红的修法完全相反（前者修夹具，后者修客户端）。裸连只做一次、只做连接，
 * 不重试、不发业务请求——它负责的是"归因能分开"，不是"让偶发失败变绿"。
 */
function probeReachable(port, ms = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let settled = false;
    const finish = (ok, why) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, why: why || '' });
    };
    socket.setTimeout(ms);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, `裸 TCP 在 ${ms}ms 内没连上`));
    socket.once('error', (e) => finish(false, e.message));
  });
}

/** 每次 createMockStudio 的自检记录（门禁据此判断"证明真的发生过"，不是只在代码里写着）。 */
const selfProofLog = [];

/* 夹具自己那侧的**在位台账**（D7-T-FLAKE-1）。每枚桩自证可达之后登记一条，`state` 是活引用，
 * 所以门禁事后还能读到"这枚桩这一窗里到底收到过几笔回环交换"。
 * 为什么由夹具记而不是由判据文案记：通道③要分的是"回环这一跳没走通"与"走通了但值不对"，
 * 而这两件事在判据文案里可能长成同一条"值不符"——只有**挨打的那一侧**能证明挨没挨打。
 * 台账只交读数（端口 + 收到过什么），不下判断：判断住在 stepx/test/evidence-state.js。 */
const stubLedger = [];

/* ---------------------------------------------------------------- WS 帧编解码 */

function writeFrame(socket, opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || ''), 'utf8');
  const length = data.length;
  let header;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length <= 0xffff) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  socket.write(Buffer.concat([header, data]));
}

/** 解出客户端帧（客户端必须掩码）；返回 {frames:[{fin,opcode,payload}], rest}。 */
function readFrames(buffer) {
  const frames = [];
  let rest = buffer;
  for (;;) {
    if (rest.length < 2) break;
    const first = rest[0];
    const second = rest[1];
    const fin = (first & 0x80) !== 0;
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (rest.length < 4) break;
      length = rest.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (rest.length < 10) break;
      length = Number(rest.readBigUInt64BE(2));
      offset = 10;
    }
    const maskLength = masked ? 4 : 0;
    if (rest.length < offset + maskLength + length) break;
    const mask = masked ? rest.subarray(offset, offset + 4) : null;
    offset += maskLength;
    const payload = Buffer.from(rest.subarray(offset, offset + length));
    if (mask) {
      for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    }
    rest = rest.subarray(offset + length);
    frames.push({ fin, opcode, payload });
  }
  return { frames, rest };
}

/* ---------------------------------------------------------------- mock 主体 */

/**
 * @param {object} options
 *   requireCookie  HTTP 必须带 expectedCookie 里的键值（默认 false）
 *   requireCookieWs 只要求 WS 握手带 cookie（默认 false；与 requireCookie 是"或"）
 *   expectedCookie 期望的 cookie 头（默认 DEFAULT_COOKIE）
 *   setCookies     每次 /api/chat-models 回的 Set-Cookie 行
 *   chatModels     /api/chat-models 的 items（默认与真实站点的三个 id 同形）
 *   script         每回合脚本：数组或 (send, index) => spec；
 *                  spec = {chunks:[{kind,delta}], sessionId, fail:{reason}, duplicate:true, ctxFull:true}
 *   chunkDelayMs   分片之间的间隔（默认 0）
 *   echoCookieOn401 401 时把请求里的 cookie 原样回显（专测脱敏）
 *   forceChatModelsStatus /chat-models 一律回这个状态码，并把请求 cookie 原样回显。
 *                  用于考"非鉴权错误"的脱敏：401 的文案是固定串、不带 body，
 *                  只有 5xx 预览分支才会把服务端回显的内容带进错误串。
 */
async function createMockStudio(options = {}) {
  const state = {
    cookie: String(options.expectedCookie || DEFAULT_COOKIE),
    requireCookie: options.requireCookie === true,
    requireCookieWs: options.requireCookieWs === true,
    requests: [],
    sends: [],
    patches: [],
    deletes: [],
    projects: new Map(),
    projectSeq: 0,
    turnSeq: 0,
    /* 握手成功的 WS 升级计数（累计，不随断开回落）。`sockets` 是活集合，连接一断就少一格，
     * 拿它当"这一窗里到底有没有一次回环走通过"的读数会读成 0 ⇒ 把真走通的那一轮洗成缺口。 */
    upgrades: 0,
    seq: 0,
    sockets: new Set(),
    closeReason: '',
  };
  const script = options.script;
  const chunkDelayMs = Number.isFinite(options.chunkDelayMs) ? options.chunkDelayMs : 0;

  const chatModels = Array.isArray(options.chatModels)
    ? options.chatModels
    : [
        { id: 'auto', name: 'Auto', isDefault: true },
        { id: 'step-5-preview', name: 'Step 5 Preview' },
        { id: 'deepseek-flash[1m]', name: 'DeepSeek V4.1 Flash' },
      ];

  const cookieOk = (header) => {
    if (!state.requireCookie) return true;
    const text = String(header || '');
    return state.cookie.split(';').every((part) => {
      const item = part.trim();
      return item && text.includes(item);
    });
  };
  const cookieOkWs = (header) => {
    if (!state.requireCookie && !state.requireCookieWs) return true;
    const text = String(header || '');
    return state.cookie.split(';').every((part) => {
      const item = part.trim();
      return item && text.includes(item);
    });
  };

  const sendJson = (res, status, body, extraHeaders = {}) => {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      /* 每个 mock 都是独立端口的短命服务：不让客户端 keep-alive 复用连接，
       * 否则端口被操作系统复用时 undici 可能拿旧池里的死连接报 "fetch failed"。 */
      connection: 'close',
      ...extraHeaders,
    });
    res.end(text);
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }
      state.requests.push({
        method: req.method,
        path: req.url,
        cookie: req.headers.cookie || '',
        body,
      });
      if (!cookieOk(req.headers.cookie)) {
        const echo = options.echoCookieOn401 ? { echo: req.headers.cookie || '' } : {};
        sendJson(res, 401, { error: 'unauthorized', ...echo });
        return;
      }
      const pathname = String(req.url || '').split('?')[0];
      if (req.method === 'GET' && pathname === '/api/chat-models') {
        if (Number.isInteger(options.forceChatModelsStatus)) {
          sendJson(res, options.forceChatModelsStatus, {
            error: 'upstream boom（服务端把请求头回显在这里，正是要防的那类泄漏）',
            echo: req.headers.cookie || '',
          });
          return;
        }
        const headers = {};
        const setCookies = Array.isArray(options.setCookies) ? options.setCookies : [];
        if (setCookies.length) headers['set-cookie'] = setCookies;
        /* 站点轮换 cookie 后会接受新值：mock 也要跟着收，否则客户端采纳了反而过不了鉴权。 */
        if (state.requireCookie && setCookies.length) {
          for (const line of setCookies) {
            const matched = /^([^=;\s]+)=([^;]*)/.exec(String(line));
            if (!matched) continue;
            state.cookie = state.cookie
              .split(';')
              .map((part) => part.trim())
              .filter((part) => part && !part.startsWith(`${matched[1]}=`))
              .concat(`${matched[1]}=${matched[2]}`)
              .join('; ');
          }
        }
        sendJson(res, 200, { items: chatModels }, headers);
        return;
      }
      if (req.method === 'GET' && pathname === '/api/identity/me') {
        sendJson(res, 200, { userId: 'u_test', nickname: '测试账号' });
        return;
      }
      if (req.method === 'POST' && pathname === '/api/projects') {
        state.projectSeq += 1;
        const id = `p_${state.projectSeq}`;
        state.projects.set(id, { id, model: (body && body.model) || 'auto', name: (body && body.name) || '' });
        sendJson(res, 200, { project: { id } });
        return;
      }
      const projectPath = /^\/api\/projects\/([^/]+)$/.exec(pathname);
      if (projectPath && req.method === 'PATCH') {
        const id = decodeURIComponent(projectPath[1]);
        state.patches.push({ id, model: (body && body.model) || '' });
        if (state.projects.has(id)) state.projects.get(id).model = (body && body.model) || state.projects.get(id).model;
        sendJson(res, 200, { ok: true });
        return;
      }
      if (projectPath && req.method === 'DELETE') {
        const id = decodeURIComponent(projectPath[1]);
        state.deletes.push(id);
        state.projects.delete(id);
        sendJson(res, 200, { ok: true });
        return;
      }
      sendJson(res, 404, { error: 'not-found', path: pathname });
    });
  });

  server.on('upgrade', (req, socket) => {
    const pathname = String(req.url || '').split('?')[0];
    if (pathname !== '/ws') {
      socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
      return;
    }
    /* 批 D7-T-CHANNEL-1 的**可控形状**：HTTP 那一路照常应答，WS 这一跳直接断连。
     * 立它的唯一理由是——2026-11-01 那次 `gates` 16/17（D5-T-245）正是这个形状：
     * 目录/项目请求都落到了桩上，失败的是模型那一跳，而当时通道③的锁②把两路**加总**成
     * 一个 `received`，加总那一刻就丢了"哪一路没通"，于是这一格按设计留红。
     * 有了它，验收就不必等自然复现（**D5-T-237 的基线教训**：约 9 次里才红 2 次，
     * "跑五次没红"证明不了任何事）。只给测试用，默认关。 */
    if (options.rejectUpgrade === true) {
      socket.destroy();
      return;
    }
    if (!cookieOkWs(req.headers.cookie)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\n\r\n');
      return;
    }
    const key = String(req.headers['sec-websocket-key'] || '');
    const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    state.sockets.add(socket);
    state.upgrades += 1;
    let buffer = Buffer.alloc(0);
    const closeSocket = () => {
      state.sockets.delete(socket);
      try {
        socket.end();
      } catch {
        /* 已断开 */
      }
    };
    socket.on('close', () => state.sockets.delete(socket));
    socket.on('error', () => state.sockets.delete(socket));
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const decoded = readFrames(buffer);
      buffer = decoded.rest;
      for (const frame of decoded.frames) {
        if (frame.opcode === 0x8) {
          writeFrame(socket, 0x8, Buffer.alloc(0));
          closeSocket();
          continue;
        }
        if (frame.opcode === 0x9) {
          writeFrame(socket, 0xa, frame.payload);
          continue;
        }
        if (frame.opcode !== 0x1) continue;
        let message;
        try {
          message = JSON.parse(frame.payload.toString('utf8'));
        } catch {
          continue;
        }
        handleWsMessage(socket, message, closeSocket);
      }
    });
  });

  function nextTurnSpec(send, index) {
    if (typeof script === 'function') return script(send, index) || {};
    if (Array.isArray(script) && script.length) return script[Math.min(index, script.length - 1)] || {};
    return { chunks: [{ kind: 'text', delta: '{"tool":"finish","args":{"report":"默认回复"}}' }] };
  }

  function emitFrame(socket, frame, duplicate) {
    const text = JSON.stringify(frame);
    writeFrame(socket, 0x1, text);
    if (duplicate) writeFrame(socket, 0x1, text);
  }

  function handleWsMessage(socket, message, closeSocket) {
    const type = message && message.type;
    if (type === 'ping') {
      emitFrame(socket, { type: 'pong' });
      return;
    }
    if (type === 'project.switch') {
      return;
    }
    if (type === 'chat.interrupt') {
      state.sends.push({ interrupted: true, projectId: message.projectId, sessionId: message.sessionId || null });
      emitFrame(socket, {
        type: 'turn.failed',
        turnId: message.turnId,
        payload: { turnFailed: { reason: 'interrupted' } },
      });
      return;
    }
    if (type !== 'chat.send') return;
    const chatSend = (message.payload && message.payload.chatSend) || {};
    const blocks = (chatSend.doc && chatSend.doc.blocks) || [];
    const text = blocks.map((block) => (block && block.text) || '').join('\n');
    const turnIndex = state.turnSeq;
    state.turnSeq += 1;
    const send = {
      projectId: message.projectId,
      sessionId: message.sessionId || null,
      model: chatSend.model || '',
      turnId: message.turnId || '',
      text,
      at: Date.now(),
    };
    state.sends.push(send);
    const spec = nextTurnSpec(send, turnIndex) || {};
    const sessionId = spec.sessionId || send.sessionId || 's_1';
    emitFrame(socket, { type: 'ack', turnId: send.turnId, sessionId });

    if (spec.fail) {
      emitFrame(socket, {
        type: 'turn.failed',
        turnId: send.turnId,
        sessionId,
        payload: { turnFailed: spec.fail },
      });
      return;
    }
    const chunks = Array.isArray(spec.chunks) ? spec.chunks : [];
    const sendChunk = (index) => {
      if (index >= chunks.length) {
        if (spec.ctxFull) {
          emitFrame(socket, {
            type: 'context.update',
            sessionId,
            payload: { contextUpdate: { totalTokens: 96, maxTokens: 100, percentage: 96 } },
          });
        }
        emitFrame(socket, { type: 'turn.completed', turnId: send.turnId, sessionId });
        return;
      }
      const chunk = chunks[index] || {};
      state.seq += 1;
      emitFrame(
        socket,
        {
          type: 'message.append',
          turnId: send.turnId,
          sessionId,
          seq: state.seq,
          payload: { messageAppend: { kind: chunk.kind || 'text', delta: chunk.delta || '' } },
        },
        spec.duplicate === true,
      );
      if (chunkDelayMs > 0) setTimeout(() => sendChunk(index + 1), chunkDelayMs);
      else sendChunk(index + 1);
    };
    sendChunk(0);
  }

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  /* 交给被测客户端**之前**先自证地址可连（理由见 probeReachable 的注释）。 */
  const proof = await probeReachable(port);
  if (!proof.ok) {
    throw new Error(
      `mock 夹具自检失败：listen(0) 之后裸 TCP 连不上 127.0.0.1:${port}（${proof.why}）` +
        '——这是夹具问题，不该算在被测客户端头上（红例要能归因到正确的那一侧）',
    );
  }
  selfProofLog.push({ port });
  stubLedger.push({ port, state, since: Date.now() });

  return {
    port,
    selfProof: proof,
    baseUrl: `http://127.0.0.1:${port}`,
    /* 与真实站点同形：DATAINSIGHT_STUDIO_BASE 要含 /api 前缀（真实值是
     * https://studio.stepx.com/api）。门禁若只给裸 host，测的就是一个不存在的入口。 */
    apiUrl: `http://127.0.0.1:${port}/api`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    state,
    close() {
      state.closeReason = 'closed';
      for (const socket of state.sockets) {
        try {
          socket.destroy();
        } catch {
          /* 已断开 */
        }
      }
      state.sockets.clear();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

module.exports = { createMockStudio, DEFAULT_COOKIE, WS_GUID, selfProofLog, stubLedger };
