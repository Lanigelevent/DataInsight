/* =============================================================================
 * 失败原因的机器可判登记表（协议级 · 唯一一份 · 零依赖 · 无 I/O）
 *
 * 为什么要有：`{ok:false, error:"可读中文"}` 给人看，但机器要区分**该重试**、
 * **该问用户**还是**该报错**，只能靠猜中文措辞——那是把契约藏在字符串里。
 * `code` 就是给机器的第二个字段，`error` 一字不改仍在（老调用方零改动）。
 *
 * 为什么是**协议级**而不是逐能力声明（D3-D-043 的取舍）：
 *   逐能力声明要把同一套值写进真身（MCP）清单与替身能力文件两处，而
 *   「两处各写一套 ⇒ 真身可达时界面悄悄换一副样子」正是 capability-audit 体检⑤
 *   要防的缺陷形状；schema 又处处 `additionalProperties:false`，漏改一处就
 *   全体 manifest 挂。所以值登记在这里，界面要显示"本版不提供"从**结果里的
 *   code** 得知，不靠预声明。
 *
 * 判据在这里而不在门禁里（M3-C-018：口径规则必须可求值）：
 *   `unknownCodes()` 是纯函数，门禁直接拿它判"有没有人发明了表外的值"，
 *   也能反证自己（喂一个假 code 必须被报出来）。
 * ============================================================================= */
'use strict';

/** 登记表：值 → 「谁该负责、调用方该怎么办」。加值必须同批改 contract/README.md §3 的表。 */
const ERROR_CODES = {
  not_yet: '接口在、实现不在（本版不提供）；调用方如实显示"不提供"，不要重试',
  unknown_method: 'method 未经 /search 发现；属调用方错误，重试无意义',
  invalid_params: '参数校验/确认闸门不通过；属调用方错误，重试无意义',
  timeout: '超过能力声明的 timeout；按最坏耗时处理，不自动重试（平台判失败且不重试）',
  unauthorized: '设备内回环鉴权没过（缺令牌/签名不符/重放）；属接线问题，不是能力失败',
  needs_login: '需要用户凭据但没有；该问用户，不该重试',
  model_unavailable: '有凭据但模型这条路不通（过期/配额/网络）；可稍后重试，但必须可见',
  capability_failed: '能力跑过了但失败；细节看 error 中文',
};

/** 表内的值集合（判据用，不让调用方自己再抄一份清单）。 */
function knownCodes() {
  return Object.keys(ERROR_CODES);
}

/** 报出没登记的值——空数组 = 全都是登记过的。 */
function unknownCodes(codes) {
  const list = Array.isArray(codes) ? codes : [];
  return [...new Set(list.filter((code) => code && !Object.prototype.hasOwnProperty.call(ERROR_CODES, code)))];
}

/** 给一个 Error 挂上 code（抛错侧带 code， catches 侧原样交出去）。 */
function withCode(error, code) {
  const err = error instanceof Error ? error : new Error(String(error));
  err.code = code;
  return err;
}

/** 取 code：没挂 code 的异常一律归入 capability_failed，不发明新值、也不静默变空。 */
function codeOf(error) {
  const code = error && error.code;
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CODES, code) ? code : 'capability_failed';
}

/**
 * 拼失败信封（唯一一份形状）：`error` 必须是非空中文可读串，`code` 必须在表内。
 * 这里不放过"只有 code 没有 error"的形状——契约 §3 第 2 条要求 error 恒在。
 */
function failure(error, code) {
  const text = String(error || '').trim();
  const chosen = typeof code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CODES, code) ? code : 'capability_failed';
  return { ok: false, error: text || '未给出失败原因（实现漏了可读中文）', code: chosen };
}

/**
 * 缺环境变量时的**唯一一份**可读文案与 code（D3-D-043）。
 *
 * 为什么放在这里：`requiresEnv` 原来只在 MCP 通道里预检，local 通道的清单声明了
 * 也没有人执行——于是"同一触发条件在两条通道给出不同结论"这件事不是靠纪律避免，
 * 而是结构上就没人拦。把文案与 code 收成一份、检查点挪到 `registry.exec()` 的
 * 通道分叉**之前**，两条通道才可能被同一句话判读。
 */
function missingEnvMessage(method, missing) {
  return `能力 ${method} 需要环境变量 ${missing.join('、')}（宿主未设置）：插件侧缺该依赖无法执行，` +
    '请配置后重试（宿主不代管密钥，Key 只从环境注入）'
}

