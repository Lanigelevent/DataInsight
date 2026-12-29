/* =============================================================================
 * 设备内回环的鉴权判据（纯函数 · 零第三方依赖 · 无 I/O）
 *
 * 为什么必须有（StepBridge README 的原话）：
 *   **「本地回环不等于安全 —— Android 上 127.0.0.1 对同设备所有应用可达」**。
 *   /exec 免鉴权时，同一台手机上任何一个应用都能发一条 POST 删掉用户的数据集，
 *   不需要任何权限、不需要用户点一下。绑定 127.0.0.1 只挡住了网络侧，没挡住本机侧。
 *
 * 判据为什么单独成模块（M3-C-018：口径规则必须可求值）：
 *   鉴权是判断，不是 HTTP 行为。判断住在这里，门禁不需要起服务、不需要网络就能
 *   逐行下判（外部尺子），也能被反证（把判据改坏，尺子必须变红 = 双向变异）。
 *   server.js 只负责"把请求头和原始请求体交进来，按结论回 401 或继续"。
 *
 * 口径（照 StepBridge 移植并加一层重放防护）：
 *   · 令牌每次启动一枚，进程存活期内有效，重启即换新；
 *   · 签名串 = HMAC-SHA256(key = 令牌, msg = ts + "\n" + nonce + "\n" + 原始请求体)
 *     —— **两个换行是协议的一部分**，少一个就与安卓端算不出同一个值（跨运行时对账钉住）；
 *   · 签名打在**原始请求体字符串**上，必须在 JSON.parse 之前取，否则规范化对不上；
 *   · ±60s 时间窗 + nonce 一次性：本机两侧同一时钟，窗口本身不防时钟偏差，
 *     它唯一的作用是给重放划界；没有 nonce 去重，窗口内重放仍然成立，所以两件事一起做。
 *   · 缺省与非法 mode 都按 `sign`（fail-safe）；只有显式 `STEPX_HOST_TOKEN=off` 才关闭
 *     （I-4，2026-12-29：不再默认免鉴权）。
 *   · 错误文案**永远不含令牌与签名值**（拿到错误串等于拿到凭据的事不允许发生）。
 * ============================================================================= */
'use strict';

const crypto = require('node:crypto');

const MODES = ['off', 'token', 'sign'];
const WINDOW_MS = 60 * 1000;
const NONCE_CACHE_MAX = 4096;
const NONCE_PATTERN = /^[0-9a-f]{8,64}$/i;

/** 读环境决定模式：缺省与非法值都按 `sign`（fail-safe）；显式 `off` 才关闭开发态。 */
function readMode(env) {
  const raw = String((env && env.STEPX_HOST_TOKEN) || '').trim().toLowerCase();
  return MODES.includes(raw) ? raw : 'sign';
}

/** 每次启动一枚：24 字节随机数转 hex。 */
function mintToken(bytes) {
  const n = Number.isInteger(bytes) && bytes >= 16 && bytes <= 64 ? bytes : 24;
  return crypto.randomBytes(n).toString('hex');
}

/** 规范签名串的拼装（唯一一份写法，安卓端必须逐字节等价）。 */
function signaturePayload(ts, nonce, rawBody) {
  return `${ts}\n${nonce}\n${rawBody}`;
}

/** 算签名：十六进制小写。 */
function signPayload(token, ts, nonce, rawBody) {
  return crypto.createHmac('sha256', String(token)).update(signaturePayload(ts, nonce, rawBody), 'utf8').digest('hex');
}

/** 等长才算、才算比较：长度不等直接否，避免 timingSafeEqual 抛错。 */
function safeEqual(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/** 从 Authorization 头取 Bearer 令牌；取不出就返回空串（由调用方判为缺失）。 */
function bearerOf(authorization) {
  const raw = String(authorization || '').trim();
  const match = /^Bearer\s+(\S+)$/i.exec(raw);
  return match ? match[1] : '';
}

/** 取请求头（Node 已把名字转小写；容忍传进来的是大小写混合的对象）。 */
function headerOf(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const direct = headers[name];
  if (direct !== undefined) return String(direct);
  const lowered = String(name).toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lowered) return String(headers[key] ?? '');
  }
  return '';
}

/** nonce 去重集合：进程内、有上限、按插入顺序淘汰（不做持久化——重放窗口只有 ±60s）。 */
function createNonceCache(max) {
  const limit = Number.isInteger(max) && max > 0 ? max : NONCE_CACHE_MAX;
  const seen = new Map();
  return {
    has: (nonce) => seen.has(nonce),
    add: (nonce) => {
      seen.set(nonce, true);
      while (seen.size > limit) seen.delete(seen.keys().next().value);
      return true;
    },
    size: () => seen.size,
  };
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function hostNameOf(hostHeader) {
  const text = String(hostHeader || '').trim().toLowerCase();
  if (!text) return '';
  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    return end > 0 ? text.slice(0, end + 1) : text;
  }
  return text.replace(/:\d+$/, '');
}

/**
 * I-4（2026-12-29）：POST 端点的浏览器/DNS rebinding 边界（纯函数）。
 *  - Host 必须是回环主机名（防 DNS rebinding 把 evil.com 解析到 127.0.0.1）；
 *  - Origin 若在场则必须是本服务同源（防跨站页面 CSRF 调 /exec）；
 *  - Content-Type 必须是 application/json（浏览器跨源「简单请求」发不出该类型，且与服务口径一致）。
 */
