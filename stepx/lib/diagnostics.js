/* =============================================================================
 * 设备内引擎的诊断包（T-DIAG-1 · 照 StepBridge 的「导出诊断包」移植）
 *
 * 为什么要有：审计与指标只能回答"今天调了多少次"，排障还要看"当时那台机器长什么样"。
 * 但诊断包天生是「把一堆东西打包带走」的形状——**最容易把会话、令牌、用户表格
 * 一起带走**。所以这里的顺序是先把边界写死，再谈导出：
 *
 *   白名单（只收这些）：
 *     payload 版本标记 / /health 快照 / 调用指标 / 脱敏后的配置摘要 /
 *     审计尾巴（≤200 条） / 引擎自身的 logcat 尾巴（≤300 行）
 *   黑名单（永远不进包）：
 *     数据集明文、studio/session.json、host-token —— 它们只作为**脱敏输入**
 *     （读出具体值用于替换），内容本身一个字节都不进 zip。
 *
 * 三条纪律：
 *   1) **先脱敏后落盘**（M3-C-029）：任何文本在写进 zip 之前都过 redactText；
 *      会话/令牌的具体值按字面替换，DSESSIONID/_uticket/Authorization/X-Sig/
 *      Cookie 等赋值形态按正则抹掉。图省事把"打包后再说"当脱敏，等于把裸值
 *      写进磁盘一次——删除之前它已经在盘上了。
 *   2) **白名单不是过滤器，是唯一来源**：entry 名字写死在 buildBundle 里，
 *      不从目录遍历、不拼用户输入，所以路径穿越与"顺手多打一个文件"都不成立。
 *   3) **尺子可自证**：buildBundle 允许注入 identity redactor（只给门禁用），
 *      同一份输入在"不脱敏"时必须能被扫描器抓到——否则"包是干净的"没有证据。
 *
 * 目录：<审计目录的兄弟位>/export（Android = files/export；开发机 =
 * stepx/.data/export，整条 .data 已在 .gitignore 内）。最多留 10 份，旧的先删。
 * ============================================================================= */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { auditStatus, callsSummary, tail } = require('./host-audit');
const { modelBackendStatus } = require('./model-backend');

const FORMAT = 'datainsight-diagnostics/1';
const FILE_PREFIX = 'DataInsight-diagnostics-';
const FILE_SUFFIX = '.zip';
const MAX_BUNDLES = 10;
const MAX_ENTRY_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 1536 * 1024;
const AUDIT_TAIL_LINES = 200;
const LOGCAT_TAIL_LINES = 300;
const REDACTED = '***';

/* ---------------------------------------------------------------------------
 * 脱敏（C-029 的唯一一份实现）
 * ------------------------------------------------------------------------- */

/**
 * 永远不当凭据、也永远不拿去全局替换的值。
 *
 * 为什么需要这张表：cookie 里除了会话票据还混着**标志位**（真机实测的登录态里就有
 * `_islogin=true`）。按"分段取值 ≥4 字符就算凭据"的旧规则，`true` 会被收进凭据集，
 * 而 `redactText` 做的是**无锚点子串替换**——于是整包里每一个 `true` 都变成 `***`：
 * 131 行审计日志有 123 行不再是合法 JSON，`ok` / `enabled` / `ready` / `writable`
 * 这些恰恰是排障要看的字段全被抹平（2026-10-27 真机诊断包实证）。
 *
 * 这张表只排除"不可能是凭据"的通用词与短纯数字，真实票据一条都排不掉 ⇒ 脱敏强度不变弱。
 */
const NON_SECRET_VALUES = /^(?:true|false|null|undefined|nan|none|no|yes|on|off|ok|default|auto|dev|test|prod|local|studio|sms|paste|session|cookie|token|secret|password|anonymous|guest|[a-z]{2}[-_][a-z]{2,4}|\d+|[a-z]{1,4})$/i;

/** 这个值像不像凭据——不像就别拿它去替换整包文本（宁可少抹一个通用词，不可打坏一份证据）。 */
function looksLikeCredential(value) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  return text.length >= 4 && !NON_SECRET_VALUES.test(text);
}

