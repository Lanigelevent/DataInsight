/* =============================================================================
 * stepx/lib/real-model.js —— 真模型通道（OpenAI 兼容 provider 客户端 · 批 D-1）
 *
 * 定位：和 `model-studio.js` 平级的**第二条**模型执行体，交出的东西一模一样——
 * 一个 `async (transcript, {model, tools}) => ({content, model, …})`，注进
 * `agent-loop.js:444` 的同一个 `chat` 口子。逐数审计（EX-05）、列角色约束（EX-06）、
 * 快照同源（EX-07）三组判据因此不需要为这条通道重写一遍：真跑与假跑共用一把尺子
 * （批 D-0 取证 `android/build/acct4-forensics-2.txt` C 节已用真调用验过这三组各有正反两面）。
 *
 * 与 Studio 通道的唯一结构性差别：Studio 是**有状态会话**（项目 + 增量续接 + WS 帧），
 * OpenAI 兼容是**无状态请求**——每一轮把全量对话重发一次。这不是可以绕开的实现细节，
 * 而是协议形状决定的成本：token 随轮数线性增长，由宿主的步数档位（简要 8 / 标准 10 /
 * 详尽 12）封顶。所以本模块不做增量、不建会话池，也**不假装**两边计费形状相同。
 *
 * 协议形状取自本仓已有的实测实现（`web/src/shared/lib/stepfun.ts`，批 D-0 B 节现读）：
 *   POST {baseUrl}/chat/completions   header: authorization: Bearer <key>
 *     body {model, messages:[{role,content}], temperature, max_tokens, stream:false}
 *     <-   {choices:[{message:{content}, finish_reason}], model, usage:{total_tokens}}
 *   GET  {baseUrl}/models             同一个 Key 鉴权（stepfun.ts:216 记的是"基本都提供"）
 *   缺省 base / 模型名用**仓里已有的字面量**（stepfun.ts:85/86），不新造一个猜的值。
 *
 * 凭据口径（照宿主侧既有硬线，不照抄 web 侧）：
 *   - Key **只从环境变量读**（`STEPX_REAL_MODEL_KEY`），本模块零 `node:fs`、零写盘：
 *     不落配置文件、不进日志、不进错误文案、不进报告、不进诊断包；
 *   - web 侧从 localStorage 取 Key 的那条路**不搬**——宿主不代管密钥（contract §3
 *     与 `error-code.js:missingEnvMessage` 已经把这句话说死在这里），只从环境注入；
 *   - 所有对外错误串过 `redactCredential()`：先无条件抹掉**我们自己的这把 Key**
 *     （服务商把请求头回显在 body 里也带不出去），再交回 Studio 那一份
 *     `redactSecrets()` 处理会话形态，最后兜 `Bearer xxx` / `sk-xxx` 形状；
 *   - base URL 里不许有 userinfo / query / fragment（token 常藏在这三处）——
 *     校验不过直接判不可用，且**不回显原文**，只按 `transportTarget()` 交 host:port。
 *
 * 错误分档（与批 C 的采证三态接挂，这是本模块存在的第二个理由）：
 *   `err.kind` 用 web 侧同一套语言（`stepfun.ts` 的 `StepErrorKind`：auth / quota /
 *   bad-request / network / no-key），协议 code 仍只取 `error-code.js` 表里的值：
 *     凭据缺失 ⇒ `needs_login`（no-key）          —— 装配缺口：本轮不作数（退 2）
 *     401/403   ⇒ `model_unavailable`（auth）     —— 缺口：本轮不作数
 *     429/402   ⇒ `model_unavailable`（quota）    —— 缺口：本轮不作数
 *     传输层失败 ⇒ `model_unavailable`（network）—— 缺口，且消息带 `cause=… 目标=host:port`
 *                                               使 `evidence-state.classifyEvidenceError`
 *                                               读成 unreachable（不是判据红）
 *     400/404/405 ⇒ `invalid_params`（bad-request）—— **真红**：服务端答了，是我们的请求
 *                                               形状不对，折进缺口就是把产品缺陷洗成"没测成"
 *   这条分界是刻意设计的，所以 HTTP 已应答的消息**故意不带 `目标=`**——带了就会被
 *   `UNREACHABLE_MSG` 的兜底正则读成"连不上"，真红就丢了（M3-C-040：红优先于缺口）。
 *   `finish_reason==='length'` 原样交回 `truncated:true`（`ChatResult.truncated` 的
 *   web 侧口径）：报告被上限切断时不许让人以为模型就写到这儿。
 *
 * 默认关：`STEPX_REAL_MODEL_BACKEND` 必须显式写成 `real`（或 on/1）才被走到，缺省 = off。
 * 与 Studio 一样，这是合规要求（显式开），也让 CI 与门禁的既有行为逐字不变。
 * ============================================================================= */
'use strict';

