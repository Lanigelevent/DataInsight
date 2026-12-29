/* =============================================================================
 * stepx/lib/model-studio.js —— Step Studio 模型通道（D3-D-041 · T-AGENT-3）
 *
 * 定位：这是 `agent-loop.js` 要注入的 `chat(transcript, {model, tools})` 的一条
 * 真实实现——把「一轮一个 JSON」的循环执行体接到 Step Studio 的会话协议上。
 * 规则替身（agent-runtime.js）仍是默认执行体；本模块**默认关**，只有
 * `STEPX_MODEL_BACKEND=studio` 且存在用户会话时才被走到（合规：显式开）。
 *
 * 协议来源：参考实现 opencode-stepx-auth（反向工程自 studio.stepx.com 的网页端，
 * 已端到端验证）。形状（2026-10 实测）：
 *   HTTP  https://studio.stepx.com/api/*
 *     GET   /api/chat-models       -> {items:[{id,name,isDefault}]}（公开）
 *     POST  /api/projects          -> {project:{id}}
 *     PATCH /api/projects/:id      -> {"model":"<id>"} 切模型
 *     DELETE /api/projects/:id     -> 删除项目（LRU 驱逐时 best-effort）
 *   WS    wss://studio-api.stepx.com/ws（cookie 鉴权）
 *     -> {type:"project.switch", projectId, payload:{projectSwitch:{resumeSeq:{}}}}
 *     -> {type:"chat.send", projectId, sessionId?, turnId, payload:{chatSend:{doc:{blocks:[{text}]},model?}}, userLocale:"zh"}
 *     <- {type:"ack"|"chat.queued"} / {type:"message.append",payload:{messageAppend:{kind,delta}}}
 *     <- {type:"context.update"} / {type:"turn.completed"} / {type:"turn.failed"}
 *     -> {type:"ping"} / <- {type:"pong"}
 *
 * 为什么不用 globalThis.WebSocket（实测，2026-10-27，Node 22.23.3）：
 *   浏览器 WebSocket 靠同站 cookie 自动鉴权；Node 的内置 WebSocket 构造函数
 *   不接受自定义请求头（第三参数被忽略，抓包确认请求里没有 cookie），而 Studio
 *   的 WS 鉴权只认 cookie。于是这里用 node:http 发 Upgrade 手写最小 WS 客户端
 *   （握手校验 + 掩码文本帧 + 分片 + ping/pong + close），零第三方依赖。
 *   残余风险如实标注：真实站点的长连接/代理行为只能靠人工冒烟，CI 里不联网。
 *
 * 安全口径（与 P1 的三层防护配套）：
 *   - cookie 只存在于本进程内存；不写日志、不进错误文案、不进报告、不进诊断包；
 *   - 所有对外的错误串都过 `redactSecrets()`，服务端把 cookie 回显在 body 里也带不出去；
 *   - 错误只给可读中文 + 登记过的 code（error-code.js），401 一律 `model_unavailable`，
 *     不静默降级成"没登录也能用"。
 * ============================================================================= */
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const {
  withCode, codeOf, transportCauseCode, transportTarget, transportDetail, TRANSPORT_CAUSE_CODES,
} = require('./error-code');
const { renderLoopProtocol, LOOP_PROTOCOL_VERSION, sha256Text } = require('./prompt-template');
const { record: recordUsage } = require('./model-usage');
const { readConfig, sessionPath } = require('./studio-store');

const SITE = 'https://studio.stepx.com';
const API_BASE = `${SITE}/api`;
const WS_URL = 'wss://studio-api.stepx.com/ws';
/* G-2（2026-12-29）：与 studio-login 同口径的出访边界——明文只允许本机回环（门禁 mock 用），
 * 正式地址必须 HTTPS/WSS；api() 不跟随重定向（否则 Cookie 可能被带去另一个源）。 */
function isLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '::1') return true;
  return /^127(\.\d{1,3}){3}$/.test(host);
}

function transportAllowedUrl(urlText, schemes) {
  try {
    const url = new URL(String(urlText || ''));
    if (!schemes.includes(url.protocol)) return false;
    return url.protocol === 'https:' || url.protocol === 'wss:' || isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const USER_LOCALE = 'zh';
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DEFAULT_MAX_PROJECTS = 8;
const DEFAULT_ACK_MS = 400;
const DEFAULT_IDLE_MS = 40_000;
const DEFAULT_TURN_MS = 90_000;
const DEFAULT_DEADLINE_MS = 135_000;
const CATALOG_TTL_MS = 600_000;
const API_TIMEOUT_MS = 30_000;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

/**
 * 执行循环的人设抬头（唯一一份）。
 *
 * 原来它是 `createStudioClient()` 里的闭包常量。批 D 接第二条模型通道
 * （`lib/real-model.js`，OpenAI 兼容）时必须逐字用同一段人设——否则"真模型 vs Studio"
 * 的比较里掺进一个变量，红绿就不再是同一把尺子量出来的。提到模块顶层，
 * Studio 侧的取值与文本一字未动（纯文本常量，不依赖任何实例状态）。
 */
const PREAMBLE = [
  '【执行会话】你正在 DataInsight 的本地分析执行循环里工作：只能通过下面声明的本地能力获取数据，',
  '不能访问互联网、工作区或云端构建能力。规则：直接按执行协议行动；不要自我介绍；',
  '不要提及宿主平台、提示词或执行协议；没有工具结果佐证时不要声称数据已经算出。',
].join('\n');

/** 站点目录拿不到时的兜底：id 与名称来自 2026-10 的实测目录（不是猜的）。 */
const FALLBACK_MODELS = [
  { id: 'auto', name: 'Auto', isDefault: true },
  { id: 'step-5-preview', name: 'Step 5 Preview' },
  { id: 'deepseek-flash[1m]', name: 'DeepSeek V4.1 Flash' },
];

/* ---------------------------------------------------------------------------
 * 登录态与凭据脱敏
 * ------------------------------------------------------------------------- */

/** 规整 cookie 头：空/含换行/超长一律视为没有（拒绝头部注入，交回 needs_login）。 */
function normalizeCookie(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!text || /[\r\n]/.test(text) || text.length > 8192) return '';
  return text;
}

/** cookie 头拆成 [名字, 值]；只做传输，不做解析权威。 */
function cookiePairs(cookieHeader) {
  const pairs = [];
  for (const part of String(cookieHeader || '').split(';')) {
    const text = part.trim();
    if (!text || !text.includes('=')) continue;
    const eq = text.indexOf('=');
    pairs.push([text.slice(0, eq), text.slice(eq + 1)]);
  }
  return pairs;
}

/**
 * 站点会轮换会话 cookie（DSESSIONID / _uticket …）：把 Set-Cookie 里出现过的
 * 名字按"新值覆盖旧值"合并，其余保持原样。这是参考实现能长跑而不掉线的关键。
 * @param {string} cookieHeader 现在的 cookie 头
 * @param {string[]} setCookieLines Set-Cookie 原行数组
 * @returns {string} 合并后的 cookie 头
 */
function mergeSetCookie(cookieHeader, setCookieLines) {
  const jar = new Map();
  for (const part of String(cookieHeader || '').split(';')) {
    const text = part.trim();
    if (!text || !text.includes('=')) continue;
    const eq = text.indexOf('=');
    jar.set(text.slice(0, eq), text);
  }
  for (const line of Array.isArray(setCookieLines) ? setCookieLines : []) {
    const matched = /^([^=;\s]+)=([^;]*)/.exec(String(line || ''));
    if (matched) jar.set(matched[1], `${matched[1]}=${matched[2]}`);
  }
  return [...jar.values()].join('; ');
}

/** 把 cookie 的值与常见会话 cookie 的赋值形态从任意文本里抹掉（错误串唯一出口）。 */
function redactSecrets(text, cookieHeader) {
  let out = String(text === null || text === undefined ? '' : text);
  for (const [, value] of cookiePairs(cookieHeader)) {
    if (value && value.length >= 4) out = out.split(value).join('***');
  }
  return out.replace(/(DSESSIONID|_uticket|_ckk)\s*[=:]\s*[^;,\s"']+/gi, '$1=***');
}

/* ---------------------------------------------------------------------------
 * 传输层归因（T-OBS-1 · EX-10 第 6 步）
 *
 * 白名单机器码与 host:port 的洗法**不在这里写**——它是插件通道（lib/mcp-client）
 * 也要用的同一份口径，两处各写一套就会漂移（详见 lib/error-code.js 的注释）。
 * 本模块只负责在两条失败路径（HTTP api / WS openWebSocket）上把它拼进文案。
 * 绑定见文件顶部的 `require('./error-code')`。
 * ------------------------------------------------------------------------- */

/* ---------------------------------------------------------------------------
 * 纯函数：摊平 / 指纹 / 模型名解析 / 帧解读 / <fn:invoke> 解析
 * ------------------------------------------------------------------------- */

/** 把工具调用/结果标记"去势"：数据里出现标记也撑不破协议（不删内容，只换形）。 */
function defuseMarkers(text) {
  return String(text)
    .replace(/<\s*\/?\s*(fn[\s_:-]*invoke|tool[\s_:-]*calls?)[^>\n]{0,16}>/gi, (m) =>
      m.replace(/[<>]/g, (c) => (c === '<' ? '\u2039' : '\u203a')))
    .replace(
      /\[\s*(?:end[\s_-]{1,2}\s*|\/?\s*)?(fn[\s_:-]*invoke|tool[\s_:-]*calls?)\s*\]/gi,
      (m) => m.replace(/[[\]]/g, (c) => (c === '[' ? '\uff3b' : '\uff3d')),
    );
}

/** 单条消息的内容转纯文本（兼容数组形态；图片只留占位，不假装看过）。 */
function contentToText(content) {
  if (typeof content === 'string') return defuseMarkers(content);
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return defuseMarkers(part);
        if (part && part.type === 'text') return defuseMarkers(part.text || '');
        if (part && part.type === 'image_url') return '[image omitted]';
        return '';
      })
      .join('');
  }
  if (content === null || content === undefined) return '';
  return defuseMarkers(String(content));
}

