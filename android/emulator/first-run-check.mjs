#!/usr/bin/env node
/* =============================================================================
 * android/emulator/first-run-check.mjs —— 清数据后的首启体验回归（专用模调器）
 *
 * 为什么单独一条：
 *   常规 device-check 不清应用数据，`D-120` 遇到 onboarding.completed 已置位时
 *   仍记通过，首启引导/样例/主按钮导航这条第一印象动线从未被真正走过。
 *   本脚本只允许在登记过的专用 AVD 上运行，用 `pm clear` 造出真正的新用户状态，
 *   逐格验证：
 *     A. 跳过引导 → 概览主按钮进入分析 → 底部「概览」能返回；设置首屏可直接看到模型入口；
 *     B. 引导页「导入样例数据，立即体验」一次点击自动进入报告，执行体如实标注；
 *        返回列表后样例统计与格式一致（表格 1 张 · CSV），不出现旧文案；
 *     C. 空态「导入样例并立即分析」一键到报告。
 *   真机永远拒绝（不看命令行自称，只认 emulator-* / qemu=1 / AVD 登记簿）。
 *
 * 用法：
 *   node android/emulator/first-run-check.mjs [--serial emulator-5554] [--apk <apk 路径>]
 *   --apk  先安装指定 APK（-r -d）；不给则要求目标模拟器已安装应用
 *   DI_FIRST_RUN_REGISTRY=<file>  用临时 AVD 登记簿（如 DI-API34 跨 API/大字体验证）；默认专用登记簿
 *
 * 产物：android/emulator/runs/first-run-check-<时间戳>.log
 * =============================================================================
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EMU_DIR = path.dirname(fileURLToPath(import.meta.url));
const ANDROID_DIR = path.resolve(EMU_DIR, '..');
const ROOT = path.resolve(ANDROID_DIR, '..');
const TOOLCHAIN = process.env.ANDROID_TOOLCHAIN ?? path.join(os.homedir(), 'toolchain');
const SDK = process.env.ANDROID_HOME ?? path.join(TOOLCHAIN, 'android-sdk');
const ADB = path.join(SDK, 'platform-tools/adb.exe');
const PACKAGE = 'zcx.datainsight';
const ACTIVITY = 'zcx.datainsight/.MainActivity';
const REGISTRY = process.env.DI_FIRST_RUN_REGISTRY
  ? path.resolve(process.env.DI_FIRST_RUN_REGISTRY)
  : path.join(EMU_DIR, 'dedicated-avds.json');
const RUNS = path.join(EMU_DIR, 'runs');

function argValue(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

if (process.argv.includes('--help')) {
  console.log('用法：node android/emulator/first-run-check.mjs [--serial emulator-5554] [--apk <apk>]');
  process.exit(0);
}

const logLines = [];
function log(line = '') {
  const text = String(line);
  console.log(text);
  logLines.push(text);
}
function flushLog() {
  try {
    fs.mkdirSync(RUNS, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(RUNS, `first-run-check-${stamp}.log`);
    fs.writeFileSync(file, logLines.join('\n') + '\n', 'utf8');
    return file;
  } catch {
    return '';
  }
}

function adb(args, timeout = 60000, input) {
  return execFileSync(ADB, ['-s', serial, ...args], {
    encoding: 'utf8',
    timeout,
    input,
    maxBuffer: 32 * 1024 * 1024,
  });
}
function adbText(args, timeout = 60000) {
  try {
    return adb(args, timeout).trim();
  } catch (e) {
    return String(e.stdout ?? '') + String(e.stderr ?? '');
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readDedicatedAvds() {
  try {
    const raw = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
    return Array.isArray(raw.avds) ? raw.avds.filter((x) => typeof x === 'string' && x) : [];
  } catch {
    return [];
  }
}
function avdNameOf(s) {
  try {
    const out = execFileSync(ADB, ['-s', s, 'emu', 'avd', 'name'], {
      encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024,
    }).trim();
    return out.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !/^OK\b/i.test(x))[0] ?? '';
  } catch {
    return '';
  }
}
function devicesText() {
  try {
    return execFileSync(ADB, ['devices', '-l'], { encoding: 'utf8', timeout: 30000 });
  } catch {
    return '';
  }
}

const serialArg = argValue('--serial', '');
const dedicated = readDedicatedAvds();
let serial = serialArg;
if (!serial) {
  for (const line of devicesText().split(/\r?\n/)) {
    const candidate = /^\s*(emulator-\d+)\b/.exec(line)?.[1];
    if (!candidate) continue;
    if (dedicated.includes(avdNameOf(candidate))) {
      serial = candidate;
      break;
    }
  }
}
if (!serial) {
  log('[x] 没找到登记在 dedicated-avds.json 里的专用模拟器；本脚本不会在真机或未登记设备上清数据');
  flushLog();
  process.exit(1);
}
if (!/^emulator-\d+$/.test(serial)) {
  log(`[x] 拒绝目标 ${serial}：首启回归要清空应用数据，只允许 emulator-<端口>`);
  flushLog();
  process.exit(1);
}
const qemu = adbText(['shell', 'getprop', 'ro.kernel.qemu'], 30000);
const observedAvd = avdNameOf(serial);
if (qemu !== '1' || !dedicated.includes(observedAvd)) {
  log(`[x] 目标身份未过闸：serial=${serial} qemu=${qemu || '空'} avd=${observedAvd || '空'}（登记簿=${dedicated.join('/') || '空'}）`);
  flushLog();
  process.exit(1);
}
log(`[target] ${serial} · AVD=${observedAvd} · qemu=1（专用测试模拟器，可清应用数据）`);

const apkArg = argValue('--apk', '');
if (apkArg) {
  const apk = path.resolve(apkArg);
  if (!fs.existsSync(apk)) {
    log(`[x] APK 不在场：${apk}`);
    flushLog();
    process.exit(1);
  }
  let out = adbText(['install', '-r', '-d', apk], 300000);
  if (!/Success/i.test(out) && /UPDATE_INCOMPATIBLE/i.test(out)) {
    /* 专用测试机上可能装着发布证书签名的正式包；先卸载再装本轮的调试/QA 包。 */
    log('[install] 现有包签名不一致，专用模拟器上先卸载再安装');
    adbText(['uninstall', PACKAGE], 120000);
    out = adbText(['install', '-r', '-d', apk], 300000);
  }
  log(`[install] ${out.split(/\r?\n/).slice(-1)[0] || out.slice(0, 120)}`);
  if (!/Success/i.test(out)) {
    log('[x] APK 安装失败');
    flushLog();
    process.exit(1);
  }
}