function missingEnvFailure(method, missing) {
  return { ok: false, code: 'needs_login', error: missingEnvMessage(method, missing) }
}

/* ---------------------------------------------------------------------------
 * 传输层归因（T-OBS-1 · EX-10 第 6 步）—— 唯一一份口径
 *
 * 闸门红的时候，`连不上 Step Studio（fetch failed）` / `连接 MCP 端点失败（…）：fetch failed`
 * 这类句子定不出因：undici 把真正的原因藏在 `err.cause.code` 里（对端没起 ⇒ ECONNREFUSED /
 * 端口被抢 ⇒ EADDRINUSE / 连不上超时 ⇒ UND_ERR_CONNECT_TIMEOUT / DNS ⇒ ENOTFOUND），
 * 一个字都不露出来，流水线就只能靠复跑消除——CI run 77 那一轮正是这样被写成
 * "瞬断、未定因"的（D5-T-090）。
 *
 * 为什么放在这里而不是各调用点各写一份：本仓的铁律是"两处各写一套 ⇒ 真身可达时
 * 界面悄悄换一副样子"（D3-D-043 / D5-T-126 同一形状）。归因文案是**凭据敏感面**
 * 的措辞口径，模型通道（lib/model-studio）与插件通道（lib/mcp-client）必须给出
 * 同形可比的一句话，所以白名单与洗地址的规则只有这一份。
 *
 * 口径（M3 铁律：文案里不许有凭据，审计不记 body）：
 *   - 只交**白名单机器码**：不在集合里的 code（可能带路径/URL/内部信息）一律不交，
 *     用白名单而不是黑名单——没人能保证未知 code 的取值是干净的；
 *   - 目标只交 **host:port**：路径、query、fragment、userinfo 一概不交（token 常藏在
 *     query 或 fragment 里），端口缺省按协议补 443/80，IPv6 主机补方括号；
 *   - cause 链最多走三层并记住已访问对象，防自引用死循环。
 * ------------------------------------------------------------------------- */

const TRANSPORT_CAUSE_CODES = [
  'ECONNREFUSED', 'ECONNABORTED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT',
  'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EACCES',
  'EADDRINUSE', 'EADDRNOTAVAIL', 'EPROTO', 'ERR_TLS_CERT_ALTNAME_INVALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET', 'UND_ERR_ABORTED', 'ABORT_ERR',
];
/** 超时/取消这一支在 Node 里是 DOMException（有 name 没 code），单独允许两个名字。 */
const TRANSPORT_CAUSE_NAMES = ['TimeoutError', 'AbortError'];

/** 从错误对象（含 cause 链）里取**白名单内**的机器码；取不到就回空串，绝不回原文。 */
function transportCauseCode(err) {
  let node = err;
  const seen = new Set();
  for (let depth = 0; depth < 3 && node && !seen.has(node); depth += 1) {
    seen.add(node);
    const code = typeof node.code === 'string' ? node.code : '';
    if (TRANSPORT_CAUSE_CODES.includes(code)) return code;
    const name = typeof node.name === 'string' ? node.name : '';
    if (TRANSPORT_CAUSE_NAMES.includes(name)) return name;
    node = node.cause;
  }
  return '';
}

/** 只交出 host:port；解析不出来就回空串（宁可不给归因，也不给一个没洗过的 URL）。 */
function transportTarget(urlText) {
  let url;
  try {
    url = new URL(String(urlText || ''));
  } catch {
    return '';
  }
  const host = String(url.hostname || '').replace(/^\[|\]$/g, '');
  if (!host) return '';
  const port = url.port || (url.protocol === 'https:' || url.protocol === 'wss:' ? '443' : '80');
  return `${host.includes(':') ? `[${host}]` : host}:${port}`;
}

/** 归因片段（可空）：`cause=ECONNREFUSED 目标=127.0.0.1:7788`，没有可交的信息就回空串。 */
function transportDetail(err, urlText) {
  const parts = [];
  const code = transportCauseCode(err);
  if (code) parts.push(`cause=${code}`);
  const target = transportTarget(urlText);
  if (target) parts.push(`目标=${target}`);
  return parts.join(' ');
}

module.exports = {
  ERROR_CODES,
  knownCodes,
  unknownCodes,
  withCode,
  codeOf,
  failure,
  missingEnvMessage,
  missingEnvFailure,
  transportCauseCode,
  transportTarget,
  transportDetail,
  TRANSPORT_CAUSE_CODES,
  TRANSPORT_CAUSE_NAMES,
};
