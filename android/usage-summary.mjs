#!/usr/bin/env node
/**
 * 模型用量摘要（清理/归档前留存，脱敏字段与 stepx/lib/model-usage.js 一致）：
 *   node android/usage-summary.mjs --serial <SERIAL> [--out <summary.json>]
 *   node android/usage-summary.mjs --file <model-usage-YYYY-MM-DD.jsonl> [--out ...]
 *   node android/usage-summary.mjs --dir <usage-dir> [--out ...]
 *   node android/usage-summary.mjs --selftest
 * 只读 files/usage/model-usage-*.jsonl（需 QA/debuggable 可 run-as；release 包不可读），
 * 输出次数/成功失败/token/耗时/首字等待的聚合与按模型分组；不记提示词与正文，不含费用估算
 * （自备 Key 费用以服务商账单为准）。--serial 模式在真机/模型轮清理 usage 前运行。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ADB = process.env.ADB || 'adb';
const PACKAGE = 'zcx.datainsight';
const USAGE_DIR = 'files/usage';

function argValue(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseRows(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row && typeof row === 'object') rows.push(row);
    } catch {
      /* 坏行只跳过自己 */
    }
  }
  return rows;
}

function aggregate(rows) {
  const make = () => ({ calls: 0, ok: 0, failed: 0, tokens: 0, tokensUnknown: 0, ms: 0, msCount: 0, ttft: 0, ttftCount: 0 });
  const total = make();
  const models = new Map();
  const days = new Set();
  for (const row of rows) {
    const key = `${row.provider || ''}/${row.model || ''}/${row.channel || ''}`;
    if (!models.has(key)) models.set(key, { key, provider: row.provider || '', model: row.model || '', channel: row.channel || '', ...make() });
    const targets = [total, models.get(key)];
    for (const t of targets) {
      t.calls += 1;
      if (row.ok === true) t.ok += 1;
      else t.failed += 1;
      const tokens = finiteOrNull(row.tokens);
      if (tokens === null) t.tokensUnknown += 1;
      else t.tokens += tokens;
      const ms = finiteOrNull(row.ms);
      if (ms !== null) { t.ms += ms; t.msCount += 1; }
      const ttft = finiteOrNull(row.ttft);
      if (ttft !== null) { t.ttft += ttft; t.ttftCount += 1; }
    }
    if (row.day) days.add(String(row.day));
  }
  const finish = (t) => ({
    ...t,
    tokens: t.tokensUnknown === t.calls ? null : t.tokens,
    avgMs: t.msCount ? Math.round(t.ms / t.msCount) : null,
    avgTtft: t.ttftCount ? Math.round(t.ttft / t.ttftCount) : null,
  });
  return {
    schema: 'datainsight-usage-summary/1',
    generatedAt: new Date().toISOString(),
    days: [...days].sort(),
    totals: finish(total),
    models: [...models.values()].map(finish).sort((a, b) => b.calls - a.calls),
    costEstimate: null,
    note: '费用按自备 Key 的服务商账单另算；本摘要只聚合 files/usage 的脱敏字段，不含提示词/正文',
  };
}

function readDevice(serial) {
  const adb = (args, timeout = 60000) => execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 }).trim();
  let listing;
  try {
    listing = adb(['shell', 'run-as', PACKAGE, 'ls', USAGE_DIR], 30000);
  } catch (e) {
    const text = `${e?.stdout ?? ''} ${e?.stderr ?? ''} ${e?.message ?? ''}`;
    if (/No such file|not found|没有那个文件/i.test(text)) return { rows: [], files: [] };
    throw e;
  }
  const files = listing.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^model-usage-.+\.jsonl$/.test(s));
  const rows = [];
  for (const name of files) rows.push(...parseRows(adb(['shell', 'run-as', PACKAGE, 'cat', `${USAGE_DIR}/${name}`], 30000)));
  return { rows, files };
}

function selftest() {
  const rows = parseRows([
    JSON.stringify({ day: '2026-12-29', channel: 'openai', provider: 'api.example', model: 'm1', ok: true, tokens: 10, ms: 100, ttft: 20 }),
    JSON.stringify({ day: '2026-12-29', channel: 'openai', provider: 'api.example', model: 'm1', ok: false, tokens: null, ms: 5, ttft: null }),
    'not-json',
  ].join('\n'));
  const s = aggregate(rows);
  const ok = rows.length === 2 && s.totals.calls === 2 && s.totals.ok === 1 && s.totals.failed === 1
    && s.totals.tokens === 10 && s.totals.tokensUnknown === 1 && s.totals.avgMs === 53
    && s.models.length === 1 && s.models[0].tokens === 10 && s.totals.avgTtft === 20;
  console.log(ok ? 'usage-summary selftest ok' : 'usage-summary selftest failed');
  process.exit(ok ? 0 : 1);
}

if (process.argv.includes('--selftest')) selftest();

const file = argValue('--file');
const dir = argValue('--dir');
const serial = argValue('--serial');
const out = argValue('--out');
let rows = [];
let files = [];
try {
  if (file) {
    files = [path.basename(file)];
    rows = parseRows(fs.readFileSync(file, 'utf8'));
  } else if (dir) {
    files = fs.readdirSync(dir).filter((n) => /^model-usage-.+\.jsonl$/.test(n));
    for (const name of files) rows.push(...parseRows(fs.readFileSync(path.join(dir, name), 'utf8')));
  } else if (serial) {
    const r = readDevice(serial);
    rows = r.rows;
    files = r.files;
  } else {
    console.error('用法：node android/usage-summary.mjs --serial <SERIAL> | --file <jsonl> | --dir <dir> [--out <json>] | --selftest');
    process.exit(2);
  }
  const summary = { ...aggregate(rows), sourceFiles: files };
  const text = JSON.stringify(summary, null, 2) + '\n';
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, text, 'utf8');
    console.log(`usage-summary: ${out}`);
  } else {
    process.stdout.write(text);
  }
  console.log(`usage-summary: files=${files.length} calls=${summary.totals.calls} ok=${summary.totals.ok} failed=${summary.totals.failed} tokens=${summary.totals.tokens} avgMs=${summary.totals.avgMs} avgTtft=${summary.totals.avgTtft}`);
} catch (e) {
  console.error(`[x] usage-summary 失败：${String(e?.message ?? e).slice(0, 240)}`);
  process.exit(1);
}