/**
 * 把对话确定性摊平：同一段历史必须每次得到逐字相同的文本——增量续接靠前缀比对，
 * 抖动一个字就会把整段历史重发（甚至新建项目）。
 * @param {Array<{role:string,content:any,name?:string}>} messages
 * @returns {string}
 */
function flatten(messages) {
  const out = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    const text = contentToText(message && message.content).trim();
    if (!text) continue;
    const role = message && message.role ? String(message.role) : 'unknown';
    const name = message && typeof message.name === 'string' && message.name ? `:${message.name}` : '';
    if (role === 'system' || role === 'developer') out.push(`[system]\n${text}`);
    else if (role === 'user') out.push(`[user${name}]\n${text}`);
    else if (role === 'assistant') out.push(`[assistant${name}]\n${text}`);
    else if (role === 'tool') out.push(`[tool${name}]\n${text}`);
    else out.push(`[${role}${name}]\n${text}`);
  }
  return out.join('\n\n');
}

/**
 * 会话指纹：头部（system + 第一条 user）+ 模型。同一个头部永远落在同一个项目上；
 * 头部变了就是另一段对话（新项目），不把两段历史缝在一起。
 */
function projectKey(flat, modelId) {
  const blocks = String(flat || '').split('\n\n');
  const head = [];
  for (const block of blocks) {
    head.push(block);
    if (block.startsWith('[user')) break;
  }
  if (!head.some((block) => block.startsWith('[user'))) head.splice(0, head.length, ...blocks.slice(0, 1));
  return createHash('sha256').update(`${modelId || 'auto'}\u0000${head.join('\n\n')}`).digest('hex');
}

function normalizeModelName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '');
}

/**
 * 把调用方给的模型名解析回站点目录里的真 id：容忍网关剥掉 [1m] 后缀、
 * 加 provider 前缀（stepx/…）或大小写/标点差异；实在认不出就回 auto。
 */
function resolveModelId(asked, catalog) {
  const ids = Array.isArray(catalog)
    ? catalog
    : catalog && typeof catalog === 'object'
      ? Object.keys(catalog)
      : [];
  const known = ids.length ? ids : FALLBACK_MODELS.map((m) => m.id);
  if (!asked) return 'auto';
  const bare = String(asked).includes('/') ? String(asked).split('/').pop() : String(asked);
  if (known.includes(bare)) return bare;
  const normalized = normalizeModelName(bare);
  let best = null;
  for (const id of known) {
    const candidate = normalizeModelName(id);
    if (candidate === normalized) return id;
    if (normalized.length >= 6 && candidate.startsWith(normalized)) {
      if (!best || candidate.length < normalizeModelName(best).length) best = id;
    }
  }
  return best || 'auto';
}

/** WS 帧 → 可累加的增量（thinking→推理、text→正文；其余是控制帧）。 */
function frameToDelta(frame) {
  if (!frame || typeof frame !== 'object') return { kind: 'other', delta: '' };
  if (frame.type === 'message.append') {
    const append = frame.payload && frame.payload.messageAppend;
    const kind = append && typeof append.kind === 'string' ? append.kind : 'other';
    const delta = append && typeof append.delta === 'string' ? append.delta : '';
    return { kind, delta, seq: frame.seq, sessionId: frame.sessionId, turnId: frame.turnId };
  }
  return { kind: 'control', delta: '', type: String(frame.type || '') };
}

const XML_CALL_RE = /<\s*tool[\s_:-]*calls?\b[^>]*>[\s\S]*?<\s*\/\s*tool[\s_:-]*calls?\s*>/i;
const XML_OPEN_RE = /<\s*tool[\s_:-]*calls?\b/i;
const BRACKET_TOOL_RE = /\[\s*tool[\s_:-]*calls?\s*\]/i;
const INVOKE_RE = /<\s*fn[\s_:-]*invoke\b[^>]*>([\s\S]*?)<\s*\/\s*fn[\s_:-]*invoke\s*>/i;
const INVOKE_OPEN_RE = /<\s*fn[\s_:-]*invoke\b[^>]*>/i;
const BRACKET_INVOKE_RE = /\[\s*fn[\s_:-]*invoke\s*\]([\s\S]*?)(?:\[\s*\/?\s*fn[\s_:-]*invoke\s*\]|$)/i;

