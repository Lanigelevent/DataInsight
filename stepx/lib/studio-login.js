/* =============================================================================
 * Step Studio 的**应用内登录**（SMS 验证码 + 粘贴登录态兜底 · 零依赖 · D-041/P0b）
 *
 * 协议来源：studio.stepx.com 公开网页端的 auth-core（2026-10 实测，非猜测）——
 *   POST {loginHost}/uc/system/sendNoLoginVcode   form-urlencoded
 *        login_account=00<区号>:<手机号> / account_belong=stepos / vcode_type=21
 *        validate_code_type=phone_code_validate / device_id / geetest_version=4 / lang
 *   POST {loginHost}/sso/new/vCodeUnionLogin     form-urlencoded
 *        account=同上 / vcode / sid=unionlogin / service=ucweb / account_belong
 *        validate_code_type / device_id / device_token / lang
 *   响应信封：{code,message,redirect,value}，**code === "200" 才算成功**（其余都是失败，
 *   连 HTTP 200 也可能是失败——只看 HTTP 状态会把"验证码错误"读成登录成功）。
 *   信封加密（envelope）在该站点是**可选**的：实测明文表单被接受（返回业务错误
 *   而不是"缺少加密字段"）。所以这里不实现加密，只把残余风险写进 D3/D5。
 *
 * 为什么登录要放在引擎而不是 App 里：
 *   · cookie 只该落在**应用私有目录**，由引擎统一写 0600 文件，App 不碰；
 *   · 登录成功后要立刻用同一枚 cookie 去 studio 接口验证（客户端做不到，因为
 *     跨域与 cookie 域规则都在 Node 侧）；
 *   · 错误必须过同一套脱敏（redactSecrets）——两处各写一套就是泄漏的形状。
 *
 * 三条不能省的诚实：
 *   1) 成功路径（真手机号 + 真验证码 → 站点回执 → studio 接口接受）**只能在真机
 *      上人工取证一次**；本模块把"验证结果"如实返回（verifiedStudio: true/false/null），
 *      界面不许把它说成已取证。
 *   2) 站点要求图形验证码时**不假装能过**：直接 needs_login + 改用粘贴登录态。
 *   3) 任何返回值/错误文案都不含 cookie：登录接口把 cookie 回显在 message 里也带不出去。
 *
 * EX-09 补一条同等级的诚实：**跳转由站点说了算，边界由我们说了算**。登录服务可以在任何
 * 一跳用 Location 把客户端支走，而 307/308 的语义就是"照原样重发那张表单"。所以出访只认
 * env 里配置的两个 origin（协议+主机+端口逐字相等），明文只允许回环，表单只回发起它的那一个
 * origin，越界响应的 Set-Cookie 不进 jar。白名单不许由响应的 Location 自行扩张；若现网合法
 * SSO 真需要经过第三个域，本策略会把那一次登录判成失败（交回粘贴登录态），而不是猜一个域放行。
 * ============================================================================= */
'use strict';

const http = require('node:http');
const https = require('node:https');
const { failure } = require('./error-code');
const {
  FALLBACK_MODELS,
  USER_AGENT,
  mergeSetCookie,
  normalizeCookie,
  redactSecrets,
  studioEffective,
} = require('./model-studio');
const {
  writeConfig,
  ensureDeviceId,
  readSession,
  writeSession,
  clearSession,
} = require('./studio-store');

const DEFAULT_LOGIN_HOST = 'https://login-studio.stepx.com';
const DEFAULT_API_BASE = 'https://studio.stepx.com';
const SEND_PATH = '/uc/system/sendNoLoginVcode';
const LOGIN_PATH = '/sso/new/vCodeUnionLogin';
const CHECK_PATH = '/login/new/login.html';
const MODELS_PATH = '/api/chat-models';
const PROJECTS_PATH = '/api/projects';
const ACCOUNT_BELONG = 'stepos';
const VCODE_TYPE = '21';
const VALIDATE_CODE_TYPE = 'phone_code_validate';
const LANG = 'zh_CN';
const DEFAULT_SEND_COOLDOWN_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 4;
const MAX_BODY = 512 * 1024;
const MAX_LOGIN_ATTEMPTS = 6;
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;

