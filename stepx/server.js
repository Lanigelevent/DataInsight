/* =============================================================================
 * STEPX Neo 能力契约 mock 服务器（Windows 侧测试环境 · 第一段，文档 §8.1）
 *
 * - 无第三方依赖，仅监听 127.0.0.1:7788（可用 STEPX_PORT 换端口，供测试脚手架取空闲端口），不对外网暴露
 * - **"不对外网暴露"≠"安全"**：Android 上环回地址对同设备所有应用可达，所以
 *   /search、/sessions 与 /exec 默认按 `sign` 鉴权（Bearer 令牌 + X-Ts/X-Nonce/X-Sig 签名）；
 *   只有显式 `STEPX_HOST_TOKEN=off` 才关闭（I-4，2026-12-29）。POST 端点另有 Host/Origin/
 *   Content-Type 边界检查（防 DNS rebinding/CSRF）。判据住在 lib/host-security.js，被拒记在 lib/host-audit.js。
 *   /health 与 /console 不在保护面内（脚手架靠 /health 自证进程身份，见 D5-T-013）。
 * - POST /search  发现能力：{query} → {ok, results:[{method,description,inputSchema,timeout,execType}], agents:[...]}
 * - POST /exec    执行能力：{method, params} → {ok, result} 或 {ok:false, error:"中文说明"}
 * - POST /exec/stream 流式执行（D5-T-198）：{method, params} → SSE 事件流（text/event-stream）
 * - POST /sessions 会话管理（D5-T-195）：{action, ...} → {ok, result}（list/get/create/addMessage/setReport/rename/archive/delete/status）
 * - POST /diagnostics 导出脱敏诊断包：{} → {ok, result:{file, entries, ...}}（与 /search、/exec 同一道鉴权门）
 * - GET  /health  探活（含 audit / calls / modelBackend 同级块）
 *
 * 能力清单来自两个来源，**合并成一个能力面**（D3-D-034）：
 *   1) abilities/ 目录：宿主自带的产品能力（每个 .js 导出一个能力对象或数组，保存即热加载）；
 *   2) host/manifests/ 插件清单：插件（str-agent）经 HostRegistry 注册的能力。
 * 两者在 /search 与 /exec 上完全同构——插件能力不是「另一条通路」，调用方看不出差别。
 *
 * 能力清单来自 abilities/ 目录：每个 .js 导出一个能力对象（或数组），
 * 保存即热加载，无需重启。文件名以 _ 开头的不加载（留给模板）。
 * 契约失败一律回 HTTP 200 + {ok:false, error}，与文档 §3.3 样例一致；
 * 只有请求体本身不可解析才回 4xx（传输层问题）。
 * =============================================================================
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { typeOf, validateParams, confirmGate, publicShape } = require('./lib/runtime-shared');
const { storeStatus } = require('./lib/datasets');
const { HostRegistry } = require('./host/registry');
const { readMode, mintToken, verifyRequest, createNonceCache, checkPostBoundary } = require('./lib/host-security');
const { record: recordAudit, auditStatus, callsSummary } = require('./lib/host-audit');
const { usageStatus, usageSummary } = require('./lib/model-usage');
const { knowledgeStatus } = require('./lib/knowledge-pack');
const { withCode, codeOf, failure } = require('./lib/error-code');
const { startHeartbeat } = require('./lib/liveness');
const { modelBackendStatus, activeModelChannel } = require('./lib/model-backend');
const studioLogin = require('./lib/studio-login');
/* 模型角色与接入自证（批 M-6 · D7-T-MIKA-4）：三档的声明只住 model-roles 一处，
 * 自证的编排只住 model-verify 一处；这里负责**装配**（哪条通道、能不能打），
 * 与 lib/real-model 的 `createRealModelRun` 同一分工——编排层不知道凭据、装配层不知道结论。 */
const { rolesSummary } = require('./lib/model-roles');
const { verifyAccess, lastRunSummary } = require('./lib/model-verify');
const { realModelEffective, createRealModelClient } = require('./lib/real-model');
const { studioStatus } = require('./lib/model-studio');
const { exportDiagnostics, exportDir, MAX_BUNDLES } = require('./lib/diagnostics');
const sessions = require('./lib/session-store');
const { repairStreamingMarkdown } = require('./lib/streaming-markdown');

const HOST = '127.0.0.1';
// 端口默认 7788（人肉验收与控制台用的那个）；测试脚手架用 STEPX_PORT 拿空闲端口，
// 这样门禁不会"借用"端口上已有的旧进程（D5-T-013）。非法值一律退回默认，不静默换端口。
const PORT = (() => {
  const raw = Number.parseInt(process.env.STEPX_PORT ?? '', 10);
  return Number.isInteger(raw) && raw >= 1 && raw <= 65535 ? raw : 7788;
})();
// 进程身份：HTTP 验收必须先确认"我打到的就是我刚起的那个进程"。
// 上一轮改动前，本机留着一个跑旧代码的服务，/health 照样回 ok —— 探活成功
// 不代表跑的是当前代码。带 pid 与启动时刻，验收脚本才能把旧进程排除掉。
const SERVER_IDENTITY = { pid: process.pid, startedAt: new Date().toISOString() };
const ABILITIES_DIR = path.join(__dirname, 'abilities');
const MAX_BODY = 1024 * 1024;
/* 能力互相调用时的最大嵌套层数（智能体调能力 → 能力再调能力…）。 */
const MAX_CALL_DEPTH = 4;

/* 设备内回环的鉴权（D3-D-042）：**绑定 127.0.0.1 不等于安全**——Android 上环回地址
 * 对同设备所有应用可达，免鉴权时任何一个应用都能 POST /exec 删用户的数据集。
 * I-4（2026-12-29）：缺省改为 `sign`（真机由安卓侧注入 STEPX_HOST_TOKEN=sign 的口径不变，
 * 本机手起也默认开）；只有显式 `STEPX_HOST_TOKEN=off` 才关闭（本地控制台开发动线用）。
 * /health 必须免鉴权，否则测试脚手架拿不到 pid 自证（D5-T-013）会先起不来。 */