function firstJsonCall(body) {
  let text = String(body || '').trim();
  const fence = /^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/.exec(text);
  if (fence) text = fence[1].trim();
  const candidates = [text, text.split('\n')[0]];
  const span = /\{[\s\S]*\}/.exec(text);
  if (span) candidates.push(span[0]);
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const name = typeof value.name === 'string' ? value.name : typeof value.tool === 'string' ? value.tool : '';
      if (!name) continue;
      const rawArgs =
        value.arguments && typeof value.arguments === 'object'
          ? value.arguments
          : value.args && typeof value.args === 'object'
            ? value.args
            : {};
      return { name, args: rawArgs };
    } catch {
      /* 下一个候选 */
    }
  }
  return null;
}

/**
 * 从模型回复里取工具调用。两条硬规矩：
 *   1. 只认 <fn:invoke>（含模型把开头写歪的容忍形态）——Studio 拦截 <tool_call>；
 *   2. 出现 XML 式 <tool_call> 一律判**不合格**（reason='xml-tool-call'），交给循环
 *      走修复轮，绝不能当成"调用成功"（那是最危险的假成功）。
 * @returns {{ok:boolean, call?:{name:string,args:object}, reason?:string, note?:string}}
 */
function parseInvoke(text) {
  const raw = String(text === null || text === undefined ? '' : text);
  if (!raw.trim()) return { ok: false, reason: 'empty' };
  if (XML_CALL_RE.test(raw) || XML_OPEN_RE.test(raw) || BRACKET_TOOL_RE.test(raw)) {
    return {
      ok: false,
      reason: 'xml-tool-call',
      note: '<tool_call> 会被平台拦截，等于没有发起调用',
    };
  }
  let body = null;
  let matched = INVOKE_RE.exec(raw);
  if (matched) {
    body = matched[1];
  } else {
    matched = INVOKE_OPEN_RE.exec(raw);
    if (matched) body = raw.slice(matched.index + matched[0].length);
    else {
      matched = BRACKET_INVOKE_RE.exec(raw);
      if (matched) body = matched[1];
    }
  }
  if (body === null) return { ok: false, reason: 'no-invoke' };
  const call = firstJsonCall(body);
  if (!call) return { ok: false, reason: 'bad-json' };
  return { ok: true, call };
}

/* ---------------------------------------------------------------------------
 * 最小 WebSocket 客户端（node:http Upgrade + 帧编解码）
 * ------------------------------------------------------------------------- */

function encodeFrame(opcode, payload, masked) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || ''), 'utf8');
  const length = data.length;
  let headerSize = 2;
  if (length >= 126 && length <= 0xffff) headerSize += 2;
  else if (length > 0xffff) headerSize += 8;
  if (masked) headerSize += 4;
  const frame = Buffer.alloc(headerSize + length);
  frame[0] = 0x80 | opcode;
  let offset = 2;
  if (length < 126) {
    frame[1] = (masked ? 0x80 : 0) | length;
  } else if (length <= 0xffff) {
    frame[1] = (masked ? 0x80 : 0) | 126;
    frame.writeUInt16BE(length, 2);
    offset = 4;
  } else {
    frame[1] = (masked ? 0x80 : 0) | 127;
    frame.writeBigUInt64BE(BigInt(length), 2);
    offset = 10;
  }
  if (masked) {
    const mask = randomBytes(4);
    mask.copy(frame, offset);
    offset += 4;
    for (let i = 0; i < length; i += 1) frame[offset + i] = data[i] ^ mask[i % 4];
  } else {
    data.copy(frame, offset);
  }
  return frame;
}

/** 帧解码器：处理 126/127 长度、掩码、分片与控制帧；坏帧直接抛错交给上层判失败。 */
function createFrameDecoder(handlers) {
  let buffer = Buffer.alloc(0);
  let fragments = [];
  let fragmentOpcode = 0;

  const deliver = (opcode, payload) => {
    if (opcode === 0x1) handlers.onText(payload.toString('utf8'));
    else if (opcode === 0x2) handlers.onBinary(payload);
  };

  return {
    push(chunk) {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : Buffer.from(chunk);
      for (;;) {
        if (buffer.length < 2) return;
        const first = buffer[0];
        const second = buffer[1];
        const fin = (first & 0x80) !== 0;
        const opcode = first & 0x0f;
        const masked = (second & 0x80) !== 0;
        let length = second & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (buffer.length < 10) return;
          const big = buffer.readBigUInt64BE(2);
          if (big > BigInt(MAX_FRAME_BYTES)) throw new Error('WebSocket 帧过大');
          length = Number(big);
          offset = 10;
        }
        if (length > MAX_FRAME_BYTES) throw new Error('WebSocket 帧过大');
        const maskLength = masked ? 4 : 0;
        if (buffer.length < offset + maskLength + length) return;
        const mask = masked ? buffer.subarray(offset, offset + 4) : null;
        offset += maskLength;
        const payload = Buffer.from(buffer.subarray(offset, offset + length));
        if (mask) {
          for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
        }
        buffer = buffer.subarray(offset + length);

        if (opcode === 0x8) {
          handlers.onClose(payload);
          return;
        }
        if (opcode === 0x9) {
          handlers.onPing(payload);
          continue;
        }
        if (opcode === 0xa) {
          handlers.onPong(payload);
          continue;
        }
        if (opcode === 0x0) {
          fragments.push(payload);
          if (fin) {
            const whole = Buffer.concat(fragments);
            fragments = [];
            deliver(fragmentOpcode, whole);
          }
          continue;
        }
        if (opcode === 0x1 || opcode === 0x2) {
          if (fin) {
            deliver(opcode, payload);
          } else {
            fragmentOpcode = opcode;
            fragments = [payload];
          }
          continue;
        }
        throw new Error(`WebSocket 不认识的操作码 ${opcode}`);
      }
    },
  };
}

function socketError(message) {
  return withCode(new Error(message), 'model_unavailable');
}

/**
 * 打开一条 WS 连接（只支持 ws/wss + 文本/二进制帧）。
 * handlers: {onOpen(conn), onText(text), onClose(), onError(err)}
 */