/** 进程内登录态（cookie 只在内存与私有会话文件里，不落日志、不进返回值）。 */
const loginJar = { cookie: '' };
let lastSend = { account: '', at: 0 };
let attempts = { count: 0, firstAt: 0 };

/** 只给门禁用：把冷却/次数/内存态清干净，避免用例之间互相污染。 */
function resetRuntimeState() {
  loginJar.cookie = '';
  lastSend = { account: '', at: 0 };
  attempts = { count: 0, firstAt: 0 };
}

function trimUrl(text) {
  return String(text || '').trim().replace(/\/+$/, '');
}

function loginHost(env) {
  return trimUrl((env && env.DATAINSIGHT_STUDIO_LOGIN_HOST) || DEFAULT_LOGIN_HOST);
}

function apiBase(env) {
  return trimUrl((env && env.DATAINSIGHT_STUDIO_BASE) || DEFAULT_API_BASE);
}

function intEnv(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sendCooldownMs(env) {
  return intEnv(env && env.DATAINSIGHT_STUDIO_SEND_COOLDOWN_MS, DEFAULT_SEND_COOLDOWN_MS, 0, 10 * 60 * 1000);
}

function timeoutMs(env) {
  return intEnv(env && env.DATAINSIGHT_STUDIO_LOGIN_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 1000, 60_000);
}

/**
 * 账号规整（与网页端 `V(account, cycode)` 逐字等价，外部尺子钉死）：
 *   已含冒号 → 原样；裸的 11 位大陆手机号 → `00<区号>:<号码>`；其余原样交服务端判。
 */
function normalizeAccount(phone, cycode) {
  const text = String(phone === null || phone === undefined ? '' : phone).trim();
  if (!text) return '';
  if (text.includes(':')) return text;
  const digits = String(cycode === null || cycode === undefined ? '86' : cycode).replace(/^\+/, '').trim() || '86';
  if (/^\d+$/.test(text) && /^1[3-9]\d{9}$/.test(text)) return `00${digits}:${text}`;
  return text;
}

/** 手机号打码（只给文案用；不含完整号码）。 */
function maskAccount(account) {
  const text = String(account || '');
  const tail = text.slice(-4);
  return tail ? `…${tail}` : '';
}

function netFailure(error) {
  return { ok: false, code: 'model_unavailable', error: redactSecrets(String(error || '')) };
}

/**
 * 出访边界（EX-09）：登录这条链上的每一笔请求都带着凭据——手机号+验证码的表单，或会话
 * cookie——而站点可以在**任何一跳**用 Location 把客户端支到别的地址去。三条口径全部只看
 * **配置**，白名单不许由响应的 Location 自行扩张：
 *   1) `transportAllowed`：明文只在回环放行（本机 mock 与 PC 联调的形状），其余一律要 TLS；
 *   2) `cookieTargetAllowed`：origin（协议+主机+端口）必须逐字等于配置里的两个主机之一。
 *      旧实现比的是 hostname，且额外放行 `*.stepx.com` 后缀——同主机换端口照样放行，仿冒
 *      后缀也放行；现在通配不再是理由（hostname 相等 ≠ origin 相等）。
 *   3) `bodyTargetAllowed`：带手机号/验证码的表单只回给**发起这一跳的那个 origin**，即使
 *      另一个主机也在配置里——验证码属于登录服务，不该跟着 SSO 飘到站点域。
 * 三个判定都是纯函数（只吃 URL 与 env，不吃 cookie），门禁直接求值；真实跳转面由本地
 * 双 mock 数出来（未信任主机收到几笔）。合法 SSO 的两域跳转（登录域↔站点域）仍然放行。
 */
function originOf(urlText) {
  try {
    const url = new URL(String(urlText || ''));
    return `${url.protocol}//${url.host}`;
  } catch {
    return '';
  }
}

function isLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '::1') return true;
  return /^127(\.\d{1,3}){3}$/.test(host);
}