const HOST_MODE = readMode(process.env);
/* 令牌：设备侧由 EngineLauncher 注入（每次启动一枚）；本机手起服务时没注入就现场
 * 铸造一枚并把掩码打出来——绝不静默用空令牌（verifyRequest 也会把空令牌判成拒绝）。 */
const HOST_TOKEN = String(process.env.STEPX_HOST_TOKEN_VALUE || (HOST_MODE === 'off' ? '' : mintToken()));
/* nonce 去重集合：进程内、有上限。进程重启即清空是可接受的——重放窗口只有 ±60 秒。 */
const NONCES = createNonceCache();

/** 令牌掩码：看得见"有"，看不见是什么。 */
function tokenMask(token) {
  const text = String(token || '');
  if (!text) return '（未配置）';
  return `${text.slice(0, 4)}…${text.slice(-4)}（${text.length} 位）`;
}

let lastCount = -1;

function collectAbilities(dir, map, rel) {
  for (const f of fs.readdirSync(dir)) {
    if (f.startsWith('_')) continue; // 模板/保留文件不参与加载
    const full = path.join(dir, f);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      collectAbilities(full, map, rel ? `${rel}/${f}` : f);
      continue;
    }
    if (!f.endsWith('.js')) continue;
    const label = rel ? `${rel}/${f}` : f;
    delete require.cache[require.resolve(full)];
    const mod = require(full);
    for (const a of Array.isArray(mod) ? mod : [mod]) {
      if (!a || typeof a.method !== 'string' || !a.method) {
        throw new Error(`${label}: 能力缺少 method 字段`);
      }
      if (map.has(a.method)) {
        throw new Error(`能力名冲突: ${a.method}（${label} 与 ${map.get(a.method).file} 同时声明）`);
      }
      map.set(a.method, { ...a, file: label });
    }
  }
}

function loadAbilities() {
  const map = new Map();
  collectAbilities(ABILITIES_DIR, map, '');
  if (map.size !== lastCount) {
    console.log(`· 已加载 ${map.size} 个能力（abilities/ 含子目录，保存即热加载）`);
    lastCount = map.size;
  }
  return map;
}

/* ---------------------------------------------------------------------------
 * 插件能力面（HostRegistry）：宿主能力与插件能力并成**一个面**
 *
 * 为什么要在引擎层统一（而不是让客户端分别连两处）：
 *   客户端只认一条通路（/search 发现、/exec 执行），插件能力因此不必在
 *   客户端写特例；插件换实现（真身 MCP ↔ 替身 local）时，客户端一行不改。
 * ------------------------------------------------------------------------- */
const registry = new HostRegistry({ logger: (msg) => console.log(msg) });
let registryReady = null;
/** 注册插件（幂等）：首次触发时注册，之后复用同一个 Promise。 */
function ensureRegistry() {
  if (!registryReady) {
    registryReady = registry.registerAll().catch((e) => {
      console.warn(`· 插件注册失败（宿主自身能力不受影响）：${e.message}`);
      return [];
    });
  }
  return registryReady;
}

/** 能力声明查询：宿主能力优先，其次插件能力；都没有则 null。 */
function describeAny(method) {
  const host = loadAbilities().get(method);
  if (host) return publicAbility(host);
  return registry.describe(method);
}

/**
 * 统一执行：宿主能力与插件能力走同一条通路。
 *
 * 插件能力拿到的 ctx.call 指向这里——所以智能体自己调的就是用户在能力目录里
 * 手动能调的那些能力，一条不多、一条不少（这是「无缝调用」的落点）。
 * depth 限制嵌套层数：能力互相调用成环时要有明确失败，而不是无限递归。
 */
async function execAny(method, params, depth = 0, stream = null) {
  if (depth > MAX_CALL_DEPTH) {
    return { ok: false, code: 'invalid_params', error: `能力调用嵌套超过 ${MAX_CALL_DEPTH} 层（可能是能力互相调用成环）` };
  }
  const hit = loadAbilities().get(method);
  if (hit) {
    const invalid = validateParams(params, hit.inputSchema);
    if (invalid) return { ok: false, code: 'invalid_params', error: invalid };
    // 危险操作的确认闸门（契约 §3 规则 5）：按**声明**拦截，不依赖能力自己记得检查
    const unconfirmed = confirmGate(hit, params);
    if (unconfirmed) return { ok: false, code: 'invalid_params', error: unconfirmed };
    try {
      return { ok: true, result: await withTimeout(hit, params ?? {}) };
    } catch (e) {
      /* code 由抛出方带（超时带 timeout；能力自己抛的归 capability_failed）。
       * 不猜中文措辞来分类——猜出来的分类在措辞改版的那天就失效了。 */
      return { ok: false, code: codeOf(e), error: e.message };
    }
  }
  if (registry.has(method)) {
    return registry.exec(method, params, {
      describe: describeAny,
      call: (m, p) => execAny(m, p, depth + 1, stream),
      /* T-FLOW-2：流式执行时把 sink 一并交进能力 ctx；/exec 与嵌套调用为 null，
       * 所以既有请求形状不变。 */
      ...(stream && typeof stream.onReportDelta === 'function' ? { onReportDelta: stream.onReportDelta } : {}),
    });
  }
  return { ok: false, code: 'unknown_method', error: `未知能力: ${method}（须先经 /search 发现，不得臆造 method 名）` };
}

function searchAbilities(map, query) {
  const list = [...map.values()];
  if (!query) return list;
  const q = String(query).toLowerCase();
  return list
    .map((a) => {
      /* 检索面 = method + displayName + description + keywords（显式声明的发现词）。
       * displayName 必须进检索面——用户照着界面按钮打字，搜不到就等于能力不存在
       * （D5-T-194 修掉 D3-D-034 / D5-T-190 的 workaround：之前靠手动把界面名塞进
       * keywords 兜底，现在 displayName 是检索面的正式成员，keywords 不再背这活）。
       * 只靠描述措辞偶然命中不可靠——keywords 让「怎么被找到」变成可实测的声明。 */
      const hay = `${a.method} ${a.displayName || ''} ${a.description} ${(a.keywords || []).join(' ')}`.toLowerCase();
      return { a, score: hay.includes(q) ? (a.method.includes(q) ? 2 : 1) : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score)
    .map((x) => x.a);
}

/* typeOf / validateParams 已抽到 lib/runtime-shared.js（server 与 host/registry 共用，单一事实源） */

async function withTimeout(a, params) {
  const effective = a.timeout || 15;
  const timeoutMs = effective * 1000;
  let timer;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(withCode(
        new Error(`执行超时（>${effective} 秒）。超时后平台判失败且不重试，请按最坏耗时声明 timeout`),
        'timeout',
      )),
      timeoutMs,
    );
  });
  try {
    const runner = typeof a.exec === 'function' ? a.exec(params) : { status: 'mock', method: a.method };
    return await Promise.race([Promise.resolve(runner), guard]);
  } finally {
    clearTimeout(timer);
  }
}