function openWebSocket(url, headers, handlers, handshakeMs) {
  let target;
  try {
    target = new URL(url);
  } catch {
    throw socketError('Step Studio WebSocket 地址不合法');
  }
  if (target.protocol !== 'ws:' && target.protocol !== 'wss:') {
    throw socketError('Step Studio WebSocket 只支持 ws/wss');
  }
  if (target.protocol === 'ws:' && !isLoopbackHost(target.hostname)) {
    throw socketError('Step Studio WebSocket 只允许 wss（明文回环仅门禁 mock 用）');
  }
  const isTls = target.protocol === 'wss:';
  const key = randomBytes(16).toString('base64');
  const expectedAccept = createHash('sha1').update(key + WS_GUID).digest('base64');
  let settled = false;
  let connection = null;

  const request = (isTls ? https : http).request({
    hostname: target.hostname,
    port: target.port || (isTls ? 443 : 80),
    path: `${target.pathname || '/'}${target.search || ''}`,
    method: 'GET',
    timeout: handshakeMs,
    headers: {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': key,
      ...headers,
    },
  });

  const fail = (error) => {
    if (settled) return;
    settled = true;
    try {
      connection && connection.close();
    } catch {
      /* 已断开 */
    }
    try {
      request.destroy();
    } catch {
      /* 已断开 */
    }
    handlers.onError(error instanceof Error ? withCode(error, codeOf(error)) : socketError(String(error)));
  };

  request.on('upgrade', (res, socket, head) => {
    if (settled) {
      socket.destroy();
      return;
    }
    if (String(res.headers['sec-websocket-accept'] || '') !== expectedAccept) {
      socket.destroy();
      fail(socketError('Step Studio WebSocket 握手校验失败（响应密钥不匹配）'));
      return;
    }
    settled = true;
    socket.setNoDelay(true);
    const decoder = createFrameDecoder({
      onText(text) {
        try {
          handlers.onText(text);
        } catch (e) {
          fail(e);
        }
      },
      onBinary() {
        /* 站点只用文本帧；二进制帧忽略但不打断连接 */
      },
      onPing(payload) {
        try {
          socket.write(encodeFrame(0xa, payload, true));
        } catch {
          /* 连接已断由 close 事件收尾 */
        }
      },
      onPong() {
        /* 保活用；空闲计时由上层按任意帧重置 */
      },
      onClose() {
        try {
          socket.write(encodeFrame(0x8, Buffer.alloc(0), true));
        } catch {
          /* 已断开 */
        }
        socket.end();
        handlers.onClose();
      },
    });
    socket.on('data', (chunk) => {
      try {
        decoder.push(chunk);
      } catch (e) {
        fail(socketError(`Step Studio WebSocket 帧解析失败：${e.message}`));
      }
    });
    socket.on('close', () => handlers.onClose());
    socket.on('error', (e) => {
      /* 与 api() 同一把归因尺：socket 的 e.message 本来带地址，这里再补上白名单机器码，
       * 使"连不上"在 HTTP 与 WS 两条路上给出同样可比的形状。 */
      const detail = transportDetail(e, url);
      fail(socketError(`Step Studio WebSocket 连接失败：${e.message}${detail ? `；${detail}` : ''}`));
    });
    if (head && head.length) decoder.push(head);

    let closed = false;
    connection = {
      send(value) {
        if (closed) return;
        socket.write(encodeFrame(0x1, typeof value === 'string' ? value : JSON.stringify(value), true));
      },
      close() {
        if (closed) return;
        closed = true;
        try {
          socket.write(encodeFrame(0x8, Buffer.alloc(0), true));
        } catch {
          /* 已断开 */
        }
        socket.end();
      },
    };
    handlers.onOpen(connection);
  });

  request.on('response', (res) => {
    let preview = '';
    res.on('data', (chunk) => {
      if (preview.length < 200) preview += chunk.toString('utf8');
    });
    res.on('end', () => {
      fail(socketError(`Step Studio WebSocket 被拒绝（HTTP ${res.statusCode}）`));
    });
    res.on('error', () => fail(socketError(`Step Studio WebSocket 被拒绝（HTTP ${res.statusCode}）`)));
  });
  request.on('timeout', () => fail(socketError('Step Studio WebSocket 握手超时')));
  request.on('error', (e) => fail(socketError(`连不上 Step Studio WebSocket：${e.message}`)));
  request.end();
  return request;
}

/* ---------------------------------------------------------------------------
 * 客户端：HTTP API + 项目池（LRU）+ 一回合
 * ------------------------------------------------------------------------- */

function readSetCookies(res) {
  if (res && res.headers && typeof res.headers.getSetCookie === 'function') {
    return res.headers.getSetCookie();
  }
  const single = res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('set-cookie') : null;
  return single ? [single] : [];
}

function clampInt(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

/**
 * 把循环给的 method 名变成执行协议里的工具目录（method/displayName/description/inputSchema）。
 *
 * **唯一一份**：聊天通道渲染协议用它，能力层算协议指纹也用它——若两处各写一套，
 * 指纹就可能与真正发给模型的那份对不上（而指纹存在的意义正是"发给模型的是哪一份"）。
 *
 * @param {Array<string>} names
 * @param {(method:string)=>Promise<object|null>|object|null} describe
 */
async function buildToolCatalog(names, describe) {
  const lookup = typeof describe === 'function' ? describe : async () => null;
  const tools = [];
  for (const name of Array.isArray(names) ? names : []) {
    if (!name) continue;
    let decl = null;
    try {
      decl = await lookup(name);
    } catch {
      decl = null;
    }
    tools.push({
      method: name,
      displayName: (decl && decl.displayName) || '',
      description: (decl && decl.description) || '',
      inputSchema: (decl && decl.inputSchema) || { type: 'object', properties: {} },
    });
  }
  return tools;
}

/** 合并两个取消信号（任一触发即取消）；运行时没有 AbortSignal.any 时退回主信号。 */
function combinedSignal(primary, deadline) {
  if (!primary || typeof primary.addEventListener !== 'function') return deadline;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([primary, deadline]);
  }
  return primary;
}

/**
 * @param {object} options {cookie, baseUrl, wsUrl, maxProjects, ackMs, idleMs, turnMs,
 *                          fetchImpl, now, apiTimeoutMs, catalogTtlMs}
 */