function transportAllowed(urlText) {
  let url;
  try {
    url = new URL(String(urlText || ''));
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  if (url.protocol !== 'http:') return false;
  return isLoopbackHost(url.hostname);
}

function trustedOrigins(env) {
  return [loginHost(env), apiBase(env)].map(originOf).filter(Boolean);
}

function cookieTargetAllowed(urlText, env) {
  if (!transportAllowed(urlText)) return false;
  const origin = originOf(urlText);
  return Boolean(origin) && trustedOrigins(env).includes(origin);
}

function bodyTargetAllowed(urlText, chainOrigin, env) {
  if (!cookieTargetAllowed(urlText, env)) return false;
  return originOf(urlText) === chainOrigin;
}

/**
 * 越界时的失败信封：不发那一帧、不带 body、不带 cookie，文案里也没有凭据与路径。
 * `plain`（配置里就是明文外网）属接线问题；表单越域要交回用户换粘贴登录态；只带会话的
 * 探测越域属"这条路今天不通"。三种都不许被读成成功。
 */
function refusal(kind, form) {
  if (kind === 'plain') {
    return failure(
      'Step Studio 的登录地址是明文 HTTP：手机号与登录态不会发往非本机地址。请检查登录主机配置（只允许 https，或 127.0.0.1/localhost 的调试地址）',
      'capability_failed',
    );
  }
  if (kind === 'body') {
    return failure(
      'Step Studio 登录服务把这张表单重定向到了另一个主机：手机号与验证码只回同源，应用不会跟着发。请重试；若持续如此，请在电脑浏览器登录 studio.stepx.com 后用「粘贴登录态」',
      'needs_login',
    );
  }
  return failure(
    'Step Studio 登录服务把请求重定向到了未配置的地址：为守住凭据，应用不跟随该跳转。请重试；若持续如此，请在电脑浏览器登录 studio.stepx.com 后用「粘贴登录态」',
    form ? 'needs_login' : 'model_unavailable',
  );
}

/** 这一跳的目的地还能不能带凭据：先看在不在配置内，再看是不是明文降级。 */
function refuseFor(urlText, env, form) {
  if (!transportAllowed(urlText)) return refusal('plain', form);
  if (!cookieTargetAllowed(urlText, env)) return refusal('cross', form);
  return null;
}

/**
 * 底层请求：只做传输，不做业务判断；网络层失败返回 {ok:false}。
 * 带凭据的请求（表单或 jar）在**拨号之前**过一次出访边界（EX-09）：越域或明文降级都不
 * 发帧——守卫放在这里，是为了让"漏发"这一类失败根本没有机会发生，而不是事后擦日志。
 */
function rawRequest(urlText, options) {
  const { method = 'GET', body = null, jar = null, env } = options || {};
  return new Promise((resolve) => {
    let url;
    try {
      url = new URL(urlText);
    } catch {
      resolve(netFailure('登录服务地址不合法'));
      return;
    }
    const lib = url.protocol === 'https:' ? https : url.protocol === 'http:' ? http : null;
    if (!lib) {
      resolve(netFailure('登录服务只支持 http/https'));
      return;
    }
    const sensitive = body !== null || Boolean(jar && jar.cookie);
    if (sensitive) {
      const refused = refuseFor(urlText, env, body !== null)
      if (refused) {
        resolve(refused);
        return;
      }
    }
    const headers = {
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'User-Agent': USER_AGENT,
    };
    if (body !== null) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (jar && jar.cookie && cookieTargetAllowed(urlText, env)) headers.Cookie = jar.cookie;
    let req;
    try {
      req = lib.request(
        {
          hostname: url.hostname,
          port: url.port || undefined,
          path: `${url.pathname}${url.search}`,
          method,
          timeout: timeoutMs(env),
          headers,
        },
        (res) => {
          const chunks = [];
          let size = 0;
          res.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY) {
              req.destroy(new Error('响应过大'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            resolve({
              ok: true,
              status: res.statusCode || 0,
              text: Buffer.concat(chunks).toString('utf8'),
              setCookies: Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'] : [],
              location: String(res.headers.location || ''),
            });
          });
          res.on('error', (e) => resolve(netFailure(`登录服务响应中断：${e.message}`)));
        },
      );
    } catch (e) {
      resolve(netFailure(`登录请求发不出去：${e.message}`));
      return;
    }
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', (e) => resolve(netFailure(`连不上 Step Studio 登录服务：${e.message}`)));
    if (body !== null) req.write(body);
    req.end();
  });
}

/**
 * 请求 + 重定向（EX-09 的边界都在这里）：
 *   · 追一跳之前先判目的地——越域或明文降级 ⇒ 整条链就地失败，凭据一帧都不多发；
 *   · Set-Cookie 只按**这一跳的目的地**收：越界主机的响应没有资格写 jar（否则一枚
 *     POISON 就会跟着后续请求交给真站点，并被当作会话落盘）；
 *   · 307/308 要原样重发表单 ⇒ 额外要求目的地就是发起这一跳的那个 origin。
 * 合法 SSO 的形状（同源相对跳转、登录域↔站点域）仍然照常走。
 */
async function httpCall(urlText, options) {
  const env = options && options.env;
  const jar = (options && options.jar) || null;
  const form = (options && options.credentials) === 'form';
  const chainOrigin = originOf(urlText);
  let current = urlText;
  let method = (options && options.method) || 'GET';
  let body = options && options.body !== undefined ? options.body : null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const res = await rawRequest(current, { method, body, jar, env });
    if (!res.ok) return res;
    if (jar && res.setCookies.length && cookieTargetAllowed(current, env)) {
      jar.cookie = mergeSetCookie(jar.cookie, res.setCookies);
    }
    const redirect = [301, 302, 303, 307, 308].includes(res.status) && res.location;
    if (!redirect) return { ...res, finalUrl: current };
    let next = '';
    try {
      next = new URL(res.location, current).toString();
    } catch {
      return netFailure('登录服务的重定向地址不合法');
    }
    if (jar || body !== null) {
      const refused = refuseFor(next, env, form);
      if (refused) return refused;
      if (body !== null && (res.status === 307 || res.status === 308) && !bodyTargetAllowed(next, chainOrigin, env)) {
        return refusal('body', true);
      }
    }
    current = next;
    if (res.status !== 307 && res.status !== 308) {
      method = 'GET';
      body = null;
    }
  }
  return netFailure('登录服务重定向次数过多');
}