/* 公开形状（去实现 + 契约默认值落地）与插件能力面共用同一份：lib/runtime-shared.publicShape */
function publicAbility(a) {
  return publicShape(a);
}

/**
 * 流式帧里的「正文」取哪个字段（D5-T-206）。
 *
 * 三个字段各属于一类产物：`markdown` 是导出件正文、`report` 是一轮分析的报告、
 * `answer` 是追问答复。只认第一个的话，报告与追问会退到 `JSON.stringify`——
 * 界面上流出来的是一整段 JSON，而不是可以逐行读的正文。
 * 三个都没有时才退到 JSON：那不是"猜一个好看的字段"，是如实交出唯一还剩下的东西。
 */
function textBodyOf(result) {
  if (result && typeof result.markdown === 'string' && result.markdown) return result.markdown;
  if (result && typeof result.report === 'string' && result.report) return result.report;
  if (result && typeof result.answer === 'string' && result.answer) return result.answer;
  /* result 为 undefined 时 JSON.stringify 也返回 undefined：这里必须交空串而不是让
   * `markdown.length` 当场抛错——那会把"这一轮没有正文"变成一条断掉的连接。 */
  const json = JSON.stringify(result);
  return typeof json === 'string' ? json : '';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      if (bytes > MAX_BODY) {
        chunks.length = 0;
        fail(new Error('请求体超过 1MB，批量数据请走分页参数，二进制请走分片'));
        return; // 继续排空 socket，让 400 响应有机会完整发回
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      // 按完整字节序列解码，避免中文/emoji 恰被 TCP 分块切成两半时变成 U+FFFD。
      resolve(Buffer.concat(chunks, bytes).toString('utf8'));
    });
    req.on('aborted', () => fail(new Error('请求体读取被中断')));
    req.on('error', fail);
  });
}

/* ---------------------------------------------------------------------------
 * 控制台静态资源
 * ------------------------------------------------------------------------- */
const CONSOLE_DIR = path.join(__dirname, 'console');
const CONSOLE_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

/**
 * 提供 console/ 下的静态文件。
 * 安全：解析后的绝对路径必须仍在 CONSOLE_DIR 内（防 ../ 穿越）；后缀白名单；不列目录。
 */
function serveConsole(req, res) {
  let rawPath;
  try {
    rawPath = decodeURIComponent(req.url.split('?')[0]);
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('400：URL 编码不合法');
  }
  const rel = rawPath === '/console' || rawPath === '/console/' ? 'index.html' : rawPath.slice('/console/'.length);
  const target = path.resolve(CONSOLE_DIR, rel);
  const inside = target === CONSOLE_DIR || target.startsWith(CONSOLE_DIR + path.sep);
  if (!inside) {
    res.statusCode = 403;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('403：路径越界');
  }
  const ext = path.extname(target).toLowerCase();
  if (!CONSOLE_TYPES[ext]) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('404：不提供该类型资源');
  }
  fs.readFile(target, (err, buf) => {
    if (err) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end('404：文件不存在');
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', CONSOLE_TYPES[ext]);
    res.setHeader('Cache-Control', 'no-store');
    res.end(buf);
  });
}

/**
 * 自证用的 transport 装配（批 M-6）。**这里只做三件事：选通道、看就绪、把通道包成
 * `{listModels, callOnce}`**——结论、三态、上限都在 `lib/model-verify`，不在这里。
 *
 * 三条刻意：
 *   · **没就绪就返回 transport = null**，编排层据此把整轮判成 `unverified`。凭空发一次
 *     网络请求既不花钱也证明不了任何事，还会把"通道没开"混进"服务商故障"；
 *   · **真模型的 Key 只从 `realModelEffective(env)` 取**（沿用 `createRealModelRun` 同一条
 *     规矩：没有 `options.key` 这个入口，凭据不可能从调用参数里溜进来）；
 *   · **Studio 通道只列目录、不试调用**，并带一句 `callNote` 说清为什么：它的模型是在
 *     会话里"启用"的，换一枚要改配置再启用——自证不替用户换模型，拿当前启用的那枚冒充
 *     候选结果就是假结论。
 *
 * 目录来源三态照实映射：真通道 `probe()` 的 live/none/failed 原样进；Studio 的
 * `source:'fallback'`（没拿到站点目录、用了内置兜底清单）**必须**判成 `none`——
 * 把兜底清单报成"服务商列出的模型"，下一屏的结论就建立在一张假目录上。
 */
