/* =============================================================================
 * 设备内引擎的审计记录（零第三方依赖 · 只记判据要看的字段，**不记请求体**）
 *
 * 为什么要有：回环鉴权把"谁能调"挡住了，但挡住了之后仍然需要知道"谁调过、
 * 有没有被拒"。StepBridge 的 `audit.jsonl` 是同一条思路，它的界面还把
 * 「审计尾巴 / 今日调用计数 / 导出诊断包」直接暴露给用户看——降级与拒绝
 * 不能只存在于日志文件里（C-014：可见）。
 *
 * 三条纪律：
 *   1) **不记请求体**：请求体里是用户的表格数据。数据集明文已经有 D3-D-021 的
 *      隔离与淘汰规则，不该再多一份副本散在审计目录里；
 *   2) **记不动就继续服务**：审计是旁路观测，写盘失败绝不能把 /exec 带崩。
 *      失败记进 lastError，由 /health 与状态条如实说出来（照 storeStatus 的做法）；
 *   3) **一行一条，且不可被内容撑成多行**：method / code 来自调用方，含换行或
 *      回车就能伪造"另一条记录"，所以落盘前一律压成单行并限长。
 *
 * 目录隔离：默认 `stepx/.data/audit`（与数据集同一 ignore 带）；测试经
 * `tmp-store.js` 把 DATAINSIGHT_AUDIT_DIR 指进同一临时根，跑完即删。
 * ============================================================================= */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const FILE_PREFIX = 'audit-';
const FILE_SUFFIX = '.jsonl';
const MAX_FIELD = 120;

let conf = null;
/** 与 datasets.js 同一条纪律：首次使用时才解析，测试可以先 require 本模块再改环境变量。 */
function config() {
  if (conf) return conf;
  conf = {
    dir: process.env.DATAINSIGHT_AUDIT_DIR || path.join(__dirname, '..', '.data', 'audit'),
    enabled: process.env.DATAINSIGHT_AUDIT !== '0',
  };
  return conf;
}

/** 测试隔离用：丢掉已缓存的目录配置，下一次重新读环境变量。 */
function resetConfig() {
  conf = null;
}