/** 业务信封判定：HTTP 2xx **且** code === "200" 才算成功（网页端 $Q 的同一条）。 */
function envelopeOf(res) {
  let doc = null;
  try {
    doc = JSON.parse(String(res.text || ''));
  } catch {
    doc = null;
  }
  const code = doc && doc.code !== undefined && doc.code !== null ? String(doc.code) : '';
  const httpOk = res.status >= 200 && res.status < 300;
  return { doc, code, httpOk, ok: httpOk && code === '200' };
}

function messageOf(env, res, envelope) {
  const raw = (envelope.doc && (envelope.doc.message || envelope.doc.msg)) || '';
  const text = raw ? String(raw) : `登录服务返回 HTTP ${res.status}`;
  return redactSecrets(text, loginJar.cookie);
}

/** 站点要求图形验证码时的唯一口径：不假装能过，交回用户换一条路。 */
function needsCaptcha(envelope) {
  const doc = envelope.doc || {};
  if (doc.needCaptcha === true || doc.need_captcha === true) return true;
  return /captcha|geetest|ct4|verify/i.test(String(doc.redirect || ''));
}

function failureOf(env, res, envelope, action) {
  if (!res.ok) return res;
  if (!envelope.httpOk) return failure(`${action}失败：登录服务返回 HTTP ${res.status}`, 'model_unavailable');
  if (needsCaptcha(envelope)) {
    return failure(
      `${action}需要图形验证码：应用内暂不支持人机校验，请在电脑浏览器登录 Step Studio 后复制 cookie，回到设置里用「粘贴登录态」`,
      'needs_login',
    );
  }
  return failure(`${action}失败：${messageOf(env, res, envelope)}`, 'invalid_params');
}

function noteAttempt() {
  const now = Date.now();
  if (!attempts.firstAt || now - attempts.firstAt > ATTEMPT_WINDOW_MS) attempts = { count: 0, firstAt: now };
  attempts.count += 1;
  return attempts.count <= MAX_LOGIN_ATTEMPTS;
}