function verifyTransportFor(env) {
  const channel = activeModelChannel(env);
  if (channel === 'rule') {
    return { channel, transport: null, reason: '这一轮没有模型通道在用（两条通道都没开，能力走规则替身）——自证无从打起，这不是"模型不可用"' };
  }
  if (channel === 'real') {
    const status = realModelEffective(env);
    if (!status.ready) {
      return { channel, transport: null, reason: status.message || '真模型通道已开但没就绪（缺凭据或地址不合法）——不发请求，也不猜结论' };
    }
    const client = createRealModelClient({ key: status.key, baseUrl: status.base, model: status.model });
    return {
      channel,
      transport: {
        listModels: () => client.probe(),
        /* 试调用是要花一次的：它落进模型用量台账是**本分**（那一次确实请求过），
         * 不许为了"账面干净"跳过台账——那样今天的调用数会比实际少一个。 */
        callOnce: async (model) => {
          const chat = client.createChat({ model, persona: false, maxTokens: 256, deadlineMs: 30_000 });
          const startedAt = Date.now();
          const out = await chat([{ role: 'user', content: 'ping' }], {});
          return { ok: true, ms: Date.now() - startedAt, message: out && out.model ? `回执带了模型名（${String(out.model).slice(0, 40)}）` : '' };
        },
      },
    };
  }
  const studio = studioStatus(env);
  if (!studio.enabled || studio.ready !== true) {
    return { channel, transport: null, reason: 'Studio 通道没登录（自证不发未登录的请求）——这是"没能验"，不是"没通"' };
  }
  return {
    channel,
    transport: {
      listModels: async () => {
        const res = await studioLogin.listModels({ env });
        const models = ((res && res.result && res.result.models) || []).map((m) => (m && m.id) || m).filter(Boolean);
        const site = res && res.result && res.result.source === 'site';
        return {
          source: site ? 'live' : 'none',
          models: site ? models : [],
          message: site ? '' : ((res && res.result && res.result.note) || '这次没拿到站点模型目录（内置兜底清单不算"服务商列出的"）'),
        };
      },
      callOnce: undefined,
      callNote: 'Studio 通道的模型是在会话里启用的，自证不替你换模型——这一轮只列目录，不试调用',
    },
  };
}

/**
 * /health 的 result 段（唯一一份拼法）。
 *
 * 抽成函数是为了让诊断包与 /health 回答同一个问题，而不是各拼一套：
 * 诊断包里 health.json 与界面上看到的 /health 必须逐字一致，否则排障时
 * 两边对不上，就开始怀疑是"另一个环境"。
 */
async function buildHealth() {
  /* store 实况一并交出（D3-D-023）：落盘关闭、坏文件、最近一次写盘失败这些
   * 降级以前只有"有人主动调盘点能力"才看得见——而 C-014 要求降级**可见**，
   * 可见的前提是有一个不需要数据集编号、也不需要 POST 就能问的入口。
   * 一次取用：dataDir 与 store.dir 必须是同一个值，不能各调一次 storeStatus()
   * 再指望它们一致。 */
  const store = storeStatus();
  await ensureRegistry();
  const plugins = registry.listPlugins();
  const hostAbilities = loadAbilities().size;
  const pluginAbilities = registry.search('').length;
  /* 通道实况算一次就用变量传下去：`modelBackend` 与 `modelRoles` 必须回答"此刻哪条通道在位、
   * 它选中的是哪枚"，两次各调一次 `modelBackendStatus()` 就可能出现两键口径不同的一天。 */
  const backend = modelBackendStatus(process.env);
  return {
    service: 'stepx-mock-ability-server',
    abilities: hostAbilities + pluginAbilities,
    hostAbilities,
    pluginAbilities,
    agents: registry.listAgents().length,
    plugins,
    endpoints: ['POST /search', 'POST /exec', 'POST /exec/stream', 'POST /sessions', 'POST /diagnostics', 'POST /studio/status', 'POST /model-verify'],
    console: '/console/',
    pid: SERVER_IDENTITY.pid,
    startedAt: SERVER_IDENTITY.startedAt,
    dataDir: store.dir,
    store,
    /* 鉴权与审计作为**同级键**交出，不塞进 store：store 的权威是数据集实况
     * （D3-D-021），且 console/status.js 只认 store 里那三个键——把旁路观测
     * 混进同一形状会让"开机就说清"变成两件事。这里**永不含令牌内容**，
     * 只说"要不要鉴权、什么模式"（/health 免鉴权，多说一个字都是泄漏面）。
     * calls 是运行指标（T-DIAG-1）：四个键，字段值过审计层的 safeField。 */
    hostAuth: { mode: HOST_MODE, required: HOST_MODE !== 'off' },
    audit: auditStatus(),
    calls: callsSummary(),
    /* 模型通道实况（D3-D-043 / 批 E-4）：Studio 四键 mode/enabled/ready/model 语义逐字不变，
     * 另加真模型通道的四键子段与"这一轮会选哪条"的 active。**只从 lib/model-backend 一处取形状**，
     * 诊断包 config.json 读的是同一个函数——两处各拼一遍早晚会分叉。
     * /health 免鉴权，所以 Key 值、base 地址、缺哪一格、未登录原因原文一律不出现在这里。 */
    modelBackend: backend,
    /* 模型用量台账（批 L-1）：`usage` 说台账自己怎么样（开没开、写去哪、最近一次写失败），
     * `modelUsage` 是今日读数——和 calls 一样从当天文件算出来，重启不清零、也不与内存计数器各算一套。
     * 照 audit/calls 的纪律做成**同级键**（不塞进 store），字段全部过 safeField：
     * /health 免鉴权，这里不会出现 Key、Cookie 或任何正文。 */
    usage: usageStatus(),
    modelUsage: usageSummary(),
    /* 领域知识包实况（批 L-3）：随包几份、用户目录几份、被拒几份、上限是多少。
     * 只报数量与目录，不报正文——正文会进提示词，但不该从免鉴权的 /health 流出去。 */
    knowledge: knowledgeStatus(),
    /* 模型角色三档的声明面（批 M-6）：每一档"配上没有、有没有消费者"——**只有布尔与计数，
     * 一个模型名都不出**。名字走按需的 `/model-verify`（那条在鉴权面后面），这里多说一个字
     * 都是把免鉴权入口摊宽。`hasConsumer` 必须念得到：配了一档而那一档没人用，与"没配"一样
     * 会静默（D5-T-210），而这一次连"配了"都不等于"有用"。 */
    modelRoles: rolesSummary(process.env, backend.active === 'real' ? backend.real.model : backend.model),
    /* 上一次自证的计数（试了几个/过了几个/没过几个/没能验几个）。没跑过就是 null——
     * 把"没跑过自证"写成四个 0 会让它长得和"跑了但全没过"一模一样（M3-C-079 的 null ≠ 0）。 */
    modelVerify: lastRunSummary(),
    /* agent 侧自报的活性节奏（D3-D-058 / D7 `T-BUDGET-OWNERSHIP-1`）。客户端据此判"多久没心跳算死"，
     * 自己不许编这个数；没声明时 declared:false，客户端就只能显示已用时间、不下死活结论。
     * /health 免鉴权，这里只有整数与插件 id，没有正文。 */
    liveness: registry.liveness(),
  };
}