function decodeXml(text) {
  return String(text)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
}

function parseNodes(xml) {
  const out = [];
  const tagRe = /<node\b[^>]*\/>/g;
  let m;
  while ((m = tagRe.exec(xml))) {
    const attrs = {};
    const attrRe = /([A-Za-z_][\w-]*)="([^"]*)"/g;
    let a;
    while ((a = attrRe.exec(m[0]))) attrs[a[1]] = a[2];
    const b = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(attrs.bounds ?? '');
    if (!b) continue;
    out.push({
      text: decodeXml(attrs.text ?? ''),
      desc: decodeXml(attrs['content-desc'] ?? ''),
      clickable: attrs.clickable === 'true',
      x1: Number(b[1]), y1: Number(b[2]), x2: Number(b[3]), y2: Number(b[4]),
      cx: Math.round((Number(b[1]) + Number(b[3])) / 2),
      cy: Math.round((Number(b[2]) + Number(b[4])) / 2),
    });
  }
  return out;
}

async function dump() {
  for (let i = 0; i < 10; i++) {
    try {
      adbText(['shell', 'uiautomator', 'dump', '/sdcard/di-first-run.xml'], 30000);
      const xml = adbText(['exec-out', 'cat', '/sdcard/di-first-run.xml'], 30000);
      if (xml.includes('<hierarchy')) return { xml, nodes: parseNodes(xml) };
    } catch {
      /* 偶发 dump 失败重试；连续失败按空帧继续由 wait 判红 */
    }
    await sleep(450);
  }
  return { xml: '', nodes: [] };
}