function attemptsExhausted() {
  const now = Date.now();
  if (!attempts.firstAt || now - attempts.firstAt > ATTEMPT_WINDOW_MS) return false;
  return attempts.count >= MAX_LOGIN_ATTEMPTS;
}

/* ---------------------------------------------------------------------------
 * 对外的六个动作
 * ------------------------------------------------------------------------- */

/** 发验证码。成功时只回"已发送 + 冷却秒数"，不把服务端原始回执交出去。 */
async function sendLoginCode(options) {
  const env = (options && options.env) || process.env;
  const account = normalizeAccount(options && options.phone, options && options.cycode);
  if (!account) return failure('请输入手机号（大陆手机号 11 位，或带区号的 00xx:号码）', 'invalid_params');
  const cooldown = sendCooldownMs(env);
  const now = Date.now();
  if (lastSend.account === account && now - lastSend.at < cooldown) {
    const wait = Math.ceil((cooldown - (now - lastSend.at)) / 1000);
    return failure(`验证码已发送：请 ${wait} 秒后再试`, 'invalid_params');
  }
  const deviceId = ensureDeviceId(env) || 'stepx-app';
  const form = new URLSearchParams({
    login_account: account,
    account_belong: ACCOUNT_BELONG,
    vcode_type: VCODE_TYPE,
    validate_code_type: VALIDATE_CODE_TYPE,
    device_id: deviceId,
    geetest_version: '4',
    lang: LANG,
  }).toString();
  const res = await httpCall(`${loginHost(env)}${SEND_PATH}`, { method: 'POST', body: form, jar: loginJar, env, credentials: 'form' });
  const envelope = res.ok ? envelopeOf(res) : null;
  if (!res.ok || !envelope.ok) return failureOf(env, res, envelope || { doc: null, httpOk: false }, '验证码发送');
  lastSend = { account, at: Date.now() };
  return {
    ok: true,
    result: {
      sent: true,
      account: maskAccount(account),
      cooldownMs: cooldown,
      note: '验证码由 Step Studio 的登录服务下发；收不到请检查号码或稍后重试',
    },
  };
}

/** 登录。成功后写入应用私有会话文件，并立刻验证 Studio 接口是否接受它。 */
async function loginWithCode(options) {
  const env = (options && options.env) || process.env;
  const account = normalizeAccount(options && options.phone, options && options.cycode);
  const code = String((options && options.code) || '').trim();
  if (!account) return failure('请输入手机号（大陆手机号 11 位，或带区号的 00xx:号码）', 'invalid_params');
  if (!/^\d{4,6}$/.test(code)) return failure('验证码应为 4–6 位数字', 'invalid_params');
  if (attemptsExhausted()) {
    return failure('尝试次数过多：请 10 分钟后再试，或改用「粘贴登录态」', 'invalid_params');
  }
  const deviceId = ensureDeviceId(env) || 'stepx-app';
  const form = new URLSearchParams({
    account,
    vcode: code,
    sid: 'unionlogin',
    service: 'ucweb',
    account_belong: ACCOUNT_BELONG,
    validate_code_type: VALIDATE_CODE_TYPE,
    device_id: deviceId,
    device_token: '',
    lang: LANG,
  }).toString();
  const res = await httpCall(`${loginHost(env)}${LOGIN_PATH}`, { method: 'POST', body: form, jar: loginJar, env, credentials: 'form' });
  const envelope = res.ok ? envelopeOf(res) : null;
  if (!res.ok || !envelope.ok) {
    noteAttempt();
    return failureOf(env, res, envelope || { doc: null, httpOk: false }, '登录');
  }
  if (!loginJar.cookie) {
    return failure('登录接口返回成功，但没有拿到会话 cookie（请改用「粘贴登录态」）', 'needs_login');
  }
  const verification = await verifySession(env, loginJar.cookie);
  const saved = persistSession(env, { cookie: loginJar.cookie, source: 'sms', verifiedStudio: verification.studio });
  if (!saved.ok) return saved;
  attempts = { count: 0, firstAt: 0 };
  return {
    ok: true,
    result: {
      ...statusDetail(env),
      verification,
      note: verification.studio === true
        ? '登录成功，Studio 接口已接受该登录态'
        : '登录成功，但 Studio 接口尚未接受该登录态；模型调用可能仍不可用（可改用「粘贴登录态」）',
    },
  };
}