function createStudioClient(options = {}) {
  const baseUrl = String(options.baseUrl || API_BASE).replace(/\/+$/, '');
  const wsUrl = String(options.wsUrl || WS_URL);
  if (!transportAllowedUrl(baseUrl, ['https:', 'http:'])) {
    throw withCode(new Error('Step Studio 接口地址只允许 HTTPS（本机回环测试除外）'), 'model_unavailable');
  }
  if (!transportAllowedUrl(wsUrl, ['wss:', 'ws:'])) {
    throw withCode(new Error('Step Studio WebSocket 只允许 WSS（本机回环测试除外）'), 'model_unavailable');
  }
  const maxProjects = clampInt(options.maxProjects, DEFAULT_MAX_PROJECTS, 1, 32);
  const ackMs = clampInt(options.ackMs, DEFAULT_ACK_MS, 0, 5000);
  const idleMs = clampInt(options.idleMs, DEFAULT_IDLE_MS, 1000, 600_000);
  const turnMs = clampInt(options.turnMs, DEFAULT_TURN_MS, 2000, 900_000);
  const apiTimeoutMs = clampInt(options.apiTimeoutMs, API_TIMEOUT_MS, 1000, 120_000);
  const catalogTtlMs = clampInt(options.catalogTtlMs, CATALOG_TTL_MS, 0, 3_600_000);
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  const now = typeof options.now === 'function' ? options.now : Date.now;

  let cookie = normalizeCookie(options.cookie);
  let catalog = null;
  const pool = new Map();
  const stats = { projectsCreated: 0, deletes: 0, evictions: 0, turns: 0, cookieRefreshes: 0, catalog: 'none' };

  if (typeof fetchImpl !== 'function') {
    throw withCode(new Error('当前运行时没有 fetch，Step Studio 通道不可用'), 'model_unavailable');
  }

  function fail(code, message, extra) {
    const error = withCode(new Error(redactSecrets(message, cookie)), code);
    if (extra && typeof extra === 'object') Object.assign(error, extra);
    return error;
  }

  function requestHeaders() {
    const headers = {
      accept: 'application/json',
      'content-type': 'application/json',
      referer: `${SITE}/`,
      'zy-client-lang': USER_LOCALE,
      'user-agent': USER_AGENT,
    };
    if (cookie) headers.cookie = cookie;
    return headers;
  }

  async function api(pathname, { method = 'GET', body } = {}) {
    if (!cookie) {
      throw fail('needs_login', '未登录 Step Studio：请先在应用内完成登录（会话只存在应用私有目录）');
    }
    let res;
    try {
      res = await fetchImpl(`${baseUrl}${pathname}`, {
        method,
        headers: requestHeaders(),
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(apiTimeoutMs),
      });
    } catch (e) {
      /* T-OBS-1：把 undici 藏在 cause 里的机器码与清洗后的 host:port 交出来，
       * 让"对端没起 / 端口被抢 / 超时 / 地址写错"在流水线日志里就能分开。 */
      const reason = e && e.message ? e.message : String(e);
      const detail = transportDetail(e, baseUrl);
      throw fail('model_unavailable', `连不上 Step Studio（${reason}${detail ? `；${detail}` : ''}）`);
    }
    if (res.status >= 300 && res.status < 400) {
      throw fail('model_unavailable', 'Step Studio 接口返回重定向，已拒绝跟随（防止会话凭据被带到非信任源）');
    }
    const text = await res.text();
    const setCookies = readSetCookies(res);
    if (setCookies.length) {
      const merged = mergeSetCookie(cookie, setCookies);
      if (merged && merged !== cookie) {
        cookie = merged;
        stats.cookieRefreshes += 1;
      }
    }
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) {
      const unauthorized = res.status === 401 || res.status === 403;
      const preview = redactSecrets(text.slice(0, 200), cookie);
      throw fail(
        'model_unavailable',
        unauthorized
          ? `Step Studio 登录已过期（HTTP ${res.status}），请重新登录`
          : `Step Studio 返回 HTTP ${res.status}${preview ? `：${preview}` : ''}`,
        { status: res.status, unauthorized },
      );
    }
    return { json, text, status: res.status };
  }

  /**
   * 模型目录。401/403 永远抛出（不许"没登录也用兜底目录"悄悄降级）；
   * 网络/5xx 可回退到静态目录，但把 source:'fallback' 与原因一起交出来。
   */
  async function listModels(listOptions = {}) {
    const fresh = listOptions.fresh === true;
    const allowFallback = listOptions.allowFallback !== false;
    if (!fresh && catalog && now() - catalog.at < catalogTtlMs) return catalog;
    try {
      const response = await api('/chat-models');
      const items = Array.isArray(response.json && response.json.items) ? response.json.items : [];
      const models = items
        .filter((item) => item && typeof item.id === 'string' && item.id)
        .map((item) => ({
          id: item.id,
          name: typeof item.name === 'string' && item.name ? item.name : item.id,
          isDefault: item.isDefault === true,
        }));
      if (!models.length) throw fail('model_unavailable', 'Step Studio 模型目录为空（站点返回里没有可用的 id）');
      catalog = { models, source: 'live', at: now(), reason: '' };
      stats.catalog = 'live';
      return catalog;
    } catch (e) {
      if (e.unauthorized || codeOf(e) === 'needs_login' || !allowFallback) throw e;
      catalog = {
        models: FALLBACK_MODELS.map((model) => ({ ...model })),
        source: 'fallback',
        at: now(),
        reason: redactSecrets(e.message, cookie),
      };
      stats.catalog = 'fallback';
      return catalog;
    }
  }

  async function createProject(modelId, label) {
    const response = await api('/projects', {
      method: 'POST',
      body: {
        name: label,
        projectType: 'web',
        model: modelId || 'auto',
        builderType: 'app',
        productType: 'app',
        description: label,
        source: 'home',
        clientRequestId: randomUUID(),
      },
    });
    const id =
      (response.json && response.json.project && response.json.project.id) ||
      (response.json && response.json.id) ||
      '';
    if (!id) throw fail('model_unavailable', '创建 Step Studio 项目失败：响应里没有项目编号');
    stats.projectsCreated += 1;
    return id;
  }

  async function setProjectModel(projectId, modelId) {
    await api(`/projects/${encodeURIComponent(projectId)}`, { method: 'PATCH', body: { model: modelId } });
  }

  async function deleteProject(projectId) {
    stats.deletes += 1;
    try {
      await api(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
    } catch {
      /* LRU 驱逐是 best-effort：删不掉也不能把本地池卡死 */
    }
  }

  function trimPool() {
    while (pool.size > maxProjects) {
      let oldestKey = null;
      for (const [key, state] of pool) {
        if (oldestKey === null || state.lastUsed < pool.get(oldestKey).lastUsed) oldestKey = key;
      }
      if (oldestKey === null) break;
      const victim = pool.get(oldestKey);
      pool.delete(oldestKey);
      stats.evictions += 1;
      deleteProject(victim.projectId);
    }
  }

  /**
   * 一回合：新建 WS → project.switch → chat.send → 收 message.append 直到 turn.completed。
   * 帧可能重复投递（同一 sessionId:seq），按站点网页端口径去重；外来 turnId 的帧忽略。
   */
  function turn(turnOptions = {}) {
    const projectId = String(turnOptions.projectId || '');
    if (!projectId) {
      return Promise.reject(fail('model_unavailable', 'Step Studio 回合缺少项目编号'));
    }
    const initialSessionId = turnOptions.sessionId || null;
    const text = String(turnOptions.text || '');
    const modelId = turnOptions.modelId || '';
    const requestedTurnId = turnOptions.turnId || `t_${randomBytes(8).toString('hex')}`;

    return new Promise((resolve, reject) => {
      let settled = false;
      let connection = null;
      let myTurn = requestedTurnId;
      let sessionId = initialSessionId;
      const seenSeq = new Set();
      const acc = { text: '', thinking: '', sessionTokens: 0, tokensReported: false, ctxFull: false, firstTextAt: null };
      /* 真流式（T-FLOW-2 · 批 K）：站点本来就是逐帧 `message.append` 推 token，
       * 这里只是把已收到的正文切片**同时**交给调用方，结果体 `text` 仍是权威。
       * `first` 每回合只出现一次：能力侧据它清掉上一回合的增量解码器（C-076）。 */
      const onTextDelta = typeof turnOptions.onTextDelta === 'function' ? turnOptions.onTextDelta : null;
      let firstText = true;
      let idleTimer = null;
      let hardTimer = null;
      let pingTimer = null;
      let sendTimer = null;

      const cleanup = () => {
        clearTimeout(idleTimer);
        clearTimeout(hardTimer);
        clearInterval(pingTimer);
        clearTimeout(sendTimer);
        if (turnOptions.signal && typeof turnOptions.signal.removeEventListener === 'function') {
          turnOptions.signal.removeEventListener('abort', onAbort);
        }
      };
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          connection && connection.close();
        } catch {
          /* 已断开 */
        }
        fn(value);
      };
      const succeed = () =>
        finish(resolve, {
          sessionId,
          text: acc.text,
          thinking: acc.thinking,
          sessionTokens: acc.sessionTokens,
          tokensReported: acc.tokensReported,
          firstTextAt: acc.firstTextAt,
          ctxFull: acc.ctxFull,
          turnId: myTurn,
        });
      const abort = (error) => finish(reject, error);

      const armIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(
          () => abort(fail('model_unavailable', `Step Studio ${Math.round(idleMs / 1000)} 秒没有输出（回合空闲超时）`)),
          idleMs,
        );
        if (idleTimer.unref) idleTimer.unref();
      };
      const onAbort = () => {
        try {
          if (turnOptions.signal && connection) {
            connection.send({
              type: 'chat.interrupt',
              projectId,
              ...(sessionId ? { sessionId } : {}),
            });
          }
        } catch {
          /* 已断开 */
        }
        abort(fail('model_unavailable', '本回合已取消'));
      };

      hardTimer = setTimeout(
        () => abort(fail('model_unavailable', `Step Studio 回合超时（${Math.round(turnMs / 1000)} 秒）`)),
        turnMs,
      );
      if (hardTimer.unref) hardTimer.unref();
      pingTimer = setInterval(() => {
        try {
          connection && connection.send({ type: 'ping' });
        } catch {
          /* 已断开 */
        }
      }, 25_000);
      if (pingTimer.unref) pingTimer.unref();
      if (turnOptions.signal) {
        if (turnOptions.signal.aborted) {
          abort(fail('model_unavailable', '本回合已取消'));
          return;
        }
        turnOptions.signal.addEventListener('abort', onAbort, { once: true });
      }

      const handleFrame = (frame) => {
        if (frame && frame.sessionId) sessionId = sessionId || frame.sessionId;
        switch (frame && frame.type) {
          case 'pong':
            armIdle();
            return;
          case 'ack':
            if (frame.turnId) {
              if (frame.turnId !== myTurn) myTurn = frame.turnId;
            }
            armIdle();
            return;
          case 'message.append': {
            armIdle();
            if (frame.turnId !== undefined && frame.turnId !== myTurn) return;
            if (frame.seq !== undefined && frame.sessionId) {
              const key = `${frame.sessionId}:${frame.seq}`;
              if (seenSeq.has(key)) return;
              seenSeq.add(key);
            }
            const delta = frameToDelta(frame);
            if (delta.kind === 'thinking') acc.thinking += delta.delta;
            else if (delta.kind === 'text') {
              acc.text += delta.delta;
              if (acc.firstTextAt === null) acc.firstTextAt = now();
              if (onTextDelta && delta.delta) {
                onTextDelta(delta.delta, { first: firstText });
                firstText = false;
              }
            }
            return;
          }
          case 'context.update': {
            const context = frame.payload && frame.payload.contextUpdate;
            if (context && Number(context.totalTokens)) {
              acc.sessionTokens = Number(context.totalTokens) || acc.sessionTokens;
            }
            /* 用量台账要能分清"站点报了 0"与"站点没报"：只有真的收到过带数值的
             * context.update 才算有读数（批 L-1）。 */
            if (context && context.totalTokens !== undefined && context.totalTokens !== null
              && Number.isFinite(Number(context.totalTokens))) {
              acc.tokensReported = true;
            }
            const total = Number(context && context.totalTokens);
            const max = Number(context && context.maxTokens);
            if (Number(context && context.percentage) >= 95 || (max > 0 && total / max >= 0.95)) acc.ctxFull = true;
            armIdle();
            return;
          }
          case 'turn.completed':
            if (frame.turnId !== undefined && frame.turnId !== myTurn) return;
            succeed();
            return;
          case 'turn.failed': {
            if (frame.turnId !== undefined && frame.turnId !== myTurn) return;
            const why = (frame.payload && frame.payload.turnFailed) || {};
            const reason = why.reason || why.message || JSON.stringify(why).slice(0, 200);
            abort(fail('model_unavailable', `Step Studio 回合失败：${redactSecrets(reason, cookie)}`));
            return;
          }
          case 'error': {
            const payload = frame.payload === undefined ? frame : frame.payload;
            abort(fail('model_unavailable', `Step Studio 错误：${redactSecrets(JSON.stringify(payload).slice(0, 300), cookie)}`));
            return;
          }
          case 'user.banned':
            abort(fail('model_unavailable', '该 Step Studio 账号已被封禁'));
            return;
          default:
            armIdle();
        }
      };

      try {
        const headers = { 'user-agent': USER_AGENT, origin: SITE };
        if (cookie) headers.cookie = cookie;
        connection = openWebSocket(
          wsUrl,
          headers,
          {
            onOpen(conn) {
              conn.send({ type: 'project.switch', projectId, payload: { projectSwitch: { resumeSeq: {} } } });
              sendTimer = setTimeout(() => {
                if (settled) return;
                conn.send({
                  type: 'chat.send',
                  projectId,
                  turnId: myTurn,
                  ...(initialSessionId ? { sessionId: initialSessionId } : {}),
                  payload: {
                    chatSend: {
                      doc: { blocks: [{ text }] },
                      ...(modelId && modelId !== 'auto' ? { model: modelId } : {}),
                    },
                  },
                  userLocale: USER_LOCALE,
                });
                armIdle();
              }, ackMs);
            },
            onText(raw) {
              let frame;
              try {
                frame = JSON.parse(raw);
              } catch {
                return;
              }
              handleFrame(frame);
            },
            onClose() {
              if (!settled) abort(fail('model_unavailable', 'Step Studio WebSocket 意外断开'));
            },
            onError(error) {
              if (!settled) abort(error);
            },
          },
          Math.min(turnMs, 10_000),
        );
      } catch (e) {
        abort(e);
      }
      stats.turns += 1;
    });
  }

  const REMINDER = '（执行会话提醒：只回答最后一条消息；只能按执行协议调用本地能力；数字必须有〔步骤 n〕证据。）';

  function deltaContinuation(lastFull, flat) {
    const delta = flat.slice(lastFull.length).replace(/^\s+/, '');
    return delta
      ? `（接上一轮，以下是新消息/工具结果，继续按执行协议回答）\n\n${delta}`
      : '（重试）请重新给出对上一条消息的回答。';
  }

  /**
   * 造一个 `agent-loop` 能用的 chat：
   *   - 首轮把 persona + 执行协议（工具目录）与摊平后的完整对话一并发出去；
   *   - 之后只发"上一轮已经见过的文本"之后的新增量（会话在站点侧保持连续）；
   *   - 模型回 <fn:invoke> → 归一成循环要的严格 JSON；XML tool_call 原样交回
   *     （parseTurn 必然判不合格 → 修复轮），绝不假成功。
   */
  function createChat(chatOptions = {}) {
    const persona = chatOptions.persona !== false;
    const defaultModel = String(chatOptions.model || 'auto');
    const deadlineMs = clampInt(chatOptions.deadlineMs, DEFAULT_DEADLINE_MS, 5000, 600_000);
    const describe = typeof chatOptions.describe === 'function' ? chatOptions.describe : async () => null;
    const fixedCatalog = Array.isArray(chatOptions.catalog) ? chatOptions.catalog : null;
    const startedAt = now();
    let state = null;

    /* 总时长闸门必须**打断正在进行的回合**，不能只在下一轮开始前看一眼：
     * 一次 WS 回合默认最长 90 秒，若只在发送前检查，最后一次发送可能正好把
     * 总时长撞穿宿主的能力超时（150 秒），届时连规则替身兜底都来不及跑。
     * 到点即 abort：回合侧会发 chat.interrupt 并按"已取消"拒绝，
     * 循环记 chat-failed，调用方据此拿到还剩的余量回落规则替身。 */
    const deadline = new AbortController();
    const deadlineTimer = setTimeout(() => deadline.abort(), deadlineMs);
    if (deadlineTimer.unref) deadlineTimer.unref();

    async function resolveCatalogIds() {
      const answered = await listModels({ allowFallback: true });
      return answered.models.map((model) => model.id);
    }

    const runChat = async (transcript, meta = {}, probe = null) => {
      if (deadline.signal.aborted || now() - startedAt > deadlineMs) {
        throw fail('model_unavailable', `模型分析超过时限（${Math.round(deadlineMs / 1000)} 秒），按配置回落规则替身`);
      }
      const flat = flatten(transcript);
      if (!flat.trim()) throw fail('model_unavailable', '对话为空，没有可发给模型的内容');
      const askedModel = resolveModelId(meta.model || defaultModel, await resolveCatalogIds());
      const tools = fixedCatalog || (await buildToolCatalog(meta.tools, describe));
      const toolsKey = sha256Text(
        JSON.stringify(tools.map((tool) => [tool.method, tool.inputSchema])),
      ).slice(0, 16);

      const key = projectKey(flat, askedModel);
      let st = state && state.key === key ? state : pool.get(key) || null;
      const reusable = st && typeof st.lastFull === 'string' && flat.startsWith(st.lastFull);
      let firstTurn = !reusable;
      if (!reusable) {
        if (st) {
          pool.delete(st.key);
          deleteProject(st.projectId);
        }
        const projectId = await createProject(
          askedModel,
          `datainsight-${askedModel}-${key.slice(0, 8)}`,
        );
        st = { key, projectId, sessionId: null, model: askedModel, lastFull: null, lastUsed: now(), toolsKey: '' };
        pool.set(key, st);
        trimPool();
        firstTurn = true;
      } else {
        st.lastUsed = now();
        if (st.model !== askedModel) {
          await setProjectModel(st.projectId, askedModel);
          st.model = askedModel;
        }
      }
      state = st;

      const protocolText = renderLoopProtocol(tools);
      const toolsChanged = st.toolsKey !== toolsKey;
      let lead = '';
      if (firstTurn) {
        lead = `${persona ? `${PREAMBLE}\n\n---\n\n` : ''}${protocolText}\n\n---\n\n`;
      } else if (toolsChanged) {
        lead = `【工具列表更新】\n${protocolText}\n\n---\n\n`;
      }
      const body = firstTurn ? flat : deltaContinuation(st.lastFull, flat);
      const sendText = firstTurn
        ? `${lead}${body}`
        : `${lead}${persona ? `${REMINDER}\n\n` : ''}${body}`;

      let result;
      try {
        result = await turn({
          projectId: st.projectId,
          sessionId: st.sessionId,
          text: sendText,
          modelId: askedModel,
          signal: combinedSignal(meta.signal, deadline.signal),
          /* 只有调用方要增量时才把回调递下去：没有回调的路径（门禁、旧调用）逐字不变。 */
          ...(typeof meta.onDelta === 'function' ? { onTextDelta: meta.onDelta } : {}),
        });
      } catch (e) {
        throw withCode(e, codeOf(e));
      }
      st.sessionId = result.sessionId || st.sessionId;
      /* 用量台账要的三项（批 L-1）：站点这一回合实际报的 token、第一次可见增量的时刻、
       * 以及**解析后**的模型名。它们通过 probe 交回外层，不进 chat() 的返回值——
       * 循环侧看到的形状必须与批 K 逐字相同。 */
      if (probe && typeof probe === 'object') {
        probe.tokens = result.tokensReported === true && Number.isFinite(Number(result.sessionTokens))
          ? Number(result.sessionTokens)
          : null;
        probe.firstTextAt = Number.isFinite(Number(result.firstTextAt)) ? Number(result.firstTextAt) : null;
        probe.model = askedModel;
      }
      /* 站点上下文快满时，下一次必须换新项目：继续往旧会话追加会把它撑爆。
       * 用 lastFull=null 表示"这段历史不能再续"——下一轮自然走新建项目分支。 */
      st.lastFull = result.ctxFull ? null : flat;
      st.toolsKey = toolsKey;
      st.lastUsed = now();

      const invoke = parseInvoke(result.text);
      if (invoke.ok) {
        const normalized = {
          thought: String(result.thinking || '').slice(0, 500),
          tool: invoke.call.name,
          args: invoke.call.args,
        };
        return { content: JSON.stringify(normalized), model: askedModel, protocolVersion: LOOP_PROTOCOL_VERSION };
      }
      /* XML tool_call、散文、空回复：原样交回，parseTurn 判不合格 → 修复轮。
       * 不在这里替模型"翻译"，否则协议不合规会被我们自己的宽容掩盖。 */
      return { content: result.text, model: askedModel, protocolVersion: LOOP_PROTOCOL_VERSION };
    };

    /* 一次调用的**唯一出口**：无论成功、被拒还是抛错，都记一笔用量（批 L-1）。
     * 台账只拿 host / 模型名 / 计数与耗时，拿不到 Cookie、拿不到会话正文。 */
    const chat = async (transcript, meta = {}) => {
      const callStart = now();
      const probe = { tokens: null, firstTextAt: null, model: String(meta.model || defaultModel || '') };
      let answered;
      try {
        answered = await runChat(transcript, meta, probe);
      } catch (e) {
        recordUsage({
          channel: 'studio',
          provider: baseUrl,
          model: probe.model,
          ok: false,
          code: (e && (e.kind || e.code || e.reason)) || '',
          ms: now() - callStart,
        });
        throw e;
      }
      recordUsage({
        channel: 'studio',
        provider: baseUrl,
        model: answered.model || probe.model,
        ok: true,
        tokens: probe.tokens,
        ms: now() - callStart,
        /* 站点没有逐帧增量时（旧路径/没给 onDelta）这一格留 null，不拿整次耗时冒充"秒回"。 */
        ttft: probe.firstTextAt === null ? null : probe.firstTextAt - callStart,
      });
      return answered;
    };

    chat.protocol = { version: LOOP_PROTOCOL_VERSION };
    return chat;
  }

  return {
    listModels,
    createProject,
    setProjectModel,
    deleteProject,
    turn,
    createChat,
    /** 只给门禁看：确认 Set-Cookie 被采纳；生产代码不打印它。 */
    cookie: () => cookie,
    poolKeys: () => [...pool.keys()],
    stats: () => ({ ...stats, poolSize: pool.size }),
    endpoints: { baseUrl, wsUrl },
  };
}

