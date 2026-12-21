/* =============================================================================
 * stepx/lib/model-usage.js —— 模型用量台账（按天落盘 · 批 L-1）
 *
 * 为什么要有：两条模型通道本来就在算 token 和时延，但算完就丢了——
 * `real-model.js` 的 `usage.total_tokens` 只进返回值、没人读；`model-studio.js` 的
 * `context.update.totalTokens` 被累进 `acc.sessionTokens` 后在 `createChat()` 里
 * 直接扔掉；`stats()` 那两组计数器只在门禁里用，进程一退全归零。于是"今天到底
 * 找模型跑了多少次、花了多少 token、第一次反馈要等多久"这句话**没有凭据**，
 * 而用户界面只能显示"今日调用数"这种和能力轨迹无关的数。
 *
 * 三条纪律（照 `host-audit.js` 的既有形状，不另造一套）：
 *   1) **按天一个文件、只记判据要看的字段**：不记提示词、不记正文、不记请求体。
 *      正文里是用户的表格数据，多一份副本就多一份泄漏面（D3-D-021 同一条理由）。
 *   2) **指标从盘上读，不靠内存计数器**：进程重启后今天的数还在，`/health` 说的
 *      和文件里躺的是同一份事实（照 `callsSummary()` 的做法）。
 *   3) **记不动就继续服务**：旁路观测写盘失败只进 `lastError`，由 `/health` 如实
 *      说出来，绝不把一次模型调用带崩（C-014：降级必须可见，但降级不等于罢工）。
 *
 * 凭据口径：`provider` 只留 **host[:port]**（去掉协议、路径、查询串），`model` 与
 * `code` 过 `safeField`（单行 + 限长 + 抹掉 cookie/Bearer/sk- 形态）。本模块**不读
 * 任何密钥环境变量**，也拿不到密钥值——它记的是"哪家、哪个模型、花了多少"，
 * 不是"用什么登录的"。
 *
 * 目录隔离：默认 `stepx/.data/usage`（与数据集同一 ignore 带）；测试经
 * `tmp-store.js` 把 `DATAINSIGHT_USAGE_DIR` 指进临时根；`DATAINSIGHT_MODEL_USAGE=0`
 * 整块关闭（关闭时 `usageSummary()` 回全零且 `enabled:false`，不说"今天没跑过"）。
 * ============================================================================= */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const FILE_PREFIX = 'model-usage-';
const FILE_SUFFIX = '.jsonl';
/** 一天一文件，最多留这么多个旧文件；只动自己的前缀，不碰别人的目录。 */
const RETAIN_DAYS = 14;
const MAX_FIELD = 80;
/** `/health` 免鉴权：模型榜最多报这么多条，多了既没用也是暴露面。 */
const TOP_MODELS = 5;

let conf = null;

/** 与 datasets.js / host-audit.js 同一条纪律：首次使用时才解析，测试可以先 require 再改环境。 */
function config() {
  if (conf) return conf;
  conf = {
    dir: process.env.DATAINSIGHT_USAGE_DIR || path.join(__dirname, '..', '.data', 'usage'),
    enabled: process.env.DATAINSIGHT_MODEL_USAGE !== '0',
  };
  return conf;
}

/** 测试隔离用：丢掉已缓存的目录配置。 */
function resetConfig() {
  conf = null;
}