const { withCode, transportDetail, transportTarget } = require('./error-code');
const { renderLoopProtocol, LOOP_PROTOCOL_VERSION } = require('./prompt-template');
const { record: recordUsage } = require('./model-usage');
const {
  PREAMBLE, flatten, contentToText, redactSecrets, buildToolCatalog,
} = require('./model-studio');

/** 缺省值全部是本仓已有的实测字面量（web/src/shared/lib/stepfun.ts:85/86），不是猜的。 */
const DEFAULT_BASE_URL = 'https://api.stepfun.com/step_plan/v1';
const DEFAULT_MODEL = 'step-5-preview';
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
/** 与 Studio 同一算法：宿主能力超时 150 秒，留出回落规则替身的余量。 */
const DEFAULT_DEADLINE_MS = 135_000;
const DEFAULT_PROBE_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_TEMPERATURE = 0.3;
const SERVER_DETAIL_CHARS = 160;

/** 本模块读的环境变量清单（唯一一份；门禁与文档引用这里，不各自抄字符串）。 */
const REAL_MODEL_ENV = {
  backend: 'STEPX_REAL_MODEL_BACKEND',
  key: 'STEPX_REAL_MODEL_KEY',
  base: 'STEPX_REAL_MODEL_BASE',
  model: 'STEPX_REAL_MODEL_NAME',
  timeoutMs: 'STEPX_REAL_MODEL_TIMEOUT_MS',
  deadlineMs: 'STEPX_REAL_MODEL_DEADLINE_MS',
  maxTokens: 'STEPX_REAL_MODEL_MAX_TOKENS',
  temperature: 'STEPX_REAL_MODEL_TEMPERATURE',
};

/* -------------------------------------------------------------------- 基础件 */