/**
 * 用一枚 cookie 现场验证两条通路：
 *   · 登录宿主 checkLogin（envelope code=200）——登录服务承认这枚会话；
 *   · Studio `/api/projects`——401/403 判"不被接受"，2xx 判"被接受"，其余"未知"。
 * `/api/projects` 是现已确认的鉴权端点（未登录实测 401），且只读。
 * `loginHost:false` 的口径是**没拿到登录服务的承认**（含连不上、跳转被本策略拒），
 * 不等于站点明确说不——界面标签就叫「登录服务未确认」，别读成"站点拒绝这枚 cookie"。
 */
async function verifySession(env, cookie) {
  const jar = { cookie };
  const [check, projects] = await Promise.all([
    httpCall(`${loginHost(env)}${CHECK_PATH}?lang=${LANG}`, { jar, env, credentials: 'session' }),
    httpCall(`${apiBase(env)}${PROJECTS_PATH}`, { jar, env, credentials: 'session' }),
  ]);
  let loginHostOk = false;
  if (check.ok) loginHostOk = envelopeOf(check).ok;
  let studio = 'unknown';
  if (projects.ok) {
    if (projects.status === 401 || projects.status === 403) studio = false;
    else if (projects.status >= 200 && projects.status < 300) studio = true;
  }
  return { loginHost: loginHostOk, studio };
}

/** 粘贴登录态（网页端复制整条 cookie）。先验证再落盘：401 直接拒绝并说清原因。 */
async function savePastedSession(options) {
  const env = (options && options.env) || process.env;
  const raw = (options && options.cookie) || '';
  const cookie = normalizeCookie(raw);
  if (!cookie) return failure('粘贴的登录态为空或形态不对（不能含换行，长度不超过 8KB）', 'invalid_params');
  if (!/[A-Za-z0-9_.\-]+=[^;\s]+/.test(cookie)) {
    return failure('粘贴内容不像 cookie：应形如「name=value; name2=value2」', 'invalid_params');
  }
  const verification = await verifySession(env, cookie);
  if (verification.studio === false) {
    return failure(
      'Studio 接口不接受这枚登录态（401）：可能已过期或复制不完整。请在电脑浏览器重新登录 studio.stepx.com 后，复制整条 Cookie 再粘贴',
      'needs_login',
    );
  }
  const saved = persistSession(env, { cookie, source: 'paste', verifiedStudio: verification.studio });
  if (!saved.ok) return saved;
  loginJar.cookie = cookie;
  return {
    ok: true,
    result: {
      ...statusDetail(env),
      verification,
      note: verification.studio === true
        ? '登录态已被 Studio 接口接受'
        : '登录态已保存，但 Studio 接口这次没回话（网络原因）；分析时若提示模型不可用，请重新粘贴',
    },
  };
}

function persistSession(env, input) {
  try {
    writeSession(env, input);
    return { ok: true };
  } catch (e) {
    if (e && (e.code === 'no-session-path' || e.code === 'bad-cookie')) {
      /* 会话文件没配好 = 接线问题，不是用户输入错：换成可读文案，code 不冒充参数错。 */
      return failure(`登录态保存不了：${e.message}`, 'capability_failed');
    }
    return failure(`登录态写盘失败：${(e && e.message) || '未知原因'}`, 'capability_failed');
  }
}

/**
 * 退出登录：删会话文件 + 清内存 jar。配置（开关/模型）一律不动。
 * **只有引擎复验过"文件确实没了"才叫已退出**（EX-09）：删不掉（被占用 / 权限 / 只读目录）
 * 就回报 capability_failed 并把原因码带上（只可能是 EPERM/EBUSY 这类机器码，没有路径、
 * 没有内容），界面据此说"退出没生效"，而不是把还躺在磁盘上的凭据称成已退出。
 * 内存 jar 无论如何都清——这一份至少不再被本进程使用；磁盘那份由失败文案如实指出来。
 */