function hasText(frame, text, { exact = false } = {}) {
  return frame.nodes.some((n) => (exact ? n.text === text : n.text.includes(text)));
}
function nodeByText(frame, text, { exact = false, bottom = false } = {}) {
  const hits = frame.nodes.filter((n) => (exact ? n.text === text : n.text.includes(text)));
  if (!hits.length) return null;
  hits.sort((a, b) => a.cy - b.cy);
  return bottom ? hits[hits.length - 1] : hits[0];
}
function tapPoint(x, y) {
  adbText(['shell', 'input', 'tap', String(x), String(y)], 30000);
}
function tapText(frame, text, opts = {}) {
  const node = nodeByText(frame, text, opts);
  if (!node) return false;
  tapPoint(node.cx, node.cy);
  return true;
}
function tapDesc(frame, desc) {
  const node = frame.nodes.find((n) => n.desc === desc);
  if (!node) return false;
  tapPoint(node.cx, node.cy);
  return true;
}
async function waitText(text, timeoutMs = 12000, opts = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = await dump();
  while (Date.now() < deadline) {
    if (hasText(last, text, opts)) return { ok: true, frame: last };
    await sleep(500);
    last = await dump();
  }
  return { ok: hasText(last, text, opts), frame: last };
}
async function waitUntil(predicate, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  let last = await dump();
  while (Date.now() < deadline) {
    if (predicate(last)) return { ok: true, frame: last };
    await sleep(500);
    last = await dump();
  }
  return { ok: predicate(last), frame: last };
}

function clearApp() {
  const out = adbText(['shell', 'pm', 'clear', PACKAGE], 60000);
  return /\bSuccess\b/i.test(out);
}
function launchApp() {
  adbText(['shell', 'am', 'force-stop', PACKAGE], 30000);
  adbText(['shell', 'am', 'start', '-W', '-n', ACTIVITY], 60000);
}
async function passOnboarding({ toSample }) {
  let f = await waitText('欢迎使用 DataInsight', 15000);
  if (!f.ok) return { ok: false, step: '欢迎页未出现', frame: f.frame };
  await sleep(400);
  f = { ok: true, frame: await dump() };
  if (!tapText(f.frame, '开始', { exact: true })) return { ok: false, step: '找不到「开始」', frame: f.frame };
  f = await waitText('准备就绪', 15000);
  if (!f.ok) return { ok: false, step: '未到达准备就绪页', frame: f.frame };
  /* 等 AnimatedContent 落定后再点；点击被系统吞掉时在仍停留本页的情况下再补一次。 */
  await sleep(600);
  f = { ok: true, frame: await dump() };
  if (!hasText(f.frame, '准备就绪')) {
    f = await waitText('准备就绪', 8000);
    if (!f.ok) return { ok: false, step: '准备就绪页在点击前消失', frame: f.frame };
  }
  const label = toSample ? '导入样例数据，立即体验' : '直接进入主界面';
  const clicked = tapText(f.frame, label, { exact: false });
  if (!clicked) return { ok: false, step: `找不到「${label}」`, frame: f.frame };
  await sleep(1200);
  let after = await dump();
  if (hasText(after, '准备就绪')) {
    tapText(after, label, { exact: false });
    await sleep(1200);
  }
  return { ok: true, step: `已点「${label}」`, frame: after };
}

function valueAboveLabel(frame, labelText) {
  const label = nodeByText(frame, labelText, { exact: true });
  if (!label) return null;
  const candidates = frame.nodes
    .filter((n) => /^\d+$/.test(n.text.trim()) && n.cy <= label.cy && label.cy - n.cy < 300)
    .sort((a, b) => Math.abs(a.cy - label.cy) - Math.abs(b.cy - label.cy));
  return candidates[0]?.text.trim() ?? null;
}

const results = [];
function verdict(name, ok, note) {
  results.push({ name, ok: Boolean(ok), note });
  log(`  ${ok ? '[ok]' : '[FAIL]'} ${name}${note ? '  —— ' + note : ''}`);
}