function text(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

function readEnv(vars, name) {
  return text(vars && vars[name]);
}

/**
 * 整数档位：非数字 / 越界一律退回默认，并在区间内收窄。
 *
 * 为什么本模块自己写一份而不 import：Studio 的那一份是 `createStudioClient()` 里的
 * 私有实现（没有导出），把它挪出来要动 1300 行的已发布模块；这里把**区间**照抄同一条
 * 规则（`clampInt(raw, default, min, max)`，只许更严），并由 `studio-check.js` 的 [真模型]
 * 一节直接测档位行为——档位规则有测试钉住，就不再是"两处各写一套口径"那种漂移隐患。
 */
function clampInt(raw, fallback, min, max) {
  const parsed = Number.parseInt(text(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** 采样温度是浮点且有自己的合法区间（0–2），不能走整数档。 */
function clampTemp(raw, fallback) {
  const parsed = Number.parseFloat(text(raw));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(2, Math.max(0, parsed));
}

/**
 * base URL 归一 + 安全校验。返回 `{url, problem}`：
 * problem 非空时**绝不回显原文**（原文可能带 userinfo/query 里的 token），
 * 只按 `transportTarget()` 交 host:port。
 */
function normalizeBase(raw) {
  const value = text(raw);
  if (!value) return { url: DEFAULT_BASE_URL, problem: '' };
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { url: '', problem: `不是合法的绝对 URL（${transportTarget(value) || '无法解析地址'}）` };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { url: '', problem: `协议必须是 http/https（当前 ${parsed.protocol}）` };
  }
  /* Key 常藏在 userinfo、query 或 fragment 里：这三处一有内容就说明有人把凭据写进了
   * base URL。本模块拒绝它，而不是"洗一洗再用"——拒绝比清洗更少依赖措辞正确。 */
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { url: '', problem: `地址里不得携带账号、查询串或片段（凭据不该写在 base URL 里）：${transportTarget(value)}` };
  }
  return { url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, ''), problem: '' };
}

/* --------------------------------------------------------------- 纯函数尺子 */

/**
 * HTTP 失败 → 人类可读档（语言照 `web/src/shared/lib/stepfun.ts:mapHttpFailure`，
 * 那一份是实测服务商形状，不是想象）。纯函数，门禁可离线逐档回放。
 *
 * 404/405 归 `bad-request` 而不是 `network`：服务商答了话，说明是我们的路径/方法不对，
 * 这一条必须由门禁判真红——写成"连不上"就等于把接线错误洗成一次没测成。
 */
function mapHttpFailure(status, body) {
  const numeric = Number(status) || 0;
  const detail = text(body && body.error && (body.error.code || body.error.type)).toLowerCase();
  if (numeric === 401 || numeric === 403) return { kind: 'auth', reason: '凭据被拒（无效、过期或没有这条模型的权限）' };
  if (numeric === 429) return { kind: 'quota', reason: '请求太频繁或额度已到周期上限' };
  if (numeric === 402) return { kind: 'quota', reason: '账户余额不足' };
  if (numeric === 400 && /model/.test(detail)) return { kind: 'bad-request', reason: '当前账户不支持所选模型', modelIssue: true };
  if (numeric === 400) return { kind: 'bad-request', reason: '拒绝了这次请求的形状' };
  if (numeric === 404 || numeric === 405) return { kind: 'bad-request', reason: '这个地址不接受该路径或方法' };
  if (numeric >= 500) return { kind: 'network', reason: '服务端没给出可用回答' };
  return { kind: 'network', reason: '返回了未预期的状态' };
}

/** 协议 code 只取登记表里的值（`error-code.js`），表外的值一个不发明。 */
function codeForKind(kind) {
  if (kind === 'no-key') return 'needs_login';
  if (kind === 'bad-request') return 'invalid_params';
  return 'model_unavailable';
}

/** 服务商错误体的可归因片段（截断 + 无条件脱敏；没有就空串，不编一句"未知错误"）。 */
function serverDetail(body) {
  const message = text(body && body.error && body.error.message);
  if (!message) return '';
  return message.slice(0, SERVER_DETAIL_CHARS);
}

/**
 * 完成体 → `{content, model, truncated, finishReason, totalTokens}`（纯函数）。
 *
 * 空内容**不抛**：原样交回 `{content:''}`，让 `agent-loop.parseTurn()` 按"空回复"走
 * 修复轮、超上限后记 `unparseable` 并降级——那是循环里已经钉过的诚实路径。
 * 在这里抛反而是新增一条没人审过的分支。
 */
function readCompletion(data, fallbackModel) {
  const payload = data && typeof data === 'object' ? data : {};
  const choice = Array.isArray(payload.choices) ? payload.choices[0] : null;
  const content = contentToText(choice && choice.message && choice.message.content);
  const finishReason = text(choice && choice.finish_reason);
  const usage = payload.usage && typeof payload.usage === 'object' ? payload.usage : null;
  const totalTokens = usage && Number.isFinite(Number(usage.total_tokens)) ? Number(usage.total_tokens) : undefined;
  return {
    content: content.trim(),
    model: text(payload.model) || text(fallbackModel),
    /* 与 web 侧同判据：只有 length 算截断。stop/[end_turn] 是模型自己写完的。 */
    truncated: finishReason === 'length',
    finishReason,
    totalTokens,
  };
}

/**
 * 对话 → OpenAI 兼容 messages（纯函数）。两条规则：
 *   ① 人设 + 系统位 + 执行协议**并成第一条 system**：多数服务商只认开头一条 system，
 *      发两条的行为没有实测保证；对话里的 system 位（`agent-loop.js:395` 的
 *      `options.systemPrompt`，即智能体档案人设）必须一起走，不能静默丢掉一句。
 *   ② 其余一律 user/assistant 交替照原样：循环的工具结果本来就是 `role:'user'` 的
 *      `<tool_result …>` 文本（`agent-loop.js:518`），所以这里没有 `tool` 角色要映射；
 *      真收到 `tool` 位时退回 user 并点名来源，不丢内容。
 * 摊平用的 `contentToText()` 与 Studio 同一份（含 `<fn:invoke>` 标记"去势"）：
 * 数据里出现协议标记时，两条通道得到逐字相同的文本。
 */
function toChatMessages(transcript, options = {}) {
  const list = Array.isArray(transcript) ? transcript : [];
  const blocks = [];
  if (options.persona !== false) blocks.push(PREAMBLE);
  for (const message of list) {
    const role = text(message && message.role);
    if (role !== 'system' && role !== 'developer') continue;
    const body = contentToText(message && message.content).trim();
    if (body) blocks.push(body);
  }
  blocks.push(renderLoopProtocol(Array.isArray(options.tools) ? options.tools : []));
  const messages = [{ role: 'system', content: blocks.join('\n\n---\n\n') }];
  for (const message of list) {
    const role = text(message && message.role);
    if (role === 'system' || role === 'developer') continue;
    const body = contentToText(message && message.content).trim();
    if (!body) continue;
    messages.push({ role: role === 'assistant' ? 'assistant' : 'user', content: body });
  }
  return messages;
}

/* ------------------------------------------------------------- 凭据与开关面 */

/**
 * 无条件脱敏（错误串的唯一出口）。
 * 顺序是刻意的：先按**值**整串替换我们自己的 Key（哪怕它短于 4 位、哪怕它出现在
 * 服务商回显的 body 里），再交给 Studio 那份会话 cookie 的洗法，最后兜住两种
 * 常见 Key 形状。导出它只为门禁能直接测"塞进去的 Key 出不来"。
 */
function redactCredential(input, key) {
  const secret = text(key);
  let out = String(input === null || input === undefined ? '' : input);
  if (secret) out = out.split(secret).join('***');
  out = redactSecrets(out, `authorization=${secret}`);
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{4,}/gi, 'Bearer ***')
    .replace(/\bsk-[A-Za-z0-9._~-]{4,}/g, 'sk-***');
}