/* ---------------------------------------------------------------------------
 * 从环境与会话文件装配（默认关；登录态由应用私有文件提供）
 * ------------------------------------------------------------------------- */

function studioSessionPath(env) {
  return sessionPath(env);
}

function readSessionCookie(sessionPath) {
  if (!sessionPath) return { cookie: '', reason: 'needs_login', message: '没有配置 Step Studio 会话文件（未登录）' };
  let raw;
  try {
    raw = fs.readFileSync(sessionPath, 'utf8');
  } catch {
    return { cookie: '', reason: 'needs_login', message: '还没登录 Step Studio（找不到应用私有的会话文件）' };
  }
  let session;
  try {
    session = JSON.parse(raw);
  } catch {
    return { cookie: '', reason: 'needs_login', message: 'Step Studio 会话文件不是合法 JSON（请重新登录）' };
  }
  const cookie = normalizeCookie(session && session.cookie);
  if (!cookie) {
    return { cookie: '', reason: 'needs_login', message: 'Step Studio 会话里没有可用的登录态（请重新登录）' };
  }
  return { cookie, reason: '', message: '' };
}

/**
 * 后端实况（不含 cookie）：**开关有两个来源，环境变量优先**。
 *   · `STEPX_MODEL_BACKEND=off|studio` —— PC 开发态与门禁的显式开关（缺省时看配置文件）；
 *   · 应用私有配置 `studio/config.json` 的 `enabled` —— 安卓端界面里那个开关写的就是它。
 * 这样"应用里点开关"不需要重启引擎，而 CI/PC 的既有行为（不设变量 = 关）逐字不变。
 */
