#!/usr/bin/env node
/**
 * 本机遥测队列导出（M3-3 本地导出；不联网、不上传）：
 *   node android/telemetry-export.mjs --serial <SERIAL> [--out <file>]
 *   node android/telemetry-export.mjs --dir <queue-dir> [--out <file>]
 *   node android/telemetry-export.mjs --selftest
 * 只读 files/telemetry/queue/（需 QA/debuggable 可 run-as；默认关闭的 opt-in 队列，最多 50 条）。
 * 逐条解析并按 TelemetryPolicy 的白名单校验 schema/kind/字段键，坏件单列不混入正常事件；
 * 导出结果写本地 JSON（stdout 或 --out），不包含任何网络发送。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ADB = process.env.ADB || 'adb';
const PACKAGE = 'zcx.datainsight';
const QUEUE_DIR = 'files/telemetry/queue';
const FILE_RE = /^\d{13}-\d{6}\.json$/;
const KINDS = new Set([
  'crash', 'anr', 'app_start', 'analysis_finished', 'followup_finished',
  'text_summary_finished', 'text_followup_finished',
]);
const FIELDS = new Set([
  'event', 'outcome', 'cancelled', 'elapsedMs', 'versionName', 'versionCode',
  'sdk', 'errorType', 'message', 'stack', 'thread', 'reason',
]);

function argValue(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function parseAndValidate(file, text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return { invalid: { file, reason: '不是合法 JSON' } };
  }
  if (!obj || typeof obj !== 'object') return { invalid: { file, reason: '不是对象' } };
  if (obj.schema !== 'datainsight-telemetry/1') return { invalid: { file, reason: 'schema 不认' } };
  if (!KINDS.has(String(obj.kind || ''))) return { invalid: { file, reason: 'kind 不在白名单' } };
  const fields = obj.fields && typeof obj.fields === 'object' && !Array.isArray(obj.fields) ? obj.fields : null;
  if (!fields) return { invalid: { file, reason: '缺 fields 对象' } };
  const extra = Object.keys(fields).filter((k) => !FIELDS.has(k));
  if (extra.length) return { invalid: { file, reason: `字段不在白名单：${extra.join(',')}` } };
  return { event: { file, kind: obj.kind, at: obj.at, fields } };
}

function collect({ serial, dir }) {
  const names = [];
  const texts = new Map();
  if (dir) {
    for (const name of fs.readdirSync(dir).filter((n) => FILE_RE.test(n)).sort()) {
      names.push(name);
      texts.set(name, fs.readFileSync(path.join(dir, name), 'utf8'));
    }
    return { names, texts };
  }
  const adb = (args, timeout = 60000) => execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 }).trim();
  let listing;
  try {
    listing = adb(['shell', 'run-as', PACKAGE, 'ls', QUEUE_DIR], 30000);
  } catch (e) {
    const text = `${e?.stdout ?? ''} ${e?.stderr ?? ''} ${e?.message ?? ''}`;
    if (/No such file|not found|没有那个文件/i.test(text)) return { names: [], texts };
    throw e;
  }
  for (const name of listing.split(/\r?\n/).map((s) => s.trim()).filter((n) => FILE_RE.test(n)).sort()) {
    names.push(name);
    texts.set(name, adb(['shell', 'run-as', PACKAGE, 'cat', `${QUEUE_DIR}/${name}`], 30000));
  }
  return { names, texts };
}

function buildExport(pairs) {
  const events = [];
  const invalid = [];
  for (const [file, text] of pairs.texts) {
    const parsed = parseAndValidate(file, text);
    if (parsed.event) events.push(parsed.event);
    else invalid.push(parsed.invalid);
  }
  return {
    schema: 'datainsight-telemetry-export/1',
    exportedAt: new Date().toISOString(),
    eventCount: events.length,
    invalidCount: invalid.length,
    events,
    invalid,
    note: '本地只读导出；不上传、不改设备队列；白名单校验见 TelemetryPolicy',
  };
}

function selftest() {
  const good = parseAndValidate('1700000000000-000000.json', JSON.stringify({ schema: 'datainsight-telemetry/1', kind: 'app_start', at: 1, fields: { elapsedMs: 12 } }));
  const badKind = parseAndValidate('a.json', JSON.stringify({ schema: 'datainsight-telemetry/1', kind: 'secret', at: 1, fields: {} }));
  const badField = parseAndValidate('b.json', JSON.stringify({ schema: 'datainsight-telemetry/1', kind: 'crash', at: 1, fields: { token: 'x' } }));
  const badJson = parseAndValidate('c.json', 'not-json');
  const out = buildExport({ texts: new Map([['good.json', JSON.stringify({ schema: 'datainsight-telemetry/1', kind: 'app_start', at: 1, fields: { elapsedMs: 12 } })]]) });
  const ok = Boolean(good.event && good.event.kind === 'app_start') && Boolean(badKind.invalid) && Boolean(badField.invalid) && Boolean(badJson.invalid)
    && out.schema === 'datainsight-telemetry-export/1' && out.eventCount === 1 && out.invalidCount === 0;
  console.log(ok ? 'telemetry-export selftest ok' : 'telemetry-export selftest failed');
  process.exit(ok ? 0 : 1);
}

if (process.argv.includes('--selftest')) selftest();

const serial = argValue('--serial');
const dir = argValue('--dir');
const out = argValue('--out');
if (!serial && !dir) {
  console.error('用法：node android/telemetry-export.mjs --serial <SERIAL> | --dir <queue-dir> [--out <json>] | --selftest');
  process.exit(2);
}
try {
  const pairs = collect({ serial, dir });
  const exported = { source: dir ? 'dir' : 'device', files: pairs.names.length, ...buildExport(pairs) };
  const text = JSON.stringify(exported, null, 2) + '\n';
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, text, 'utf8');
    console.log(`telemetry-export: ${out}`);
  } else {
    process.stdout.write(text);
  }
  console.log(`telemetry-export: files=${exported.files} events=${exported.eventCount} invalid=${exported.invalidCount}`);
} catch (e) {
  console.error(`[x] telemetry-export 失败：${String(e?.message ?? e).slice(0, 240)}`);
  process.exit(1);
}