/**
 * 真跑通道的 `transport` 拼写（**唯一一份**，批 E-1）。
 *
 * 能力侧的 `engine.transport`、门禁里的引擎夹具、`agent-runtime` 的说法三处都要认这同一个串，
 * 各自抄一遍就是漂移的开始（**M3-C-047** 同一族）。
 */
const REAL_MODEL_TRANSPORT = 'openai_compatible';

/**
 * 开关本身的三态（批 E-1：产品能力面开始读这把开关，就必须分得清"没开"与"读不出"）。
 *
 *   `off`     ＝ 压根没写这个变量（**确认关闭**）；
 *   `invalid` ＝ 写了，但值不在 `real/on/1` 里（**读不出**——把它说成"已确认关闭"就是
 *               EX-13 第 4 步钉过的那条 unknown 冒充 rule，只是换在这把开关上复现）；
 *   `on`      ＝ 显式开启（到底配齐没有，由 `realModelEffective` 的 `ready` 回答）。
 *
 * 只回三态与"有没有写过"，**不回值本身**：值是用户自己环境里的东西，报告里既不需要它，
 * 也不该由宿主把它抄进任何出口（零凭据打印的口径不区分"这串不是密钥"）。
 */
function realModelSwitchState(env) {
  const raw = readEnv(env || process.env, REAL_MODEL_ENV.backend).toLowerCase();
  if (!raw) return { state: 'off', written: false };
  return { state: raw === 'real' || raw === 'on' || raw === '1' ? 'on' : 'invalid', written: true };
}

/**
 * 开关实况（**不含 Key 之外的任何凭据形态**）。两件事分开答：
 *   `enabled` = 环境变量有没有显式开；`ready` = 开了之后凭据与地址齐不齐。
 * `missing` 是变量名数组（只名字，不含值）——门禁据此能说出"缺的是哪一格"。
 */
function realModelEffective(env) {
  const vars = env || process.env;
  const raw = readEnv(vars, REAL_MODEL_ENV.backend).toLowerCase();
  const enabled = raw === 'real' || raw === 'on' || raw === '1';
  const key = readEnv(vars, REAL_MODEL_ENV.key);
  const base = normalizeBase(readEnv(vars, REAL_MODEL_ENV.base));
  const model = readEnv(vars, REAL_MODEL_ENV.model) || DEFAULT_MODEL;
  if (!enabled) {
    return {
      mode: 'off', enabled: false, ready: false, model: '', base: '',
      reason: '', message: '', missing: [], keyPresent: false, baseProblem: '',
    };
  }
  const missing = key ? [] : [REAL_MODEL_ENV.key];
  const ready = Boolean(key) && !base.problem;
  let message = '';
  if (!key) {
    message = `真模型通道已开（${REAL_MODEL_ENV.backend}=real）但没有凭据：未设置环境变量 ${REAL_MODEL_ENV.key}`
      + '（宿主不代管密钥，Key 只从环境注入；缺它不降级、不猜测）';
  } else if (base.problem) {
    message = `真模型通道的地址不可用：${base.problem}（要改请设 ${REAL_MODEL_ENV.base}）`;
  }
  return {
    mode: 'real',
    enabled: true,
    ready,
    model,
    base: base.url,
    reason: ready ? '' : (key ? 'invalid_params' : 'needs_login'),
    message,
    missing,
    keyPresent: Boolean(key),
    baseProblem: base.problem,
    key,
  };
}

/**
 * 对外实况：**只回 mode/enabled/ready/model 四个键**（与 `studioStatus()` 同形同口径）。
 * Key、地址、缺哪一格都不在这里出现——这个形状是给 /health 与界面读的，多说一个字
 * 都是泄漏面；要排查原因走能力结果的 engine.note（那条已经过脱敏）。
 */
function realModelStatus(env) {
  const status = realModelEffective(env);
  return {
    mode: status.mode,
    enabled: status.enabled,
    ready: status.ready,
    model: status.mode === 'real' ? status.model : '',
  };
}

/* ------------------------------------------------------------------ 客户端 */

/**
 * @param {object} options {key, baseUrl, model, timeoutMs, fetchImpl, now}
 *   注意：**没有** `options.key` 之外的凭据入口，也没有任何写盘路径。
 *   装配层（`createRealModelRun`）只从环境把 Key 传进来；调用方无法把字面量 Key
 *   藏进配置对象再让它落到别处——这一条 Studio 侧靠会话文件权限管，这里靠根本没有文件。
 */
