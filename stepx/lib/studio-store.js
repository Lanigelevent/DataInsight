/* =============================================================================
 * Step Studio 的**应用私有落盘**（配置 + 登录态 · 零依赖 · 无网络）
 *
 * 两个文件，两种敏感度：
 *   · config.json  —— {enabled, model, deviceId}：开关与模型名，deviceId 只是
 *                     登录服务侧的"同一台设备"标记，不是凭据；
 *   · session.json —— {cookie, savedAt, source, verifiedStudio}：**cookie 是凭据**。
 *
 * 为什么单独成模块（而不是散在 model-studio / studio-login 里各写一份）：
 *   两条通路都要回答"开没开、登录没登录"，而"两条通路各读一套配置"正是
 *   界面和引擎会给出不同结论的经典形状。读写口径只留这一份，双方 import 它。
 *
 * 纪律：
 *   · 路径只从环境取（DATAINSIGHT_STUDIO_CONFIG / DATAINSIGHT_STUDIO_SESSION）——
 *     宿主不替用户决定存哪，安卓侧由 EngineLauncher 指进 files/studio/；
 *   · 写入一律原子（临时文件 → rename）且 0600（Windows 上 chmod 是空操作，
 *     门禁对此打印"跳过"而不是假装验过）；
 *   · 读坏文件不得静默当成"没配置"：返回 problem，让调用方决定怎么如实显示；
 *   · **本模块不往外吐 cookie**：readSession 是内部件，界面只许看 status 摘要。
 * ============================================================================= */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const DEFAULT_MODEL = 'auto';
/* 站点模型 id 的形态（含 deepseek-flash[1m] 这类带方括号的），留 64 字符上限。 */
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._\-[\]]{0,63}$/;
const COOKIE_MAX = 8192;

/** 配置路径；未配置返回空串（PC 开发态仍由 STEPX_MODEL_BACKEND 显式开关）。 */
function configPath(env) {
  return String((env && env.DATAINSIGHT_STUDIO_CONFIG) || '').trim();
}

/** 会话路径；未配置返回空串（等价于"永远未登录"，不是错误）。 */
function sessionPath(env) {
  return String((env && env.DATAINSIGHT_STUDIO_SESSION) || '').trim();
}

function defaultConfig() {
  return { enabled: false, model: DEFAULT_MODEL, deviceId: '', found: false, problem: '' };
}

/**
 * 读配置。坏文件/读不出**不抛**：返回默认值 + problem（调用方如实显示）。
 * 缺文件不是 problem（第一次运行本来就该没有）。
 */
function readConfig(env) {
  const file = configPath(env);
  const out = defaultConfig();
  if (!file) return out;
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    /* problem 这一串**会被界面与报告抬头引用**（engine.note → 报告正文 → 归档 Markdown），
     * 而凭据与绝对路径不进界面/审计/日志/报告是硬线：fs 的 err.message 恰好带全路径
     * （"EACCES: permission denied, open 'C:\Users\…\config.json'"）。所以只取错误码，
     * 拿不到码就说"未知错误"，**不拿 message 凑**——宁可少一个字也不多说一个路径。 */
    if (err && err.code !== 'ENOENT') out.problem = `配置读不出：${err.code || '未知错误'}`;
    return out;
  }
  out.found = true;
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    out.problem = '配置文件不是合法 JSON（已按"关闭"处理，重新保存即可修复）';
    return out;
  }
  if (!doc || typeof doc !== 'object') {
    out.problem = '配置文件不是对象（已按"关闭"处理）';
    return out;
  }
  out.enabled = doc.enabled === true;
  out.model = typeof doc.model === 'string' && MODEL_PATTERN.test(doc.model.trim()) ? doc.model.trim() : DEFAULT_MODEL;
  out.deviceId = typeof doc.deviceId === 'string' && /^[0-9a-f]{8,64}$/i.test(doc.deviceId) ? doc.deviceId : '';
  return out;
}

/** 原子写私有文件：临时文件 → rename；任何一步失败都把临时件删掉再抛。 */
function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch { /* Windows 无 POSIX 模式 */ }
    fs.renameSync(tmp, file);
    try { fs.chmodSync(file, 0o600); } catch { /* 同上 */ }
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* 清理尽力而为 */ }
    throw err;
  }
}

/**
 * 合并写配置（只认 enabled / model / deviceId 三个键）。
 * 返回写后的完整配置（含 problem=''）。
 */
function writeConfig(env, patch) {
  const file = configPath(env);
  if (!file) {
    const err = new Error('没有配置模型后端配置文件路径（DATAINSIGHT_STUDIO_CONFIG）');
    err.code = 'no-config-path';
    throw err;
  }
  const current = readConfig(env);
  const next = {
    enabled: typeof (patch && patch.enabled) === 'boolean' ? patch.enabled : current.enabled,
    model: typeof (patch && patch.model) === 'string' && patch.model.trim() ? patch.model.trim() : current.model,
    deviceId: typeof (patch && patch.deviceId) === 'string' && patch.deviceId.trim() ? patch.deviceId.trim() : current.deviceId,
  };
  if (!MODEL_PATTERN.test(next.model)) {
    const err = new Error('模型名形态不合法（字母数字开头，允许 . _ - [ ] 空格，最长 64）');
    err.code = 'bad-model';
    throw err;
  }
  if (next.deviceId && !/^[0-9a-f]{8,64}$/i.test(next.deviceId)) {
    const err = new Error('deviceId 形态不合法（8–64 位十六进制）');
    err.code = 'bad-device-id';
    throw err;
  }
  writePrivate(file, `${JSON.stringify(next, null, 2)}\n`);
  return { ...next, found: true, problem: '' };
}