/**
 * 从一段文本里抹掉凭据：先替换**具体值**（会话/令牌文件里读出来的），再抹
 * 常见的赋值形态。顺序是刻意的——值替换不依赖字段名，形态替换兜住"值换了、
 * 字段还在"的日志行；两层叠加，漏一层的代价可控。
 *
 * @param {string} text 任意文本
 * @param {string[]} secrets 具体凭据值（短于 4 个字符、或属于通用词的不算凭据，避免误伤）
 */
function redactText(text, secrets = []) {
  let out = String(text === null || text === undefined ? '' : text);
  const values = [...new Set((Array.isArray(secrets) ? secrets : [])
    .map((v) => String(v === null || v === undefined ? '' : v).trim())
    .filter(looksLikeCredential))].sort((a, b) => b.length - a.length);
  for (const value of values) out = out.split(value).join(REDACTED);
  return out
    .replace(/(DSESSIONID|_uticket|_ckk)\s*[=:]\s*[^;,\s"']+/gi, `$1=${REDACTED}`)
    /* Cookie / Set-Cookie 是整行凭据：只抹第一段值等于把后半截留在包里 */
    .replace(/^\s*(set-cookie|cookie)\s*:\s*.*$/gim, `$1: ${REDACTED}`)
    .replace(/\bBearer\s+[^\s"',;]+/gi, `Bearer ${REDACTED}`)
    .replace(/\b(x-sig|x-nonce|authorization)\b\s*["']?\s*[:=]\s*["']?[^\s"',;}]+/gi, `$1=${REDACTED}`)
    .replace(
      /(["']?(?:cookie|cookies|set-cookie|authorization|token|password|passwd|secret|api[_-]?key|STEPX_HOST_TOKEN_VALUE)["']?\s*[:=]\s*["']?)[^\s"',;}]+/gi,
      `$1${REDACTED}`,
    )
    .replace(/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]+?(-----END [A-Z ]*PRIVATE KEY-----)/g, `$1${REDACTED}$2`);
}

/**
 * 收集"要抹掉的具体值"：宿主令牌 + 会话 cookie。
 *
 * 读的是黑名单文件，但**只取值、不取内容**——失败原因只留错误码（路径与
 * 错误码可以进包，内容不可以）。
 */
function collectSecrets(env, baseDir) {
  const secrets = new Set();
  const notes = [];
  const add = (value) => {
    // 判定只有一份：cookie 分段与整串走同一条"像不像凭据"的尺子，
    // 否则这里收进一个 `true`，写出去时就被替换成一整包的 `***`。
    if (looksLikeCredential(value)) secrets.add(String(value).trim());
  };
  const vars = env || {};
  add(vars.STEPX_HOST_TOKEN_VALUE);
  /* 2026-12-29（升级方案小项）：真模型档 Key 也进具体值替换表（错误串另有 redactCredential 兜底，这里双保险）。 */
  add(vars.STEPX_REAL_MODEL_KEY);

  const tokenFile = path.join(baseDir, 'host-token');
  try {
    if (fs.existsSync(tokenFile)) add(fs.readFileSync(tokenFile, 'utf8'));
  } catch (err) {
    notes.push(`宿主令牌文件读不出：${err && (err.code || err.message)}`);
  }

  const candidates = [];
  if (vars.DATAINSIGHT_STUDIO_SESSION) candidates.push(String(vars.DATAINSIGHT_STUDIO_SESSION));
  candidates.push(path.join(baseDir, 'studio', 'session.json'));
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      const cookie = typeof doc.cookie === 'string' ? doc.cookie : '';
      add(cookie);
      for (const part of cookie.split(';')) {
        const eq = part.indexOf('=');
        if (eq > 0) add(part.slice(eq + 1));
      }
      for (const item of Array.isArray(doc.cookies) ? doc.cookies : []) {
        add(typeof item === 'string' ? item : item && item.value);
      }
    } catch (err) {
      notes.push(`会话文件读不出：${err && (err.code || err.message)}`);
    }
  }
  return { secrets: [...secrets].sort((a, b) => b.length - a.length), notes };
}

/* ---------------------------------------------------------------------------
 * 白名单内容的采集
 * ------------------------------------------------------------------------- */

function readTextSafe(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** payload 版本标记（Android 上由 PayloadInstaller 写在 files/.payload-version）。 */
function payloadInfo(baseDir) {
  const marker = String(readTextSafe(path.join(baseDir, '.payload-version'))).trim();
  return {
    marker,
    markerFile: path.join(baseDir, '.payload-version'),
    appPresent: fs.existsSync(path.join(baseDir, 'app', 'server.js')),
    capabilityPresent: fs.existsSync(path.join(baseDir, 'DataInsight.capability.json')),
  };
}

/**
 * 引擎自身的 logcat 尾巴：只读本进程（--pid），读不到就**如实说读不到**。
 * 不做"去掉 --pid 再试一次"——那会把同设备其他应用的日志卷进包里，
 * 是比缺一段日志严重得多的泄漏。
 */
function logcatTail() {
  if (process.platform !== 'android' && !fs.existsSync('/system/bin/logcat')) {
    return { text: '', status: 'unavailable', note: '本机没有 logcat（非 Android 环境）' };
  }
  const bin = fs.existsSync('/system/bin/logcat') ? '/system/bin/logcat' : 'logcat';
  const res = spawnSync(bin, ['-d', `--pid=${process.pid}`, '-t', String(LOGCAT_TAIL_LINES)], {
    encoding: 'utf8',
    timeout: 1500,
    maxBuffer: 1024 * 1024,
  });
  if (res.error) {
    return { text: '', status: 'unavailable', note: `logcat 读不出：${res.error.code || res.error.message}` };
  }
  const text = String(res.stdout || '');
  if (res.status !== 0 || !text.trim()) {
    const reason = String(res.stderr || '').trim().split('\n')[0] || `退出码 ${res.status}`;
    return { text: '', status: 'unavailable', note: `logcat 读不出：${reason}` };
  }
  return { text, status: 'ok', note: '' };
}

/** 配置摘要：**只列已知键**，绝不把 process.env 整个交出去（那是凭据清单）。 */
function configSnapshot(env, baseDir) {
  const vars = env || {};
  const audit = auditStatus();
  const mode = vars.STEPX_HOST_TOKEN || 'off';
  return {
    hostAuth: {
      mode,
      required: mode !== 'off',
      tokenConfigured: Boolean(vars.STEPX_HOST_TOKEN_VALUE),
    },
    /* 与 /health 同一份形状（批 E-4）：Studio 四键 + 真模型四键子段 + active。
     * 形状只在 lib/model-backend 里拼一次；这个包同样不含 Key 值、base 地址与缺项名单。 */
    modelBackend: modelBackendStatus(vars),
    port: Number(vars.STEPX_PORT) || null,
    dataDir: vars.DATAINSIGHT_DATA_DIR || '',
    audit: {
      enabled: audit.enabled,
      dir: audit.dir,
      file: audit.file,
      writable: audit.writable,
      today: audit.today,
      lastError: audit.lastError,
    },
    exportDir: exportDir(),
    payload: payloadInfo(baseDir),
    envPresent: {
      SSL_CERT_FILE: Boolean(vars.SSL_CERT_FILE),
      DATAINSIGHT_STUDIO_SESSION: Boolean(vars.DATAINSIGHT_STUDIO_SESSION),
      DATAINSIGHT_AUDIT: vars.DATAINSIGHT_AUDIT === undefined ? 'default' : String(vars.DATAINSIGHT_AUDIT),
    },
  };
}

/* ---------------------------------------------------------------------------
 * 打包：白名单 → 脱敏 → 截断 → zip
 * ------------------------------------------------------------------------- */

/** 单条文本的上限（字节）；截断要写明，不把"少了一截"读成"本来就这么长"。 */
function capText(text, maxBytes = MAX_ENTRY_BYTES) {
  const buf = Buffer.from(String(text === null || text === undefined ? '' : text), 'utf8');
  if (buf.length <= maxBytes) return { text: buf.toString('utf8'), truncated: false };
  const head = buf.subarray(0, maxBytes).toString('utf8');
  return {
    text: `${head}\n…（已截断：原文 ${buf.length} 字节，上限 ${maxBytes} 字节）`,
    truncated: true,
  };
}

function auditTailText(notes) {
  const result = tail(AUDIT_TAIL_LINES);
  if (result.unreadable > 0) notes.push(`审计尾巴里有 ${result.unreadable} 行解析不动，已跳过`);
  if (result.entries.length === 0) {
    notes.push(auditStatus().enabled ? '今日还没有审计记录' : '审计已关闭（DATAINSIGHT_AUDIT=0），包内没有审计尾巴');
    return '';
  }
  return result.entries.map((entry) => JSON.stringify(entry)).join('\n');
}

const README_TEXT = [
  'DataInsight 诊断包（格式 datainsight-diagnostics/1）',
  '',
  '这份包给排障用，生成时已经先脱敏再落盘。',
  '',
  '白名单（只收这些）：',
  '- manifest.json     包自身的元信息与条目清单',
  '- config.json       脱敏后的配置摘要（鉴权档位、模型后端、目录、payload 标记）',
  '- health.json       /health 快照（不含令牌与会话内容）',
  '- calls.json        调用指标（今日/失败/最近一条）',
  '- audit-tail.jsonl  审计尾巴（最多 200 条，不含请求体）',
  '- logcat-tail.txt   引擎自身进程的 logcat 尾巴（最多 300 行；读不到就写明原因）',
  '',
  '黑名单（永远不进包）：',
  '- 数据集明文（data/ 下的用户表格）',
  '- Step Studio 会话文件（studio/session.json）',
  '- 宿主令牌文件（host-token）',
  '它们只作为脱敏输入：读出具体值用于替换，内容本身一个字节都不写入 zip。',
  '',
  '脱敏口径：所有文本在写入前替换令牌/会话的具体值，并抹掉',
  'DSESSIONID / _uticket / Authorization / X-Sig / Cookie 等赋值形态（替换为 ***）。',
  '如果仍然看到疑似凭据，请按 M3-C-029 处理并补判据，不要直接转发这份包。',
].join('\n');

/** 最小 STORED-only zip 写器（与 make-payload.mjs 同款；固定 DOS 时间，不做压缩）。 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0x6000;
const DOS_DATE = 0x5a21;

function makeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = String(entry.name || '');
    if (!name || name.startsWith('/') || name.includes('..') || name.includes('\\')) {
      throw new Error(`非法条目名：${name}`);
    }
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data || ''), 'utf8');
    const crc = crc32(data);
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(0, 8);
    lfh.writeUInt16LE(DOS_TIME, 10);
    lfh.writeUInt16LE(DOS_DATE, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(data.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    chunks.push(lfh, nameBuf, data);
    central.push({ nameBuf, crc, size: data.length, offset });
    offset += 30 + nameBuf.length + data.length;
  }
  const cdStart = offset;
  for (const e of central) {
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(DOS_TIME, 12);
    cd.writeUInt16LE(DOS_DATE, 14);
    cd.writeUInt32LE(e.crc, 16);
    cd.writeUInt32LE(e.size, 20);
    cd.writeUInt32LE(e.size, 24);
    cd.writeUInt16LE(e.nameBuf.length, 28);
    cd.writeUInt32LE(e.offset, 42);
    chunks.push(cd, e.nameBuf);
    offset += 46 + e.nameBuf.length;
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(central.length, 8);
  eocd.writeUInt16LE(central.length, 10);
  eocd.writeUInt32LE(offset - cdStart, 12);
  eocd.writeUInt32LE(cdStart, 16);
  chunks.push(eocd);
  return Buffer.concat(chunks);
}

/**
 * 组装诊断包（纯函数：读白名单来源 → 脱敏 → 截断 → zip 字节）。
 *
 * @param {object} opts {env, health, nowMs, baseDir, redactor}
 *   `redactor` 只给门禁做尺子自证用（identity 时必须能被扫描器抓到）；
 *   生产出口 exportDiagnostics 不传它。
 */
function buildBundle(opts = {}) {
  const env = opts.env || process.env;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const baseDir = opts.baseDir || path.dirname(auditStatus().dir);
  const redactor = typeof opts.redactor === 'function' ? opts.redactor : redactText;
  const notes = [];

  const collected = collectSecrets(env, baseDir);
  notes.push(...collected.notes);
  const secrets = collected.secrets;

  const health = opts.health || { ok: true, result: {} };
  const calls = health && health.result && health.result.calls ? health.result.calls : callsSummary(nowMs);
  const logcat = logcatTail();
  if (logcat.note) notes.push(logcat.note);
  const auditText = auditTailText(notes);

  /* redacted 由「实际用了哪个 redactor」决定，不写死：门禁注入 identity 做正向对照时，
   * manifest 必须如实说"没脱敏"，否则这份自证材料的元信息先撒了谎。 */
  const redacted = redactor === redactText;
  const manifest = {
    format: FORMAT,
    createdAt: new Date(nowMs).toISOString(),
    createdAtMs: nowMs,
    generator: 'stepx/lib/diagnostics.js',
    redacted,
    redaction: { mode: redacted ? 'literal+shape' : 'none', secrets: secrets.length },
    payload: payloadInfo(baseDir),
    process: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
      cwd: process.cwd(),
      uptimeSec: Math.round(process.uptime()),
    },
    notes,
  };

  const rawEntries = [
    { name: 'README.txt', text: README_TEXT },
    { name: 'manifest.json', text: JSON.stringify(manifest, null, 2) },
    { name: 'config.json', text: JSON.stringify(configSnapshot(env, baseDir), null, 2) },
    { name: 'health.json', text: JSON.stringify(health, null, 2) },
    { name: 'calls.json', text: JSON.stringify(calls, null, 2) },
    { name: 'audit-tail.jsonl', text: auditText },
    { name: 'logcat-tail.txt', text: logcat.text },
  ];

  const entries = [];
  let total = 0;
  let truncated = 0;
  for (const raw of rawEntries) {
    const safe = redactor(String(raw.text === null || raw.text === undefined ? '' : raw.text), secrets);
    const room = Math.max(0, Math.min(MAX_ENTRY_BYTES, MAX_TOTAL_BYTES - total));
    const capped = capText(safe, room);
    if (capped.truncated) truncated += 1;
    const data = Buffer.from(capped.text, 'utf8');
    entries.push({ name: raw.name, data });
    total += data.length;
  }
  if (truncated > 0) notes.push(`有 ${truncated} 个条目超过体积上限，已截断并写明`);
  /* manifest 里的 notes 是打包那一刻的快照；截断说明发生在它之后，所以随返回值
   * 一并交给调用方（server 把它们放进回执），不回头重写 zip 里的 manifest。 */
  return {
    zip: makeZip(entries),
    entries,
    notes: notes.map((note) => redactor(String(note), secrets)),
    secretsRedacted: secrets.length,
  };
}

/* ---------------------------------------------------------------------------
 * 落盘与保留
 * ------------------------------------------------------------------------- */

/** 导出目录：审计目录的兄弟位（Android = files/export；开发机 = stepx/.data/export）。 */
function exportDir() {
  return path.join(path.dirname(auditStatus().dir), 'export');
}

function fileStamp(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').replace('Z', '');
}

function pruneOld(dir, keep) {
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((name) => name.startsWith(FILE_PREFIX) && name.endsWith(FILE_SUFFIX));
  } catch {
    return [];
  }
  names.sort();
  const removed = [];
  while (names.length > keep) {
    const victim = names.shift();
    try {
      fs.rmSync(path.join(dir, victim), { force: true });
      removed.push(victim);
    } catch {
      /* 删不掉就留着：保留策略是尽力而为，不把导出带崩 */
    }
  }
  return removed;
}