const server = http.createServer((req, res) => {
  // 单请求异常只结束这条请求，不能把整个宿主进程带走。
  handleRequest(req, res).catch((err) => {
    if (res.headersSent) return res.destroy();
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, code: 'internal_error', error: '服务内部错误（请求未完成）' }));
    console.error(`[server] 请求处理失败：${(err && (err.code || err.name)) || 'unknown'}`);
  });
});

async function handleRequest(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (code, obj) => {
    res.statusCode = code;
    res.end(JSON.stringify(obj));
  };

  if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) {
    try {
      return send(200, { ok: true, result: await buildHealth() });
    } catch (e) {
      return send(500, { ok: false, error: `能力清单加载失败：${e.message}` });
    }
  }

  /* 宿主控制台（静态资源）：与 /search、/exec 同源，故浏览器不需要 CORS。
   * 只服务 console/ 目录内的白名单后缀，且解析后的路径必须仍在该目录内（防路径穿越）。 */
  if (req.method === 'GET' && req.url.startsWith('/console')) {
    return serveConsole(req, res);
  }

  if (req.method !== 'POST') {
    return send(404, { ok: false, error: '未知端点：仅支持 POST /search、/sessions 与 /exec（GET /health 探活）' });
  }

  /* 先把请求体原样读成**字符串**。签名打在原始文本上，所以必须在 JSON.parse 之前取：
   * 重新序列化出来的字符串与调用方签的那个不是同一个东西（键序、空白都会变），
   * 拿解析后的对象重算签名会得到"永远对不上"的假故障。 */
  /* I-4：浏览器/DNS rebinding 边界先于鉴权与解析（Host 回环、Origin 同源、JSON 类型）。 */
  const boundary = checkPostBoundary({ headers: req.headers, port: PORT });
  if (!boundary.ok) {
    return send(boundary.status, { ok: false, code: boundary.code, error: boundary.error });
  }
  let rawBody = '';
  try {
    rawBody = await readBody(req);
  } catch (e) {
    return send(400, { ok: false, error: `请求体无法解析：${e.message}` });
  }

  /* 鉴权只挡 /search、/sessions 与 /exec：/health（脚手架靠它自证进程身份）与 /console（只读静态）
   * 在上面已经返回，不经过这里。mode 为 off 时这段整体不执行 ⇒ 行为与改动前逐字相同。 */
  if (HOST_MODE !== 'off') {
    const verdict = verifyRequest({
      mode: HOST_MODE,
      headers: req.headers,
      rawBody,
      token: HOST_TOKEN,
      nowMs: Date.now(),
      nonces: NONCES,
    });
    if (!verdict.ok) {
      /* 被拒也要记：「谁试过、为什么没让他过去」是这台设备唯一能自证的痕迹。
       * 记的是请求元信息与拒绝原因——不含请求体、不含令牌（host-audit 的纪律）。 */
      recordAudit({
        method: req.url,
        ok: false,
        code: verdict.code,
        reason: verdict.reason,
        peer: req.socket && req.socket.remoteAddress,
      });
      return send(401, { ok: false, error: verdict.error, code: verdict.code });
    }
  }

  let payload = {};
  try {
    if (rawBody) payload = JSON.parse(rawBody);
  } catch (e) {
    return send(400, { ok: false, error: `请求体无法解析：${e.message}` });
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return send(400, { ok: false, code: 'invalid_params', error: '请求体必须是 JSON 对象' });
  }
  if (req.url === '/search' && payload.query != null && typeof payload.query !== 'string') {
    return send(400, { ok: false, code: 'invalid_params', error: 'query 必须是字符串' });
  }

  let abilities;
  try {
    abilities = loadAbilities();
  } catch (e) {
    return send(500, { ok: false, error: `能力清单加载失败：${e.message}` });
  }

  if (req.url === '/search') {
    const startedAt = Date.now();
    /* 能力面 = 宿主能力 + 插件能力；随结果一并交出智能体档案与插件清单，
     * 调用方（手机端）据此渲染「选智能体」主模块——档案由插件声明，宿主不写死。 */
    await ensureRegistry();
    const hostResults = searchAbilities(abilities, payload.query).map(publicAbility);
    const pluginResults = registry.search(payload.query);
    recordAudit({
      method: '/search',
      ok: true,
      ms: Date.now() - startedAt,
      peer: req.socket && req.socket.remoteAddress,
    });
    return send(200, {
      ok: true,
      results: [...hostResults, ...pluginResults],
      agents: registry.listAgents(),
      plugins: registry.listPlugins(),
    });
  }

  /* 会话管理（D5-T-195，从 dsh-go session API 引进）：
   *   { action: 'list' }                    → 列出所有会话
   *   { action: 'get', sessionId }          → 读取单个会话
   *   { action: 'create', agentId, datasetId, title?, goal? }  → 创建新会话
   *   { action: 'addMessage', sessionId, role, content, toolCalls? }  → 追加消息
   *   { action: 'setReport', sessionId, reportId }  → 关联报告
   *   { action: 'rename', sessionId, title }  → 改名
   *   { action: 'archive', sessionId, archived? }  → 归档/取消归档
   *   { action: 'delete', sessionId }       → 删除会话
   *   { action: 'status' }                  → 统计信息
   * 与 /search、/exec 同一道鉴权门。会话不含模型凭据与用户原文件路径（D-024）。 */
  if (req.url === '/sessions') {
    const startedAt = Date.now();
    const peer = req.socket && req.socket.remoteAddress;
    const action = String(payload.action || '');
    try {
      let result;
      switch (action) {
        case 'list':
          result = sessions.list({ includeArchived: Boolean(payload.includeArchived) });
          break;
        case 'get': {
          if (!payload.sessionId) return send(200, failure('缺少 sessionId', 'missing_param'));
          result = sessions.get(payload.sessionId);
          if (!result) return send(200, failure(`会话不存在：${payload.sessionId}`, 'not_found'));
          break;
        }
        case 'create': {
          if (!payload.agentId || !payload.datasetId) {
            return send(200, failure('创建会话必须指定 agentId 与 datasetId', 'missing_param'));
          }
          result = sessions.create({
            agentId: payload.agentId,
            datasetId: payload.datasetId,
            title: payload.title,
            goal: payload.goal,
          });
          break;
        }
        case 'addMessage': {
          if (!payload.sessionId || !payload.role || payload.content === undefined) {
            return send(200, failure('追加消息需要 sessionId / role / content', 'missing_param'));
          }
          result = sessions.addMessage(payload.sessionId, {
            role: payload.role,
            content: payload.content,
            toolCalls: payload.toolCalls,
          });
          break;
        }
        case 'setReport': {
          if (!payload.sessionId || !payload.reportId) {
            return send(200, failure('关联报告需要 sessionId 与 reportId', 'missing_param'));
          }
          sessions.setReport(payload.sessionId, payload.reportId);
          result = { ok: true };
          break;
        }
        case 'rename': {
          if (!payload.sessionId || !payload.title) {
            return send(200, failure('改名需要 sessionId 与 title', 'missing_param'));
          }
          sessions.rename(payload.sessionId, payload.title);
          result = { ok: true };
          break;
        }
        case 'archive': {
          if (!payload.sessionId) return send(200, failure('缺少 sessionId', 'missing_param'));
          sessions.archive(payload.sessionId, payload.archived !== false);
          result = { ok: true };
          break;
        }
        case 'delete': {
          if (!payload.sessionId) return send(200, failure('缺少 sessionId', 'missing_param'));
          result = sessions.remove(payload.sessionId);
          break;
        }
        case 'status':
          result = sessions.sessionStatus();
          break;
        default:
          return send(200, failure(`未知 action：${action}（可选 list/get/create/addMessage/setReport/rename/archive/delete/status）`, 'unknown_action'));
      }
      recordAudit({ method: '/sessions', ok: true, ms: Date.now() - startedAt, peer });
      return send(200, { ok: true, result });
    } catch (e) {
      recordAudit({ method: '/sessions', ok: false, code: 'session_error', ms: Date.now() - startedAt, peer });
      return send(200, failure(`会话操作失败：${e.message}`, 'session_error'));
    }
  }

  /* 诊断包（T-DIAG-1）：与 /search、/exec 同一道鉴权门后面——包里就算只有
   * 脱敏后的审计与配置，它仍然是"这台设备的状态快照"，不该对同设备任意应用开放。
   * 先落盘再记审计：包内的 audit-tail 是"这次导出之前"的事实，导出自己这一笔
   * 留到下一次，不制造"包里的尾巴与文件尾巴差一条"的对账噪音。 */
  if (req.url === '/diagnostics') {
    const startedAt = Date.now();
    const peer = req.socket && req.socket.remoteAddress;
    try {
      const health = { ok: true, result: await buildHealth() };
      const report = exportDiagnostics({ env: process.env, health, nowMs: Date.now() });
      recordAudit({ method: '/diagnostics', ok: true, ms: Date.now() - startedAt, peer });
      return send(200, { ok: true, result: report });
    } catch (e) {
      recordAudit({ method: '/diagnostics', ok: false, code: 'capability_failed', ms: Date.now() - startedAt, peer });
      return send(200, failure(`诊断包导出失败：${e.message}`, 'capability_failed'));
    }
  }

  /* Step Studio 的应用内登录（D-041/P0b）。七个动作用同一道鉴权门（POST 走上面的
   * verifyRequest），审计只记动作与结论、**不记参数**——手机号、验证码、cookie
   * 都不该在磁盘上留下第二份。响应形状与能力一致：{ok,result} / {ok:false,error,code}。 */
  if (req.url.split('?')[0].startsWith('/studio/')) {
    const startedAt = Date.now();
    const peer = req.socket && req.socket.remoteAddress;
    const action = req.url.split('?')[0].slice('/studio/'.length);
    let outcome;
    try {
      if (action === 'status') {
        outcome = { ok: true, result: studioLogin.statusDetail(process.env) };
      } else if (action === 'send-code') {
        outcome = await studioLogin.sendLoginCode({ env: process.env, phone: payload.phone, cycode: payload.cycode });
      } else if (action === 'login') {
        outcome = await studioLogin.loginWithCode({ env: process.env, phone: payload.phone, code: payload.code, cycode: payload.cycode });
      } else if (action === 'session') {
        outcome = await studioLogin.savePastedSession({ env: process.env, cookie: payload.cookie });
      } else if (action === 'logout') {
        outcome = studioLogin.logout({ env: process.env });
      } else if (action === 'enable') {
        outcome = studioLogin.setBackendEnabled({ env: process.env, enabled: payload.enabled, model: payload.model });
      } else if (action === 'models') {
        outcome = await studioLogin.listModels({ env: process.env });
      } else {
        outcome = { ok: false, code: 'unknown_method', error: '未知的 Studio 组件操作（支持 status/send-code/login/session/logout/enable/models）' };
      }
    } catch (e) {
      outcome = { ok: false, code: 'capability_failed', error: `Studio 组件操作失败：${(e && e.message) || '未知原因'}` };
    }
    recordAudit({
      method: req.url.split('?')[0],
      ok: outcome.ok === true,
      code: outcome.ok ? '' : outcome.code || 'capability_failed',
      ms: Date.now() - startedAt,
      peer,
    });
    if (!outcome.ok) return send(200, failure(outcome.error, outcome.code));
    return send(200, { ok: true, result: outcome.result });
  }

  /* 模型接入自证（批 M-6 · D7-T-MIKA-4）：列目录 → 至多 3 个候选 → 逐个试调用 → 逐候选报因。
   * 这道门在**鉴权之后**：返回里带模型名与逐候选原因，那是排查用的东西，不该像 /health
   * 那样对同设备任何应用敞开。三态判定全在 `lib/model-verify`，这里只做装配与审计——
   * 同一件事在两处各判一遍，就是下一次分叉的开始。
   * 通道没就绪时**一个请求都不发**（transport 交 null），整轮如实判成"没能验"，
   * 并把没就绪的原因原样带出：那不是"模型不可用"，也不许被读成一次干净的通过。 */
  if (req.url === '/model-verify') {
    const startedAt = Date.now();
    const peer = req.socket && req.socket.remoteAddress;
    const assembled = verifyTransportFor(process.env);
    /* 通道选中了哪枚模型名要从 `modelBackendStatus` 这一处取（`real` 与 Studio 各在自己那格里）：
     * 在这里再叫一次 `studioStatus(process.env)` 就有了第二条"谁在位"的推导路，
     * 那条路被 ci-probe 的 real-model-honesty 钉着——本批第一版就撞上过一次（**D5-T-226**）。
     * 变量名与 `buildHealth()` 里那份**刻意不同**：两处同名会让变异自证的锚点不再唯一
     * （`patch()` 要求恰好命中一次），那条变异就会"没落到点上"（**D5-T-230**）。 */
    const verifyBackend = modelBackendStatus(process.env);
    let run;
    try {
      run = await verifyAccess({
        env: process.env,
        channelModel: verifyBackend.active === 'real' ? verifyBackend.real.model : verifyBackend.model,
        transport: assembled.transport || null,
        blockedNote: assembled.reason || '',
      });
    } catch (e) {
      recordAudit({ method: '/model-verify', ok: false, code: 'capability_failed', ms: Date.now() - startedAt, peer });
      return send(200, failure(`模型接入自证跑不动：${(e && e.message) || '未知原因'}`, 'capability_failed'));
    }
    /* 审计的 `ok` 说的是"这次自证跑完了没有"，不是"模型通没通过"——后者是结果，
     * 混进审计行会把"用户问了一次、答案是没过"记成一次接口故障。 */
    recordAudit({ method: '/model-verify', ok: true, ms: Date.now() - startedAt, peer });
    return send(200, { ok: true, result: { ...run, channel: assembled.channel, blockedReason: assembled.reason || '' } });
  }

  if (req.url === '/exec') {
    const startedAt = Date.now();
    const { method, params } = payload;
    if (typeof method !== 'string' || !method) {
      recordAudit({ method: '/exec', ok: false, code: 'invalid_params', reason: 'missing-method', ms: Date.now() - startedAt, peer: req.socket && req.socket.remoteAddress });
      return send(400, { ok: false, error: '缺少 method 字段' });
    }
    await ensureRegistry();
    const outcome = await execAny(method, params ?? {});
    recordAudit({
      method,
      ok: outcome.ok === true,
      code: outcome.ok ? '' : outcome.code || 'capability_failed',
      ms: Date.now() - startedAt,
      peer: req.socket && req.socket.remoteAddress,
    });
    /* 失败信封的唯一拼法在 lib/error-code.failure()：error 恒在（老调用方只读它就够），
     * code 是加给机器的第二个字段。成功形状一字未动。 */
    if (!outcome.ok) return send(200, failure(outcome.error, outcome.code));
    return send(200, {
      ok: true,
      result: outcome.result,
      ...(outcome.pluginId ? { pluginId: outcome.pluginId } : {}),
    });
  }

  /* 流式执行（D5-T-198，从 dsh-go streaming pipeline 引进）：
   * 与 /exec 同一道鉴权门，但返回 SSE 事件流而不是 JSON。
   * 真模型通道（openai_compatible）逐 token 回调 → 正文边生成边下发（T-FLOW-2）；
   * 规则替身 / Studio 通道没有 token 回调，仍按整段结果分块（对它们而言仍是"伪流式"，
   * 改造 Studio 通道不在这一批）。
   *
   * 帧口径（D5-T-206 修正，批 I）：
   *   chunk = { content, offset, preview }——content 是**原文切片**，offset 是它在全文里的下标；
   *           preview 是对**累计原文**做完修复后的可渲染文本（客户端直接画它）。
   *   done  = { ok, result }——把 /exec 的 result 一并送出，客户端才不用为了拿结构化报告再跑一轮。
   * 为什么修复只在 preview 上做：逐块修复会把"补出来的闭合标记"写进每一块，
   * 客户端把块拼起来时这些标记成了正文里的脏字符（例如粗体被切在两块里，两块各补一对 `**`）。
   * 修复要的是"对已收到的全文修一次"，不是"对每个切片各修一次"。 */
  if (req.url === '/exec/stream') {
    const startedAt = Date.now();
    const { method, params } = payload;
    if (typeof method !== 'string' || !method) {
      return send(400, { ok: false, error: '缺少 method 字段' });
    }
    await ensureRegistry();

    // 设置 SSE 响应头
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    /* 连接活性（D3-D-058 / D7 `T-BUDGET-OWNERSHIP-1`）：agent 自己声明心跳节奏，宿主按它发；
     * `hello` 先把声明原样交给客户端（客户端不许自编"多久算死"），此后每隔一个 interval 发一帧
     * `heartbeat`。客户端主动停止（断开连接）后不再写——`req.on('close')` 是唯一出口标记。 */
    const liveness = registry.liveness();
    let clientGone = false;
    const writeEvent = (name, data) => {
      if (clientGone || res.writableEnded || res.destroyed) return false;
      res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
      return true;
    };
    writeEvent('hello', { liveness, started_at: new Date(startedAt).toISOString() });
    let stopHeartbeat = () => {};
    if (liveness.declared) {
      stopHeartbeat = startHeartbeat({
        intervalMs: liveness.heartbeat_interval_ms,
        startedAt,
        write: (data) => writeEvent('heartbeat', data),
      });
    }
    req.on('close', () => {
      clientGone = true;
      stopHeartbeat();
    });

    /* 执行能力：给能力一个流式 sink（T-FLOW-2）。只有真模型通道会真的逐 token 回调；
     * 规则替身与 Studio 通道不回调，下面按整段结果照旧分块（与批 I 的帧形状逐字一致）。 */
    let streamedChunks = 0;
    let streamedText = '';
    const onReportDelta = (increment) => {
      if (typeof increment !== 'string' || !increment) return;
      const offset = streamedText.length;
      streamedText += increment;
      /* preview 仍只对累计文本修一次；模型正文本身就是 markdown，修复规则与整段路径同一份。
       * provisional 标出"这是模型截至此刻写到的正文"：done 里的 result 才是落库口径
       * （抬头、调用轨迹与审计警示是循环结束后才拼上的，不在流里）。 */
      const preview = repairStreamingMarkdown(streamedText);
      writeEvent('chunk', { content: increment, offset, preview, provisional: true });
      streamedChunks += 1;
    };
    const outcome = await execAny(method, params ?? {}, 0, { onReportDelta });
    recordAudit({
      method,
      ok: outcome.ok === true,
      code: outcome.ok ? '' : outcome.code || 'capability_failed',
      ms: Date.now() - startedAt,
      peer: req.socket && req.socket.remoteAddress,
    });

    if (!outcome.ok) {
      // 发送错误事件
      writeEvent('error', { error: outcome.error, code: outcome.code });
      stopHeartbeat();
      res.end();
      return;
    }

    // 把结果分块发送（模型已流过的部分不再重发）
    const result = outcome.result;
    /* 挑正文的字段顺序按「谁本来就是给人读的」：markdown（导出件）→ report（一轮分析）→
     * answer（追问）→ 最后才退到整个 JSON。批 I 之前只认 markdown，报告一进来就被整段
     * stringify，界面上流出来的是 JSON 而不是报告（D5-T-206）。 */
    const markdown = textBodyOf(result);

    if (streamedChunks === 0) {
      // 分块大小：每块约 100 字符
      const chunkSize = 100;
      for (let i = 0; i < markdown.length; i += chunkSize) {
        const chunk = markdown.slice(i, i + chunkSize);
        /* content 保持原文（客户端拼接后必须逐字等于 markdown）；preview 才是修复过的累计文本。
         * 修复函数按"对全文"设计，逐块修会把闭合标记灌进正文（D5-T-206）。 */
        const preview = repairStreamingMarkdown(markdown.slice(0, i + chunkSize));
        writeEvent('chunk', { content: chunk, offset: i, preview });
        // 小延迟模拟流式效果（生产环境应该去掉）
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    }

    // 发送完成事件：带上 result，客户端据此落结构化报告（T-FLOW-1）
    writeEvent('done', { ok: true, result: result === undefined ? null : result });
    stopHeartbeat();
    res.end();
    return;
  }

  return send(404, { ok: false, error: '未知端点：仅支持 POST /search、/sessions、/exec 与 /exec/stream' });
}