/** 设备标记：配置里没有就生成一枚并持久化；写不进去就用进程内的一枚（同进程内一致）。 */
let memoryDeviceId = '';
function ensureDeviceId(env) {
  const cfg = readConfig(env);
  if (cfg.deviceId) return cfg.deviceId;
  const id = randomBytes(16).toString('hex');
  try {
    writeConfig(env, { deviceId: id });
    return id;
  } catch {
    if (!memoryDeviceId) memoryDeviceId = id;
    return memoryDeviceId;
  }
}

/**
 * 读登录态。**返回值里有 cookie**，只许引擎内部用：
 * 界面/健康检查/诊断包都走 status 摘要或脱敏，不许把它原样交出去。
 */
function readSession(env) {
  const file = sessionPath(env);
  const out = { found: false, cookie: '', savedAt: '', source: '', verifiedStudio: null, problem: '' };
  if (!file) return out;
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    // 与 readConfig 同一条纪律：problem 会进界面/报告，绝不把 fs 的绝对路径 message 带出去。
    if (err && err.code !== 'ENOENT') out.problem = `会话文件读不出：${err.code || '未知错误'}`;
    return out;
  }
  out.found = true;
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    out.problem = '会话文件不是合法 JSON（请重新登录或粘贴登录态）';
    return out;
  }
  if (!doc || typeof doc !== 'object') {
    out.problem = '会话文件不是对象（请重新登录）';
    return out;
  }
  const cookie = typeof doc.cookie === 'string' ? doc.cookie.trim() : '';
  if (!cookie || cookie.length > COOKIE_MAX || /[\r\n]/.test(cookie)) {
    out.problem = cookie ? '会话 cookie 形态不对（超长或含换行）' : '会话文件里没有 cookie';
    return out;
  }
  out.cookie = cookie;
  out.savedAt = typeof doc.savedAt === 'string' ? doc.savedAt : '';
  out.source = doc.source === 'sms' || doc.source === 'paste' ? doc.source : '';
  out.verifiedStudio = doc.verifiedStudio === true ? true : doc.verifiedStudio === false ? false : null;
  return out;
}

/** 写登录态（唯一入口；cookie 已经过 normalizeCookie 校验）。 */
function writeSession(env, input) {
  const file = sessionPath(env);
  if (!file) {
    const err = new Error('没有配置会话文件路径（DATAINSIGHT_STUDIO_SESSION）');
    err.code = 'no-session-path';
    throw err;
  }
  const cookie = String((input && input.cookie) || '').trim();
  if (!cookie || cookie.length > COOKIE_MAX || /[\r\n]/.test(cookie)) {
    const err = new Error('会话 cookie 形态不对（空、超长或含换行）');
    err.code = 'bad-cookie';
    throw err;
  }
  const doc = {
    cookie,
    savedAt: new Date().toISOString(),
    source: input && input.source === 'sms' ? 'sms' : 'paste',
    verifiedStudio: input && input.verifiedStudio === true ? true : input && input.verifiedStudio === false ? false : null,
  };
  writePrivate(file, `${JSON.stringify(doc, null, 2)}\n`);
  return doc;
}

/**
 * 删会话文件（EX-09）：返回**可区分**的结果，并**复验**"真的没了"。
 *   removed  删掉且复查确认不存在 —— 这是唯一能被称成"已退出"的结果
 *   absent   没配路径 / 文件本来就不在 —— 等价于"没有需要清除的登录态"，不算失败
 *   failed   删除报错，或 rm 没报错但文件仍在（占用、只读目录、权限）
 * 旧实现只在 catch 里回一个 false，把"删不掉"和"没东西可删"混成同一个值，调用方
 * （logout）就把它整个丢掉了 —— 还躺在磁盘上的凭据于是被界面称为"已退出登录"。
 * 这里不再用 `force:true`：ENOENT 要能被分辨出来，其余错误码原样带上（只带机器码，
 * 不带路径、不带内容——err.message 里含路径，绝不能往外传）。
 */
const FS_REASON = /^[A-Z][A-Z0-9_-]{0,23}$/;
function fsReason(err) {
  const code = String((err && err.code) || '').toUpperCase().slice(0, 24);
  return FS_REASON.test(code) ? code : 'unknown';
}

function stillThere(file) {
  try {
    return fs.existsSync(file);
  } catch {
    return true; /* 连"在不在"都判不了，就当它还在：不许乐观 */
  }
}

function clearSession(env) {
  const file = sessionPath(env);
  if (!file) return { status: 'absent', reason: 'no-path' };
  try {
    fs.rmSync(file);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return stillThere(file)
        ? { status: 'failed', reason: 'still-there' }
        : { status: 'absent', reason: 'no-file' };
    }
    return { status: 'failed', reason: fsReason(err) };
  }
  if (stillThere(file)) return { status: 'failed', reason: 'still-there' };
  return { status: 'removed', reason: '' };
}

/** 文件权限位（门禁用；Windows 上返回 null 表示"这条判据在本平台不成立"）。 */
function fileMode(file) {
  if (process.platform === 'win32') return null;
  try {
    return fs.statSync(file).mode & 0o777;
  } catch {
    return null;
  }
}

module.exports = {
  DEFAULT_MODEL,
  MODEL_PATTERN,
  configPath,
  sessionPath,
  readConfig,
  writeConfig,
  ensureDeviceId,
  readSession,
  writeSession,
  clearSession,
  fileMode,
};