function checkPostBoundary(input) {
  const headers = (input && input.headers) || {};
  const port = input && input.port ? String(input.port) : '';
  const hostName = hostNameOf(headerOf(headers, 'host'));
  if (!LOOPBACK_HOSTS.has(hostName)) {
    return { ok: false, status: 403, code: 'forbidden_host', error: 'Host 头不是本机回环地址：已拒绝（防 DNS rebinding）' };
  }
  const origin = headerOf(headers, 'origin').trim();
  if (origin) {
    let parsed;
    try {
      parsed = new URL(origin);
    } catch (_) {
      return { ok: false, status: 403, code: 'forbidden_origin', error: 'Origin 头无法解析：已拒绝' };
    }
    const originHost = String(parsed.hostname || '').toLowerCase();
    const normalizedOriginHost = originHost.includes(':') && !originHost.startsWith('[') ? `[${originHost}]` : originHost;
    const defaultPort = parsed.protocol === 'https:' ? '443' : parsed.protocol === 'http:' ? '80' : '';
    const originPort = parsed.port || defaultPort;
    if (!LOOPBACK_HOSTS.has(normalizedOriginHost) || !['http:', 'https:'].includes(parsed.protocol) || (port && originPort !== port)) {
      return { ok: false, status: 403, code: 'forbidden_origin', error: '跨源请求被拒绝：Origin 必须是本机同源页面' };
    }
  }
  const contentType = headerOf(headers, 'content-type').trim().toLowerCase();
  if (!/^application\/json(?:\s*;|$)/.test(contentType)) {
    return { ok: false, status: 415, code: 'unsupported_media_type', error: 'POST 请求必须带 Content-Type: application/json' };
  }
  return { ok: true };
}

function deny(reason, error) {
  return { ok: false, code: 'unauthorized', reason, error };
}

/**
 * 校验一个请求。
 * @param {object} input {mode, headers, rawBody, token, nowMs, nonces, windowMs}
 * @returns {{ok:true, ts:string, nonce:string} | {ok:false, code:'unauthorized', reason:string, error:string}}
 */
function verifyRequest(input) {
  const mode = (input && input.mode) || 'off';
  if (mode === 'off') return { ok: true, mode: 'off' };

  const headers = (input && input.headers) || {};
  const token = (input && input.token) || '';
  const nowMs = Number.isFinite(input && input.nowMs) ? input.nowMs : Date.now();
  const windowMs = Number.isFinite(input && input.windowMs) ? input.windowMs : WINDOW_MS;

  if (!token) {
    // 服务端没令牌 = 配置错了，不能让所有请求默默通过去（那是把门拆了当门开着）。
    return deny('server-token-missing', '服务端未配置宿主令牌，已拒绝执行（请检查 STEPX_HOST_TOKEN_VALUE）');
  }

  const presented = bearerOf(headerOf(headers, 'authorization'));
  if (!presented) return deny('no-authorization', '缺少 Authorization 头：设备内引擎的 /search 与 /exec 需要 Bearer 令牌');
  if (!safeEqual(presented, token)) return deny('bad-token', '令牌不匹配：可能是引擎进程已重启（令牌每次启动换新）');

  if (mode === 'token') return { ok: true, mode };

  const tsText = headerOf(headers, 'x-ts');
  if (!tsText) return deny('no-ts', '缺少 X-Ts 头：签名请求必须带毫秒时间戳');
  const ts = Number.parseInt(tsText, 10);
  if (!Number.isFinite(ts)) return deny('bad-ts', 'X-Ts 不是毫秒时间戳');
  if (Math.abs(nowMs - ts) > windowMs) {
    return deny('stale-ts', `X-Ts 超出 ±${Math.round(windowMs / 1000)} 秒时间窗（偏差 ${nowMs - ts} 毫秒）`);
  }

  const nonce = headerOf(headers, 'x-nonce');
  if (!nonce || !NONCE_PATTERN.test(nonce)) return deny('no-nonce', 'X-Nonce 缺失或形态不对：需要 8–64 位十六进制一次性随机串');
  const nonces = input && input.nonces;
  if (nonces && nonces.has(nonce)) return deny('replayed', '这个 nonce 已经用过：请求被判定为重放');

  const rawBody = typeof input.rawBody === 'string' ? input.rawBody : '';
  const signature = headerOf(headers, 'x-sig');
  if (!signature) return deny('no-sig', '缺少 X-Sig 头：签名请求必须带 HMAC-SHA256');
  if (!safeEqual(signature, signPayload(token, tsText, nonce, rawBody))) {
    return deny('bad-signature', 'X-Sig 校验不过：请求体、时间戳或 nonce 有一项与签名不一致');
  }

  if (nonces) nonces.add(nonce);
  return { ok: true, mode, ts: tsText, nonce };
}

module.exports = {
  MODES,
  WINDOW_MS,
  NONCE_CACHE_MAX,
  readMode,
  mintToken,
  signaturePayload,
  signPayload,
  safeEqual,
  bearerOf,
  headerOf,
  createNonceCache,
  verifyRequest,
  checkPostBoundary,
};