function dayKey(ms) {
  const d = new Date(Number.isFinite(ms) ? ms : Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function currentFile(nowMs) {
  return path.join(config().dir, `${FILE_PREFIX}${dayKey(nowMs)}${FILE_SUFFIX}`);
}

/** 压成单行并限长：调用方给什么都不能把一条记录拆成两条。 */
function oneLine(value) {
  if (value === undefined || value === null) return '';
  const flat = String(value).replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
  return flat.length > MAX_FIELD ? `${flat.slice(0, MAX_FIELD)}…` : flat;
}

let lastError = null;

/**
 * 记一笔。任何异常都吞下来并记进 lastError——审计不许把请求带崩。
 * @param {object} entry {method, ok, code, ms, peer, ts}
 */
function record(entry) {
  const conf = config();
  if (!conf.enabled) return { ok: false, skipped: true };
  const e = entry || {};
  const ts = Number.isFinite(e.ts) ? e.ts : Date.now();
  const line = JSON.stringify({
    ts,
    at: new Date(ts).toISOString(),
    method: oneLine(e.method),
    ok: e.ok === true,
    code: oneLine(e.code),
    /* 被拒的具体原因（no-token / stale-ts / replayed / bad-signature…）。有 code 说不清
     * 是哪一道挡的：unauthorized 可能是没带令牌、也可能是重放。这一项是排障时唯一
     * 能区分"配错了"与"有人在试"的信息，所以必须记；它同样是调用方给的字段之一，
     * 走 oneLine 压平限长，不让任何入参把一条记录撑成两条。 */
    reason: oneLine(e.reason),
    ms: Number.isFinite(e.ms) ? Math.max(0, Math.round(e.ms)) : null,
    peer: oneLine(e.peer),
  });
  try {
    fs.mkdirSync(conf.dir, { recursive: true });
    fs.appendFileSync(currentFile(ts), `${line}\n`);
    return { ok: true };
  } catch (err) {
    lastError = oneLine(err && err.message ? err.message : err);
    return { ok: false, error: lastError };
  }
}

/** 今天已记录多少条（读盘数，不靠内存计数器——进程重启也要说得出真话）。 */
function countToday(nowMs) {
  const conf = config();
  if (!conf.enabled) return 0;
  try {
    const text = fs.readFileSync(currentFile(nowMs === undefined ? Date.now() : nowMs), 'utf8');
    return text.split('\n').filter((line) => line.trim() !== '').length;
  } catch {
    return 0; // 文件不存在 = 今天还没有一条，不是错误
  }
}

/**
 * 今日调用指标（/health 的同级块 `calls`，T-DIAG-1）。
 *
 * 为什么从审计文件读而不是内存计数器：进程重启后今天的数还在，指标与审计
 * 永远是同一份事实（重启不清零，也没有两个会分叉的口径）。读不动就回零，
 * 不猜——`auditStatus().enabled` 会说清"本来是关的"。
 *
 * `lastMethod/lastCode` 来自调用方给的字段：压成单行后**再抹一遍 cookie 形态**，
 * 因为 /health 免鉴权，任何经审计流过来的字符串都不能把凭据带到那里去。
 */
function callsSummary(nowMs) {
  const summary = { today: 0, failed: 0, lastMethod: '', lastCode: '' };
  if (!config().enabled) return summary;
  const at = nowMs === undefined ? Date.now() : nowMs;
  let text = '';
  try {
    text = fs.readFileSync(currentFile(at), 'utf8');
  } catch {
    return summary;
  }
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  summary.today = lines.length;
  for (const line of lines) {
    let entry = null;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // 坏行只影响它自己，不让整块指标变成一句"读不出来"
    }
    if (entry && entry.ok === false) summary.failed += 1;
    summary.lastMethod = safeField(entry && entry.method);
    summary.lastCode = safeField(entry && entry.code);
  }
  return summary;
}

/** 审计字段的对外说法：单行 + 限长 + 抹掉凭据形态（/health 免鉴权，多一个字都是泄漏面）。 */
function safeField(value) {
  return oneLine(value)
    .replace(/(DSESSIONID|_uticket|_ckk)\s*[=:]\s*[^;,\s"']+/gi, '$1=***')
    .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer ***');
}

/** 尾部 n 条（新的在后）；解析不动的行如实丢掉，不猜内容。 */
function tail(n, nowMs) {
  const want = Number.isInteger(n) && n > 0 ? n : 50;
  let text = '';
  try {
    text = fs.readFileSync(currentFile(nowMs === undefined ? Date.now() : nowMs), 'utf8');
  } catch {
    return { entries: [], unreadable: 0, file: '' };
  }
  const lines = text.split('\n').filter((line) => line.trim() !== '').slice(-want);
  const entries = [];
  let unreadable = 0;
  for (const line of lines) {
    try {
      entries.push(JSON.parse(line));
    } catch {
      unreadable += 1;
    }
  }
  return { entries, unreadable, file: currentFile(nowMs === undefined ? Date.now() : nowMs) };
}

/** 给 /health 用的实况（照 datasets.js 的 storeStatus 形状：开关、目录、能不能写）。 */
function auditStatus(nowMs) {
  const conf = config();
  const at = nowMs === undefined ? Date.now() : nowMs;
  let writable = null;
  if (conf.enabled) {
    try {
      fs.mkdirSync(conf.dir, { recursive: true });
      fs.accessSync(conf.dir, fs.constants.W_OK);
      writable = true;
    } catch {
      writable = false;
    }
  }
  return {
    enabled: conf.enabled,
    dir: conf.dir,
    file: conf.enabled ? currentFile(at) : '',
    today: conf.enabled ? countToday(at) : 0,
    writable,
    lastError,
  };
}

module.exports = { record, countToday, callsSummary, tail, auditStatus, currentFile, dayKey, oneLine, config, resetConfig };