/**
 * 导出诊断包到 files/export（或开发机 stepx/.data/export），返回可交给界面的回执。
 * 失败抛出带可读中文的 Error，由 server 包成契约失败。
 */
function exportDiagnostics(opts = {}) {
  const env = opts.env || process.env;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const bundle = buildBundle({ ...opts, env, nowMs });
  const dir = exportDir();
  fs.mkdirSync(dir, { recursive: true });
  const name = `${FILE_PREFIX}${fileStamp(nowMs)}${FILE_SUFFIX}`;
  const file = path.join(dir, name);
  fs.writeFileSync(file, bundle.zip, { mode: 0o600 });
  const removed = pruneOld(dir, MAX_BUNDLES);
  return {
    file,
    name,
    bytes: bundle.zip.length,
    entries: bundle.entries.map((entry) => ({ name: entry.name, bytes: entry.data.length })),
    notes: bundle.notes,
    redacted: true,
    secretsRedacted: bundle.secretsRedacted,
    pruned: removed,
  };
}

module.exports = {
  FORMAT,
  MAX_BUNDLES,
  MAX_ENTRY_BYTES,
  MAX_TOTAL_BYTES,
  redactText,
  collectSecrets,
  capText,
  buildBundle,
  makeZip,
  exportDiagnostics,
  exportDir,
  payloadInfo,
  configSnapshot,
  logcatTail,
};