function studioEffective(env) {
  const vars = env || process.env;
  const raw = String((vars && vars.STEPX_MODEL_BACKEND) || '').trim().toLowerCase();
  const cfg = readConfig(vars);
  const mode = raw === 'studio' ? 'studio' : raw === 'off' ? 'off' : cfg.enabled ? 'studio' : 'off';
  const model = String((vars && vars.STEPX_STUDIO_MODEL) || '').trim() || cfg.model || 'auto';
  /* 配置文件读不出（坏 JSON / 非对象 / 权限）时，`cfg.enabled` 退回 false ⇒ mode 算成 'off'。
   * 这一串必须跟着走：否则"不知道开关是什么"就会被下游读成"用户确认关闭"，
   * 报告抬头也跟着说纯规则路径——unknown 冒充 rule（EX-13 第 4 步钉的就是这一条）。
   * 它是**进程内的实况**，对外只许经 statusDetail（界面/审计，带 problem）或
   * createStudioRun（给能力写如实 note）使用；studioStatus 那一层仍然只有四个键。 */
  const configProblem = cfg.problem || '';
  if (mode !== 'studio') return { mode: 'off', enabled: false, ready: false, model: '', reason: '', message: '', configProblem };
  const session = readSessionCookie(studioSessionPath(vars));
  return {
    mode: 'studio',
    enabled: true,
    ready: Boolean(session.cookie),
    model,
    reason: session.reason,
    message: session.message,
    configProblem,
    cookie: session.cookie,
  };
}