function logout(options) {
  const env = (options && options.env) || process.env;
  const cleared = clearSession(env);
  loginJar.cookie = '';
  if (cleared && cleared.status === 'failed') {
    return failure(
      `退出登录没生效：会话文件删不掉（原因码 ${cleared.reason || 'unknown'}），登录态仍在应用私有目录里，` +
        '模型调用可能还会用上它。请关闭正在占用该文件的窗口后重试',
      'capability_failed',
    );
  }
  return { ok: true, result: statusDetail(env) };
}

/** 开/关模型后端并（可选）指定模型。写不进配置文件就是接线问题，如实报。 */
function setBackendEnabled(options) {
  const env = (options && options.env) || process.env;
  const enabled = options && options.enabled;
  if (typeof enabled !== 'boolean') return failure('enabled 必须是布尔值', 'invalid_params');
  const patch = { enabled };
  if (options && typeof options.model === 'string' && options.model.trim()) patch.model = options.model.trim();
  try {
    writeConfig(env, patch);
  } catch (e) {
    return failure(`模型后端配置写不进去：${(e && e.message) || '未知原因'}`, 'capability_failed');
  }
  return { ok: true, result: statusDetail(env) };
}

/** 站点模型目录（公开接口）；拿不到就交回兜底清单并写明来源，不冒充"站点列出的"。 */
async function listModels(options) {
  const env = (options && options.env) || process.env;
  const session = readSession(env);
  const jar = { cookie: session.cookie || '' };
  const res = await httpCall(`${apiBase(env)}${MODELS_PATH}`, { jar, env, credentials: 'session' });
  if (res.ok) {
    const { doc } = envelopeOf(res);
    const items = doc && Array.isArray(doc.items) ? doc.items : null;
    if (items && items.length) {
      const models = items
        .filter((item) => item && typeof item.id === 'string' && item.id)
        .map((item) => ({
          id: item.id,
          name: typeof item.name === 'string' && item.name ? item.name : item.id,
          isDefault: item.isDefault === true,
        }));
      if (models.length) return { ok: true, result: { models, source: 'site', note: '' } };
    }
  }
  return {
    ok: true,
    result: {
      models: FALLBACK_MODELS.map((m) => ({ id: m.id, name: m.name, isDefault: m.isDefault === true })),
      source: 'fallback',
      note: '这次没拿到站点模型目录（已用内置兜底清单）；登录后可在分析时直接使用',
    },
  };
}

/** 界面/控制台用的实况摘要：**没有 cookie、没有路径、没有原始回执**。 */
function statusDetail(env) {
  const eff = studioEffective(env);
  const session = readSession(env);
  return {
    enabled: eff.enabled,
    /* 登录态与开关是两件事：开关关着也可以先登录好（用户下一步才启用）。
     * 这里的 ready 只说"有没有可用的会话"，模型后端是否真的会走 Studio
     * 看 enabled —— 界面必须把这两件事分开说，否则"关了开关"会被读成"掉线了"。 */
    ready: Boolean(session.cookie),
    mode: eff.mode,
    model: eff.model,
    source: session.cookie ? session.source : '',
    savedAt: session.cookie ? session.savedAt : '',
    verifiedStudio: session.cookie ? session.verifiedStudio : null,
    /* 配置为什么没生效，从 studioEffective 一处取（C-036：同一份事实不留第二个读法）——
     * 这一串是安卓 StudioScreen「登录组件有配置问题」那条 ErrorBanner 的唯一来源，
     * 也是报告抬头如实说明"读不出开关状态"的同一个值。 */
    configProblem: eff.configProblem || '',
    sessionProblem: session.problem || '',
    canPersist: Boolean(String((env && env.DATAINSIGHT_STUDIO_SESSION) || '').trim()),
  };
}

module.exports = {
  DEFAULT_LOGIN_HOST,
  DEFAULT_API_BASE,
  normalizeAccount,
  loginHost,
  apiBase,
  originOf,
  transportAllowed,
  cookieTargetAllowed,
  bodyTargetAllowed,
  sendLoginCode,
  loginWithCode,
  savePastedSession,
  logout,
  setBackendEnabled,
  listModels,
  statusDetail,
  verifySession,
  resetRuntimeState,
};