async function main() {
  log('');
  log('== 首启体验回归（专用模拟器 · 清应用数据）==');

  /* A. 跳过引导 → 概览主按钮 → 分析 → 底部概览返回；设置首屏模型入口 */
  log('\n[A] 跳过引导 · 主按钮导航 · 设置首屏');
  verdict('清空应用数据', clearApp(), 'pm clear');
  launchApp();
  let step = await passOnboarding({ toSample: false });
  verdict('完整走过三页引导并直达主界面', step.ok, step.step);
  let f = await waitText('本机工作台', 15000);
  verdict('跳过引导后落到概览', f.ok, f.ok ? '读到「本机工作台」' : '未读到「本机工作台」');

  /* 冷启动持久化：引导已完成后再杀进程重开，不能再回到欢迎页（否则主界面底部导航全不见）。 */
  adbText(['shell', 'am', 'force-stop', PACKAGE], 30000);
  adbText(['shell', 'am', 'start', '-W', '-n', ACTIVITY], 60000);
  const restartHome = await waitText('本机工作台', 15000);
  const restartStuckWelcome = hasText(restartHome.frame, '欢迎使用 DataInsight')
  verdict('完成引导后冷启动直接进入主界面（不再回欢迎页）', restartHome.ok && !restartStuckWelcome,
    restartHome.ok && !restartStuckWelcome ? '重启后读到「本机工作台」'
      : restartStuckWelcome ? '重启又回到欢迎页（onboarding 完成标记冷启未生效）' : '重启后未到主界面');
  f = restartHome;

  if (f.ok) {
    const entered = tapText(f.frame, '导入第一份材料', { exact: true });
    f = await waitText('本机还没有数据集', 8000);
    verdict('概览主按钮进入分析空态', entered && f.ok, f.ok ? '读到空态「本机还没有数据集」' : '未进入分析空态');
    if (f.ok) {
      const tapped = tapText(f.frame, '概览', { exact: true, bottom: true });
      f = await waitText('本机工作台', 8000);
      verdict('从概览主按钮进入分析后底部「概览」可返回', tapped && f.ok,
        f.ok ? '返回读到「本机工作台」' : '点「概览」后仍停在分析页（一级导航栈错位）');
    }
    if (f.ok) {
      const toSettings = tapText(f.frame, '设置', { exact: true, bottom: true });
      f = await waitText('打开模型与接入', 8000);
      const firstScreen = f.ok && hasText(f.frame, '模型与接入') && !f.frame.xml.includes('PBKDF2');
      verdict('设置首屏可直接看到模型入口且不暴露密码学参数', toSettings && firstScreen,
        f.ok ? '首屏读到「模型与接入 / 打开模型与接入」' : '未在设置首屏找到模型入口');
      if (f.ok) {
        const back = tapText(f.frame, '概览', { exact: true, bottom: true });
        const home = await waitText('本机工作台', 8000);
        verdict('从设置返回概览', back && home.ok, home.ok ? '返回读到「本机工作台」' : '未返回概览');
      }
    }
  }

  /* B. 引导页样例 CTA：一次点击自动出报告，执行体如实，统计/格式一致 */
  log('\n[B] 引导页样例 CTA');
  verdict('二次清空应用数据', clearApp(), 'pm clear');
  launchApp();
  step = await passOnboarding({ toSample: true });
  verdict('引导页样例入口可点击', step.ok, step.step);
  if (step.ok) {
    f = await waitUntil(
      (frame) => (hasText(frame, '有报告') && hasText(frame, '本机分析（进程内）') && hasText(frame, '不使用 AI 模型（固定规则）'))
        || hasText(frame, '样例一键动线没走完') || hasText(frame, '操作失败'),
      30000,
    );
    const reportOk = f.ok && hasText(f.frame, '有报告') && !hasText(f.frame, '样例一键动线没走完')
      && (hasText(f.frame, '继续追问') || hasText(f.frame, '本机分析（进程内）'));
    verdict('引导页点样例后自动进入报告', reportOk,
      reportOk ? '读到「有报告」+ 报告/追问界面' : '未在 30s 内自动进入报告（仍停在列表或失败）');
    const truthful = hasText(f.frame, '本机分析（进程内）') && hasText(f.frame, '不使用 AI 模型（固定规则）')
      && !hasText(f.frame, 'AI 生成（进程内）');
    verdict('报告执行体标注如实（不把固定规则写成 AI 生成）', truthful,
      truthful ? '读到「本机分析（进程内）」与「不使用 AI 模型（固定规则）」' : '报告抬头/执行体标注不一致');

    /* 返回列表看概况与卡片（卡片在首屏折叠线下方，真实用户也会滑一下） */
    if (!tapDesc(f.frame, '返回分析列表')) tapPoint(70, 200);
    f = await waitText('本机数据概况', 10000);
    if (!f.ok) {
      await sleep(800);
      f = { ok: true, frame: await dump() };
    }
    let statsValue = valueAboveLabel(f.frame, '表格张数');
    for (let i = 0; i < 2 && statsValue === null; i++) {
      adbText(['shell', 'input', 'swipe', '540', '1900', '540', '1000', '350'], 30000);
      await sleep(600);
      const statsFrame = await dump();
      const found = valueAboveLabel(statsFrame, '表格张数');
      if (found !== null) {
        statsValue = found;
        f = { ok: true, frame: statsFrame };
      }
    }
    await sleep(500);
    for (let i = 0; i < 3; i++) {
      const cardTry = await dump();
      if (hasText(cardTry, '样例 · 门店月度销售') && hasText(cardTry, '表格 1 张 · CSV')) break;
      adbText(['shell', 'input', 'swipe', '600', '2000', '600', '800', '350'], 30000);
      await sleep(600);
    }
    f = await waitText('样例 · 门店月度销售', 10000);
    if (!f.ok) {
      await sleep(500);
      f = { ok: true, frame: await dump() };
    }
    const cardFrame = f.frame;
    const cardRight = hasText(cardFrame, '表格 1 张 · CSV') && !cardFrame.xml.includes('格式 txt');
    const sampleCount = cardFrame.nodes.filter((n) => n.text === '样例 · 门店月度销售').length;
    const sampleName = nodeByText(cardFrame, '样例 · 门店月度销售', { exact: true });
    verdict('样例卡片统计与格式一致（表格 1 张 · CSV，无旧文案）', cardRight,
      cardRight ? '读到「表格 1 张 · CSV」且无「格式 txt」' : '卡片或提示条格式不一致');
    verdict('样例概况表格张数与卡片一致', statsValue === '1',
      statsValue === '1' ? '「表格张数」读到 1' : `「表格张数」读到 ${statsValue ?? '未读到'}`);
    verdict('样例只导入一份', Boolean(sampleName) && sampleCount === 1,
      sampleName ? `样例条目在场（同名节点 ${sampleCount} 个）` : '样例条目未读到');
  }

  /* C. 空态一键样例仍可到报告 */
  log('\n[C] 空态一键样例');
  verdict('三次清空应用数据', clearApp(), 'pm clear');
  launchApp();
  step = await passOnboarding({ toSample: false });
  if (!step.ok) {
    verdict('空态路径：引导可完成', false, step.step);
  } else {
    f = await waitText('本机工作台', 8000);
    const toAnalysis = f.ok && tapText(f.frame, '分析', { exact: true, bottom: true });
    f = await waitText('导入样例并立即分析', 8000);
    const startSample = f.ok && tapText(f.frame, '导入样例并立即分析', { exact: true });
    f = await waitUntil((frame) => hasText(frame, '有报告') || hasText(frame, '样例一键动线没走完'), 30000);
    verdict('空态「导入样例并立即分析」一次点击到报告', toAnalysis && startSample && f.ok && hasText(f.frame, '有报告'),
      f.ok && hasText(f.frame, '有报告') ? '空态一键到报告' : '未在 30s 内到达报告');
  }

  /* 收尾：清干净本轮样例/报告与引导状态，避免污染后续常规回归。 */
  log('\n[cleanup] 清理本轮测试数据');
  clearApp();

  const passed = results.filter((r) => r.ok).length;
  log(`\n== 首启汇总：${passed} / ${results.length} 通过 ==`);
  for (const r of results.filter((x) => !x.ok)) log(`  [FAIL] ${r.name} —— ${r.note}`);
  const logFile = flushLog();
  if (logFile) console.log(`[log] ${path.relative(ROOT, logFile)}`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => {
  log(`[x] 首启回归异常：${e.message}`);
  flushLog();
  process.exit(1);
});