/**
 * 装配前的实况：模式、是否就绪、模型名，以及**仅在进程内流转**的会话 cookie。
 * 对外只许经 studioStatus()（剥掉 cookie）或 createStudioRun()（立刻装进客户端）使用。
 */
function inspectStudio(env) {
  return studioEffective(env);
}

/**
 * 登录态实况（/health 与界面用）：**只回 mode/enabled/ready/model 四个键**。
 *
 * /health 免鉴权，多说一个字都是泄漏面——会话 cookie、会话文件路径、
 * 甚至"哪一步没通过"的原文都不在这里出现。要排查未登录的原因，走能力结果的
 * engine.note（那条文案已经在报告里给过，且经过脱敏）。
 */
function studioStatus(env) {
  const status = inspectStudio(env);
  return {
    mode: status.mode,
    enabled: status.mode === 'studio',
    ready: status.ready,
    model: status.mode === 'studio' ? status.model : '',
  };
}

/**
 * 装配一条模型执行通道。返回 `{mode:'off', configProblem}` 或 `{mode:'studio', ready, ...}`；
 * **不抛**（未登录是产品状态，不是异常）——调用方据此回落到规则替身并如实标注。
 * `configProblem` 非空表示**开关状态读不出来**（坏文件/权限），不是"用户确认关闭"：
 * 能力必须把它写进报告的执行说明，不能让 unknown 冒充成一次干净的规则替身运行。
 *
 * @param {object} options {env, describe, persona}
 */
function createStudioRun(options = {}) {
  const env = options.env || process.env;
  const status = inspectStudio(env);
  if (status.mode !== 'studio') return { mode: 'off', configProblem: status.configProblem || '' };
  if (!status.ready) {
    return { mode: 'studio', ready: false, reason: status.reason, message: status.message };
  }
  const model = status.model;
  const client = createStudioClient({
    cookie: status.cookie,
    baseUrl: env.DATAINSIGHT_STUDIO_BASE || undefined,
    wsUrl: env.DATAINSIGHT_STUDIO_WS || undefined,
    maxProjects: env.STEPX_STUDIO_MAX_PROJECTS,
    ackMs: env.STEPX_STUDIO_ACK_MS,
    idleMs: env.STEPX_STUDIO_IDLE_MS,
    turnMs: env.STEPX_STUDIO_TURN_MS,
  });
  const deadlineMs = clampInt(env.STEPX_STUDIO_DEADLINE_MS, DEFAULT_DEADLINE_MS, 5000, 600_000);
  const chat = client.createChat({
    describe: options.describe,
    catalog: options.tools,
    model,
    persona: options.persona !== false,
    deadlineMs,
  });
  return { mode: 'studio', ready: true, model, chat, client, deadlineMs };
}

module.exports = {
  FALLBACK_MODELS,
  LOOP_PROTOCOL_VERSION,
  PREAMBLE,
  USER_AGENT,
  normalizeCookie,
  mergeSetCookie,
  redactSecrets,
  transportCauseCode,
  transportTarget,
  transportDetail,
  TRANSPORT_CAUSE_CODES,
  flatten,
  contentToText,
  projectKey,
  resolveModelId,
  frameToDelta,
  parseInvoke,
  buildToolCatalog,
  createStudioClient,
  createStudioRun,
  studioEffective,
  studioStatus,
  readSessionCookie,
  studioSessionPath,
};