function createRealModelClient(options = {}) {
  const base = normalizeBase(options.baseUrl);
  if (base.problem) throw withCode(new Error(`真模型通道地址不合法：${base.problem}`), 'invalid_params');
  const baseUrl = base.url;
  const key = text(options.key);
  const defaultModel = text(options.model) || DEFAULT_MODEL;
  const requestTimeoutMs = clampInt(options.timeoutMs, DEFAULT_REQUEST_TIMEOUT_MS, 1000, 300_000);
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const stats = { requests: 0, completions: 0, failures: 0, byKind: {} };

  if (typeof fetchImpl !== 'function') {
    throw withCode(new Error('当前运行时没有 fetch，真模型通道不可用'), 'model_unavailable');
  }

  function bump(kind) {
    stats.byKind[kind] = (stats.byKind[kind] || 0) + 1;
  }

  function fail(kind, message, cause, extra) {
    const error = withCode(new Error(redactCredential(message, key), cause ? { cause } : undefined), codeForKind(kind));
    error.kind = kind;
    if (extra && typeof extra === 'object') Object.assign(error, extra);
    return error;
  }

  function headers() {
    return {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
    };
  }

  /** 超时与总时限合成：任一触发即取消，取消在途请求而不是等它回来（Studio 同规则）。 */
  function signalFor(timeoutMs, outer) {
    const local = AbortSignal.timeout(timeoutMs);
    if (!outer || typeof outer.addEventListener !== 'function') return local;
    if (outer.aborted) return outer;
    return typeof AbortSignal.any === 'function' ? AbortSignal.any([local, outer]) : local;
  }

  async function request(pathname, init, timeoutMs, outerSignal) {
    const url = `${baseUrl}${pathname}`;
    if (!key) {
      stats.failures += 1;
      bump('no-key');
      throw fail('no-key', `真模型通道没有凭据：未设置环境变量 ${REAL_MODEL_ENV.key}（不降级、不猜测）`);
    }
    stats.requests += 1;
    let res;
    try {
      res = await fetchImpl(url, { ...init, headers: headers(), signal: signalFor(timeoutMs, outerSignal) });
    } catch (e) {
      /* 传输层：把 undici 藏在 cause 里的机器码与洗过的 host:port 交出来（T-OBS-1），
       * 让门禁能把"对端没起 / DNS / 超时"和"语义不符"分开记。这条消息**必须**带 `目标=`。 */
      stats.failures += 1;
      bump('network');
      const reason = e && e.message ? e.message : String(e);
      const detail = transportDetail(e, baseUrl);
      throw fail('network', `连不上真模型服务（${reason}${detail ? `；${detail}` : ''}）`, e, { transport: true });
    }
    let bodyText = '';
    try {
      bodyText = await res.text();
    } catch (e) {
      /* 状态码拿到了但 body 读挂了：仍是传输层（那一跳没走完）。 */
      stats.failures += 1;
      bump('network');
      throw fail('network', `连不上真模型服务（响应体读取失败：${e && e.message ? e.message : String(e)}；${transportDetail(e, baseUrl)}）`, e, { transport: true });
    }
    let json = null;
    try {
      json = JSON.parse(bodyText);
    } catch {
      json = null;
    }
    if (!res.ok) {
      const mapped = mapHttpFailure(res.status, json);
      stats.failures += 1;
      bump(mapped.kind);
      const note = serverDetail(json);
      throw fail(
        mapped.kind,
        `真模型服务${mapped.reason}（HTTP ${res.status}）${note ? `：${note}` : ''}`,
        null,
        { status: Number(res.status) || 0, modelIssue: mapped.modelIssue === true, transport: false },
      );
    }
    return { json, text: bodyText, status: Number(res.status) || 0 };
  }

  /**
   * 流式补全（T-FLOW-2）：只在调用方给了 `meta.onDelta` 时走这里。
   *
   * 交回形状与 [readCompletion] 逐键一致，所以 `agent-loop` 不需要知道这一轮是流式还是
   * 一次性；差别只在"正文是边到边交给 sink，还是等完整响应再拆"。协议仍是 OpenAI 兼容
   * 的 SSE：`data: {...}` 帧的 `choices[0].delta.content` 是增量；`reasoning_content`
   * 是模型的思考流，**不并入正文**（否则报告的每个字前面都会多一段推理）。
   *
   * 失败分档与 [request] 完全相同（同一套 `fail()` / `mapHttpFailure`），不新造一类错误；
   * 流读到一半断开算传输层（`transport:true`），已经交给 sink 的片段不会因此被说成完整。
   */
  async function streamComplete(messages, meta, askedModel) {
    const payload = {
      model: askedModel,
      messages,
      temperature: Number.isFinite(Number(meta.temperature)) ? clampTemp(meta.temperature, DEFAULT_TEMPERATURE) : DEFAULT_TEMPERATURE,
      max_tokens: clampInt(meta.maxTokens, DEFAULT_MAX_TOKENS, 256, 128_000),
      stream: true,
    };
    if (!key) {
      stats.failures += 1;
      bump('no-key');
      throw fail('no-key', `真模型通道没有凭据：未设置环境变量 ${REAL_MODEL_ENV.key}（不降级、不猜测）`);
    }
    stats.requests += 1;
    const authHeaders = headers();
    authHeaders.accept = 'text/event-stream';
    let res;
    try {
      res = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload),
        signal: signalFor(clampInt(meta.timeoutMs, requestTimeoutMs, 1000, 300_000), meta.signal),
      });
    } catch (e) {
      stats.failures += 1;
      bump('network');
      const reason = e && e.message ? e.message : String(e);
      const detail = transportDetail(e, baseUrl);
      throw fail('network', `连不上真模型服务（${reason}${detail ? `；${detail}` : ''}）`, e, { transport: true });
    }
    if (!res.ok) {
      let bodyText = '';
      try {
        bodyText = await res.text();
      } catch {
        bodyText = '';
      }
      let json = null;
      try {
        json = JSON.parse(bodyText);
      } catch {
        json = null;
      }
      const mapped = mapHttpFailure(res.status, json);
      stats.failures += 1;
      bump(mapped.kind);
      const note = serverDetail(json);
      throw fail(
        mapped.kind,
        `真模型服务${mapped.reason}（HTTP ${res.status}）${note ? `：${note}` : ''}`,
        null,
        { status: Number(res.status) || 0, modelIssue: mapped.modelIssue === true, transport: false },
      );
    }
    /* 没有可读流时退回一次性读取：有的 fetch 实现/代理不给 body，但已经回了完整 JSON。
     * 这不是"流式成功"，只是不让一次可用的响应因为传输形状被丢掉。 */
    if (!res.body || typeof res.body.getReader !== 'function') {
      const bodyText = await res.text();
      let payloadJson = null;
      try {
        payloadJson = JSON.parse(bodyText);
      } catch {
        payloadJson = null;
      }
      if (!payloadJson) {
        stats.failures += 1;
        bump('network');
        throw fail('network', `真模型流式响应不可读（没有 body 且不是 JSON）`, null, { transport: true });
      }
      const parsed = readCompletion(payloadJson, askedModel);
      stats.completions += 1;
      if (parsed.content) meta.onDelta(parsed.content, { first: true });
      return parsed;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';
    let firstDelta = true;
    let finishReason = '';
    let totalTokens;
    let model = '';
    let sawDone = false;

    const consumeFrame = (frame) => {
      for (const line of frame.split('\n')) {
        const match = /^data:\s?(.*)$/.exec(line);
        if (!match) continue;
        const data = match[1].trim();
        if (!data) continue;
        if (data === '[DONE]') {
          sawDone = true;
          continue;
        }
        let json = null;
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        model = text(json && json.model) || model;
        const usage = json && json.usage;
        if (usage && Number.isFinite(Number(usage.total_tokens))) totalTokens = Number(usage.total_tokens);
        const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
        if (!choice) continue;
        if (choice.finish_reason) finishReason = text(choice.finish_reason);
        /* reasoning_content 是思考流，不是正文；只认 content（含数组形状）。 */
        const piece = contentToText(choice.delta ? choice.delta.content : null);
        if (piece) {
          accumulated += piece;
          meta.onDelta(piece, { first: firstDelta });
          firstDelta = false;
        }
      }
    };

    try {
      while (true) {
        const step = await reader.read();
        if (step.done) break;
        buffer += decoder.decode(step.value, { stream: true });
        /* 有的代理/服务商按 CRLF 发帧；边界只认 LF 会把整段 SSE 留在缓冲里直到连接关闭。
         * 逐段归一即可（跨块的 `\r` + `\n` 也会在这一步接上）。 */
        buffer = buffer.replace(/\r\n/g, '\n');
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (frame.trim()) consumeFrame(frame);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) consumeFrame(buffer);
    } catch (e) {
      stats.failures += 1;
      bump('network');
      const reason = e && e.message ? e.message : String(e);
      const detail = transportDetail(e, baseUrl);
      throw fail('network', `真模型流式响应中断（${reason}${detail ? `；${detail}` : ''}）`, e, { transport: true });
    }
    if (!sawDone && finishReason !== 'stop' && finishReason !== 'length') {
      /* 连接正常关闭但没有 [DONE]、也没有终止原因：不把半截正文说成完整。 */
      stats.failures += 1;
      bump('network');
      throw fail('network', '真模型流式响应在结束标记前关闭（正文可能不完整）', null, { transport: true });
    }

    stats.completions += 1;
    return {
      content: accumulated.trim(),
      model: model || askedModel,
      truncated: finishReason === 'length',
      finishReason,
      totalTokens,
    };
  }

  /** 一次补全。模型名按 `meta.model` > 装配默认的顺序取，空名一律拒绝（不发给服务商换 400）。 */
  async function complete(messages, meta = {}) {
    const askedModel = text(meta.model) || defaultModel;
    if (!askedModel) throw fail('bad-request', '没有给出模型名（真模型通道不猜默认值之外的东西）');
    if (typeof meta.onDelta === 'function') {
      return streamComplete(messages, meta, askedModel);
    }
    const payload = {
      model: askedModel,
      messages,
      temperature: Number.isFinite(Number(meta.temperature)) ? clampTemp(meta.temperature, DEFAULT_TEMPERATURE) : DEFAULT_TEMPERATURE,
      max_tokens: clampInt(meta.maxTokens, DEFAULT_MAX_TOKENS, 256, 128_000),
      stream: false,
    };
    const result = await request(
      '/chat/completions',
      { method: 'POST', body: JSON.stringify(payload) },
      clampInt(meta.timeoutMs, requestTimeoutMs, 1000, 300_000),
      meta.signal,
    );
    const parsed = readCompletion(result.json, askedModel);
    stats.completions += 1;
    return parsed;
  }

  /**
   * 最小连通自证：`GET /models`（同一个 Key 鉴权）。**不抛**——自证要能如实说"没通"。
   * `source` 三值就是结论的三种形状：`live` 列出了目录 / `none` 连通但服务商不提供这个
   * 端点（那是服务商的能力面，不是我们的接线错）/ `failed` 没通，带 `kind` 说明差在哪。
   */
  async function probe(probeOptions = {}) {
    const timeoutMs = clampInt(probeOptions.timeoutMs, DEFAULT_PROBE_TIMEOUT_MS, 500, 120_000);
    try {
      const result = await request('/models', { method: 'GET' }, timeoutMs, probeOptions.signal);
      const raw = result.json && (Array.isArray(result.json.data) ? result.json.data : Array.isArray(result.json.models) ? result.json.models : Array.isArray(result.json.items) ? result.json.items : []);
      const models = raw.map((item) => text(typeof item === 'string' ? item : item && item.id)).filter(Boolean);
      return { ok: true, source: 'live', status: result.status, count: models.length, models, message: '' };
    } catch (e) {
      const kind = text(e && e.kind) || 'network';
      if (e && e.status === 404) {
        return { ok: true, source: 'none', status: 404, count: 0, models: [], message: '该服务商不提供模型清单端点（连通已证，目录不可列）' };
      }
      return {
        ok: false, source: 'failed', status: Number(e && e.status) || 0,
        count: 0, models: [], kind, message: redactCredential(e && e.message ? e.message : String(e), key),
      };
    }
  }

  /**
   * `agent-loop` 要的 chat（与 `createStudioClient().createChat()` 同签名、同返回形状）。
   * 与 Studio 的三处差异全部来自协议，不是措辞：无状态（每轮全量重发）、无会话池、
   * 协议文本每轮都在 system 里。
   */
  function createChat(chatOptions = {}) {
    const persona = chatOptions.persona !== false;
    const defaultChatModel = text(chatOptions.model) || defaultModel;
    const deadlineMs = clampInt(chatOptions.deadlineMs, DEFAULT_DEADLINE_MS, 5000, 600_000);
    const temperature = Number.isFinite(Number(chatOptions.temperature)) ? clampTemp(chatOptions.temperature, DEFAULT_TEMPERATURE) : DEFAULT_TEMPERATURE;
    const maxTokens = clampInt(chatOptions.maxTokens, DEFAULT_MAX_TOKENS, 256, 128_000);
    const chatTimeoutMs = clampInt(chatOptions.timeoutMs, requestTimeoutMs, 1000, 300_000);
    const describe = typeof chatOptions.describe === 'function' ? chatOptions.describe : async () => null;
    const fixedCatalog = Array.isArray(chatOptions.catalog) ? chatOptions.catalog : null;
    const startedAt = now();

    /* 总时限必须打断在途请求：一轮默认最长 60 秒，若只在发送前看一眼，
     * 最后一轮能把总时长撞穿宿主能力超时（150 秒），届时连回落规则替身都来不及。 */
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), deadlineMs);
    if (timer.unref) timer.unref();

    /** 真正打一次服务商（时限检查、拼装、请求）。记账不在这里，在外层 `chat()`。 */
    const runChat = async (transcript, meta, asked, onDelta) => {
      if (deadline.signal.aborted || now() - startedAt > deadlineMs) {
        stats.failures += 1;
        bump('deadline');
        throw fail('network', `真模型分析超过时限（${Math.round(deadlineMs / 1000)} 秒），按配置回落规则替身`, null, {
          deadlineExceeded: true,
        });
      }
      const flat = flatten(transcript);
      if (!flat.trim()) throw fail('bad-request', '对话为空，没有可发给模型的内容');
      const tools = fixedCatalog || (await buildToolCatalog(meta.tools, describe));
      const messages = toChatMessages(transcript, { persona, tools });
      const answer = await complete(messages, {
        model: asked,
        temperature: Number.isFinite(Number(meta.temperature)) ? Number(meta.temperature) : temperature,
        maxTokens,
        timeoutMs: chatTimeoutMs,
        signal: deadline.signal,
        /* T-FLOW-2：只在调用方给了 sink 时走流式；没给就保持一次性请求，
         * 离线门禁与既有调用方看到的请求形状逐字不变。 */
        ...(typeof onDelta === 'function' ? { onDelta } : {}),
      });
      return { ...answer, model: answer.model || asked, protocolVersion: LOOP_PROTOCOL_VERSION };
    };

    /* 一次调用的**唯一出口**：成功与失败都记进用量台账（批 L-1）。
     * 台账只拿 host / 模型名 / 计数与耗时，拿不到 Key、拿不到正文。 */
    const chat = async (transcript, meta = {}) => {
      const callStart = now();
      const asked = text(meta.model) || defaultChatModel;
      /* 包一层 onDelta 只为量"第一次可见反馈"；调用方没给 sink 时不产生流式请求，
       * 请求形状与批 J 逐字相同。 */
      const sink = typeof meta.onDelta === 'function' ? meta.onDelta : null;
      let firstSeenAt = null;
      const onDelta = sink
        ? (delta, deltaMeta) => {
            if (firstSeenAt === null) firstSeenAt = now();
            sink(delta, deltaMeta);
          }
        : null;
      try {
        const answer = await runChat(transcript, meta, asked, onDelta);
        recordUsage({
          channel: 'real',
          provider: baseUrl,
          model: answer.model || asked,
          ok: true,
          tokens: answer.totalTokens,
          ms: now() - callStart,
          /* 非流式没有"半路的第一口"，整次耗时就是第一次反馈的等待。 */
          ttft: firstSeenAt === null ? now() - callStart : firstSeenAt - callStart,
        });
        return answer;
      } catch (e) {
        recordUsage({
          channel: 'real',
          provider: baseUrl,
          model: asked,
          ok: false,
          code: (e && (e.kind || e.code)) || '',
          ms: now() - callStart,
        });
        throw e;
      }
    };

    chat.deadlineMs = deadlineMs;
    chat.model = defaultChatModel;
    chat.stats = () => ({ ...stats, byKind: { ...stats.byKind } });
    return chat;
  }

  return {
    baseUrl,
    model: defaultModel,
    hasCredential: () => Boolean(key),
    stats: () => ({ ...stats, byKind: { ...stats.byKind } }),
    request,
    complete,
    probe,
    createChat,
  };
}