// 端口被占用时要把话说清：脚手架拿的是空闲端口，真撞上占用也必须看得见，
// 不能"进程还活着但没在服务"（D5-T-013）。
server.on('error', (e) => {
  console.error(`服务起不来（端口 ${PORT}）：${e.code || e.message}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`mock ability server on http://${HOST}:${PORT}`);
  console.log('（STEPX Neo 对接文档 §8.1 第一段：本地契约 mock，无真机依赖）');
  // 落盘状态开机就说清（D3-D-021）：用户数据会不会留在本机、留在哪、留几份，
  // 属于调用方必须知道的副作用，不该藏在代码注释里。
  const status = storeStatus();
  console.log(`· 数据集存储：${status.persist ? `开（目录 ${status.dir}，上限 ${status.max} 份，已有 ${status.datasets} 份）` : '关（DATAINSIGHT_PERSIST=0，仅内存，重启即丢）'}`);
  if (status.unreadable > 0) {
    console.log(`· ⚠ 有 ${status.unreadable} 份数据集文件读不出，已隔离（重新导入同一份表格即可恢复，编号不变）`);
  }
  /* 鉴权与审计也"开机就说清"（与数据集存储同一条纪律：副作用要在启动横幅里看得见，
   * 不藏在注释里）。`off` 同样要说出来——"这次跑的原来是没鉴权的那一个"必须看得出来。
   * 令牌只给掩码：横幅会被 pump 进 logcat，也会被抄进诊断包。 */
  const audit = auditStatus();
  console.log(
    `· 回环鉴权：${HOST_MODE === 'off' ? '关（显式 STEPX_HOST_TOKEN=off；仅本机开发/控制台）' : `${HOST_MODE}（令牌 ${tokenMask(HOST_TOKEN)}；缺省 sign，令牌由 STEPX_HOST_TOKEN_VALUE 指定）`}`,
  );
  console.log(
    `· 审计记录：${
      audit.enabled
        ? `开（目录 ${audit.dir}${audit.writable === false ? `，⚠ 写不进去：${audit.lastError || '目录不可写'}` : ''}）`
        : '关（DATAINSIGHT_AUDIT=0，不落盘）'
    }`,
  );
  /* 模型用量台账同样是副作用：它会按天往磁盘写文件（只写 host/模型名/计数，
   * 不写正文与凭据），留几天、写不写得进去，开机就要说清（批 L-1）。 */
  const usage = usageStatus();
  console.log(
    `· 模型用量台账：${
      usage.enabled
        ? `开（目录 ${usage.dir}，按天一份、最多留 ${usage.retainDays} 天${usage.lastError ? `，⚠ 最近一次写失败：${usage.lastError}` : ''}）`
        : '关（DATAINSIGHT_MODEL_USAGE=0，不落盘，/health.modelUsage 会说"没有读数"）'
    }`,
  );
  /* 诊断包也是副作用：它会往磁盘写文件，且"最多留几份"必须开机就说清。 */
  console.log(`· 诊断包：${exportDir()}（导出时才创建；最多保留 ${MAX_BUNDLES} 份，旧的先删）`);
  /* 插件能力面注册（开机就做）：插件能力与宿主能力并成同一个面，
   * 手机端第一次 /search 就能看到智能体与它提供的能力。 */
  ensureRegistry().then(() => {
    const plugins = registry.listPlugins();
    const agents = registry.listAgents();
    console.log(`· 插件能力面：${plugins.length} 个插件 / ${registry.search('').length} 条能力 / ${agents.length} 个智能体档案`);
    for (const p of plugins) {
      console.log(`  - ${p.pluginId}（${p.transport}）：${p.abilities.length} 条能力`);
    }
  }).catch((err) => {
    // 插件注册失败不让进程静默退出；/health 仍可访问，后续 /search 会再次自证。
    console.error(`[server] 插件能力面注册失败：${(err && (err.code || err.name)) || 'unknown'}`);
  });
});

/* 收尾：关掉本进程拉起的插件子进程（stdio 通道的插件进程随宿主生死）。 */
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    registry.close().finally(() => process.exit(0));
  });
}