function dayKey(ms) {
  const d = new Date(Number.isFinite(ms) ? ms : Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fileFor(nowMs) {
  return path.join(config().dir, `${FILE_PREFIX}${dayKey(nowMs)}${FILE_SUFFIX}`);
}

/** 压成单行并限长：含换行的入参不能把一条记录伪造成两条。 */
function oneLine(value) {
  if (value === undefined || value === null) return '';
  const flat = String(value).replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
  return flat.length > MAX_FIELD ? `${flat.slice(0, MAX_FIELD)}…` : flat;
}

/** 对外/落盘字段：单行 + 限长 + 抹掉凭据形态（与 host-audit 的 safeField 同一张清单）。 */
function safeField(value) {
  return oneLine(value)
    .replace(/(DSESSIONID|_uticket|_ckk)\s*[=:]\s*[^;,\s"']+/gi, '$1=***')
    .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer ***')
    .replace(/\bsk-[A-Za-z0-9_-]{4,}/g, 'sk-***');
}

/**
 * 服务商标签：只留 host[:port]。
 * 传进来的可能是完整 URL、也可能是已经剥过的 host；任何情况下都不保留
 * 协议、路径、查询串、片段与 userinfo——那几处是 Key 最爱藏的地方。
 */
function providerLabel(raw) {
  const value = oneLine(raw);
  if (!value) return '';
  try {
    const parsed = new URL(value);
    return safeField(parsed.host);
  } catch {
    /* 不是绝对 URL：当作 host 处理，截掉任何路径/查询形态再限长。 */
    return safeField(value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0]);
  }
}

function finiteInt(value) {
  const n = observed(value);
  return n === null ? null : Math.round(n);
}

let lastError = '';

/**
 * 记一笔模型用量。字段缺省一律按"没说"处理，不补 0：
 * `tokens:null` 与 `tokens:0` 是两句不同的话（前者是服务商没给 usage，后者是真花了 0）。
 * 返回落盘的条目（关闭时返回 null），调用方不需要处理失败——本函数不抛。
 */
function record(entry = {}) {
  const conf = config();
  if (!conf.enabled) return null;
  const at = Number.isFinite(Number(entry.at)) ? Number(entry.at) : Date.now();
  const row = {
    at,
    day: dayKey(at),
    channel: safeField(entry.channel || ''),
    provider: providerLabel(entry.provider),
    model: safeField(entry.model),
    ok: entry.ok === true,
    code: safeField(entry.code || ''),
    tokens: finiteInt(entry.tokens),
    ms: finiteInt(entry.ms),
    /* 第一次可见反馈的等待：流式为第一个增量到达的耗时，非流式等于整次耗时。
     * null 表示这一档没有观测到（例如失败），不写 0 冒充"秒回"。 */
    ttft: finiteInt(entry.ttft),
  };
  try {
    fs.mkdirSync(config().dir, { recursive: true, mode: 0o700 });
    fs.appendFileSync(fileFor(at), `${JSON.stringify(row)}\n`, 'utf8');
    pruneOld(at);
    return row;
  } catch (e) {
    /* 只取错误码：fs 的 message 里带绝对路径（studio-store.js 同一条理由）。 */
    lastError = (e && e.code) ? String(e.code) : 'write-failed';
    return null;
  }
}

/** 只删自己前缀的旧日文件：别的能力的文件不碰（insight_export_file 的 prune 同形）。 */
function pruneOld(nowMs) {
  const dir = config().dir;
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.startsWith(FILE_PREFIX) && n.endsWith(FILE_SUFFIX));
  } catch {
    return;
  }
  if (names.length <= RETAIN_DAYS) return;
  const keep = new Set();
  for (let i = 0; i < RETAIN_DAYS; i += 1) keep.add(`${FILE_PREFIX}${dayKey(Number(nowMs) - i * 86_400_000)}${FILE_SUFFIX}`);
  for (const name of names) {
    if (keep.has(name)) continue;
    try {
      fs.rmSync(path.join(dir, name), { force: true });
    } catch (e) {
      lastError = (e && e.code) ? String(e.code) : 'prune-failed';
    }
  }
}

/** 读某一天的行。**解析只有一份**（`readDay` 与跨天窗口都走这里，M3-C-061）。 */
function readDayFile(day) {
  if (!config().enabled) return [];
  let text = '';
  try {
    text = fs.readFileSync(path.join(config().dir, `${FILE_PREFIX}${day}${FILE_SUFFIX}`), 'utf8');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') rows.push(parsed);
    } catch {
      /* 坏行只影响它自己：不让一行残缺把整块指标变成"读不出来"。 */
      continue;
    }
  }
  return rows;
}

function readDay(nowMs) {
  return readDayFile(dayKey(nowMs === undefined ? Date.now() : nowMs));
}