/**
 * 装配一条真模型执行通道。返回形状与 `createStudioRun()` 逐键对齐
 * （`{mode}` / `{mode, ready:false, reason, message}` / `{mode, ready:true, model, chat, client, deadlineMs}`），
 * 所以门禁与能力侧可以用同一段判读代码走两条通道——这是"真跑与假跑同一把尺子"的前提。
 *
 * **不抛**（缺凭据是配置状态，不是异常）；但也**不静默降级**：`ready:false` 必须被
 * 调用方写成缺口（退 2），不许读成"这一轮过了"。
 *
 * @param {object} options {env, describe, tools, persona, fetchImpl, timeoutMs}
 *   没有 key 位：凭据只能来自 `options.env[STEPX_REAL_MODEL_KEY]`。
 */
function createRealModelRun(options = {}) {
  const env = options.env || process.env;
  const status = realModelEffective(env);
  if (status.mode !== 'real') return { mode: 'off' };
  if (!status.ready) {
    return { mode: 'real', ready: false, reason: status.reason, message: status.message, missing: status.missing };
  }
  const client = createRealModelClient({
    key: status.key,
    baseUrl: status.base,
    model: status.model,
    timeoutMs: readEnv(env, REAL_MODEL_ENV.timeoutMs) || options.timeoutMs,
    fetchImpl: options.fetchImpl,
    now: options.now,
  });
  const deadlineMs = clampInt(readEnv(env, REAL_MODEL_ENV.deadlineMs), DEFAULT_DEADLINE_MS, 5000, 600_000);
  const chat = client.createChat({
    describe: options.describe,
    catalog: options.tools,
    model: status.model,
    persona: options.persona !== false,
    deadlineMs,
    temperature: readEnv(env, REAL_MODEL_ENV.temperature),
    maxTokens: readEnv(env, REAL_MODEL_ENV.maxTokens),
  });
  return {
    mode: 'real', ready: true, model: status.model, base: status.base, chat, client, deadlineMs,
  };
}

module.exports = {
  REAL_MODEL_ENV,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  DEFAULT_DEADLINE_MS,
  normalizeBase,
  clampInt,
  clampTemp,
  mapHttpFailure,
  codeForKind,
  serverDetail,
  readCompletion,
  toChatMessages,
  redactCredential,
  REAL_MODEL_TRANSPORT,
  realModelSwitchState,
  realModelEffective,
  realModelStatus,
  createRealModelClient,
  createRealModelRun,
};