function mean(values) {
  if (values.length === 0) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

/**
 * 读数与"没读数"是两件事：`null` 是服务商没给 / 这一档没观测到，`0` 是真花了 0。
 * `Number(null)` 等于 0，所以这里必须先把 null/undefined/非数挡掉——
 * 否则一条缺 usage 的响应会把合计与均值一起往下拽，把"没测到"洗成"没花钱"。
 */
function observed(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * 今日模型用量（/health 的同级块 `modelUsage`）。
 * 全部从当天文件算出来，重启后仍然说得出真话；没有读数的格子一律 null 而不是 0。
 */
function summarize(rows, day) {
  const summary = {
    day,
    calls: rows.length,
    ok: 0,
    failed: 0,
    /* 花了多少 token：只统计服务商确实给了 usage 的那些次，并把"几次没给"如实带出来。 */
    tokens: null,
    tokensUnknown: 0,
    /* 第一次反馈要等多久（毫秒均值）与整次耗时均值；没有观测到时为 null。 */
    ttftAvg: null,
    msAvg: null,
    byChannel: { studio: 0, real: 0, other: 0 },
    models: [],
  };
  const tokenRows = [];
  const ttftRows = [];
  const msRows = [];
  const perModel = new Map();
  for (const row of rows) {
    if (row.ok === true) summary.ok += 1;
    else summary.failed += 1;
    const channel = row.channel === 'studio' || row.channel === 'real' ? row.channel : 'other';
    summary.byChannel[channel] += 1;
    const tokens = observed(row.tokens);
    const ttft = observed(row.ttft);
    const ms = observed(row.ms);
    if (tokens === null) summary.tokensUnknown += 1;
    else tokenRows.push(tokens);
    if (ttft !== null) ttftRows.push(ttft);
    if (ms !== null) msRows.push(ms);
    const label = safeField(row.model) || '（未标注模型）';
    const bucket = perModel.get(label) || { model: label, calls: 0, tokens: null, unknown: 0 };
    bucket.calls += 1;
    if (tokens === null) bucket.unknown += 1;
    else bucket.tokens = (bucket.tokens || 0) + tokens;
    perModel.set(label, bucket);
  }
  summary.tokens = tokenRows.length > 0 ? tokenRows.reduce((a, b) => a + b, 0) : null;
  summary.ttftAvg = mean(ttftRows);
  summary.msAvg = mean(msRows);
  summary.models = [...perModel.values()]
    .sort((a, b) => (b.calls - a.calls) || (b.tokens || 0) - (a.tokens || 0) || a.model.localeCompare(b.model))
    .slice(0, TOP_MODELS);
  return summary;
}

/** 今日模型用量（/health 的同级块 `modelUsage`）。 */
function usageSummary(nowMs) {
  const at = nowMs === undefined ? Date.now() : nowMs;
  return summarize(readDay(at), dayKey(at));
}

/**
 * 一次任务窗口内的用量（批 M-1：「每次任务一行小结」）。
 *
 * 为什么按时间窗而不是再传一个 runId：台账每行已经带 `at`，而一次分析的起止时刻**调用方本来就知道**；
 * 为一个展示需求往线上载荷里加一个身份，就多一处会写错、会漏传的接缝（轮次身份只能有一个权威，
 * 那条教训见 D5-T-115 / `RunIdentity`）。窗口跨天时把涉及的那几天都读一遍，只取落在窗口里的行。
 *
 * 空窗口交回的是 `calls:0 / tokens:null`——"这一轮没找模型"与"没记到"仍然分得开，
 * 也不拿全零冒充一次成功的调用。
 *
 * **窗口本身要跟着交回**（批 BA / D7 `T-MODEL-HEADER-SCOPE-1`）：批 AX 立的对账判据要拿"抬头说的次数"
 * 与"台账同窗行数"比，可那时"同窗"其实是**驱动自己的观察窗**，而抬头的次数是**引擎这一次分析的窗**——
 * 两个窗口不同，差额就可能是纯口径差而不是矛盾（第十六轮的 +7 就是这么来的：那 7 行是整段走查的账，
 * 而抬头那份报告是其中一次分析）。修法不是把差额豁免掉，是**让抬头把自己的窗口说出来**：
 * 这里把 `window` 附在返回值上，抬头的文本才印得出边界，驱动的台账计数也才能按**同一个窗**去数。
 * 窗口无效（`fromMs` 缺、`to < from`）时交回两个 `null` 而不是"当前时刻"——不拿猜出来的窗冒充观察过。
 */
function windowSummary(range = {}) {
  const from = Number(range.fromMs);
  const to = Number.isFinite(Number(range.toMs)) ? Number(range.toMs) : Date.now();
  if (!Number.isFinite(from) || !(to >= from)) return { ...summarize([], dayKey(to)), window: { fromMs: null, toMs: null } };
  const days = new Set();
  for (let t = from; t <= to; t += 86_400_000) days.add(dayKey(t));
  days.add(dayKey(to));
  const rows = [];
  for (const day of days) {
    for (const row of readDayFile(day)) {
      const at = Number(row.at);
      if (Number.isFinite(at) && at >= from && at <= to) rows.push(row);
    }
  }
  return {
    ...summarize(rows, days.size === 1 ? dayKey(from) : `${dayKey(from)}~${dayKey(to)}`),
    // 设备进程内的 `Date.now()`：这两个数就是台账行 `at` 同一把钟上的刻度。
    window: { fromMs: from, toMs: to },
  };
}

/** 台账自身状况（照 auditStatus 的形状：开没开、写去哪、最近一次写失败）。 */
function usageStatus() {
  const conf = config();
  return {
    enabled: conf.enabled,
    dir: conf.dir,
    retainDays: RETAIN_DAYS,
    lastError,
  };
}

/** 测试用：清掉写盘失败的残留状态，避免上一条判据影响下一条。 */
function resetLastError() {
  lastError = '';
}

module.exports = {
  record,
  usageSummary,
  windowSummary,
  usageStatus,
  providerLabel,
  safeField,
  resetConfig,
  resetLastError,
  RETAIN_DAYS,
  TOP_MODELS,
};
