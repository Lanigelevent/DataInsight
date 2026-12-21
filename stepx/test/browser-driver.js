/* =============================================================================
 * 无头浏览器验收的**共享驱动**（test/geometry-probe.js 与 test/browser-check.js 都用它）
 *
 * 为什么要有这个文件：这台机器上"让浏览器把排版/界面状态交回 Node"一共有四个坑，
 * 每个都实测过（D6 §2.6），而它们的正确写法只应该存在一份：
 *   ① Git Bash 直调 msedge.exe 静默不出图（退出码还不可信）⇒ 一律由 Node execFileSync 驱动；
 *   ② `--dump-dom` 在本机返回 0 字节 ⇒ 机器可读的结论不能靠 dump-dom，必须走页面内回传；
 *   ③ 复用旧 `--user-data-dir` 会读到缓存的 CSS ⇒ 每档一个全新 profile；
 *   ④ 主进程退出 ≠ 现场干净：残留子进程会把刚删的 profile 重新写回来（D5-T-025）
 *      ⇒ 回收要"删到确实不存在"，兜不住就如实报出路径。
 * 回传通道也只有一个口径：探针页 base64 后 POST /exec → insight_import_table，
 * Node 侧从**本次自起的隔离目录**里读回（数据集名固定前缀 `probe:`）。
 *
 * 三条纪律在这里落地：只起自己的服务（C-021）、只写临时目录（C-020）、
 * 没有可用浏览器就抛错判红而不是跳过（取不到 ≠ 正常，C-023）。
 * =============================================================================
 */
require('./tmp-store'); // 必须最先：探针导入的明文只落临时目录，不留进仓库
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureServer } = require('./harness-server');

const CONSOLE_DIR = path.join(__dirname, '..', 'console');
const PROBE_NAME_PREFIX = 'probe:';

const BROWSER_CANDIDATES = [
  process.env.DATAINSIGHT_BROWSER,
  process.env.GEOMETRY_BROWSER, // 旧变量名继续认，别让已写好的脚本失效
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 找一个真能用的浏览器；找不到就抛错。这里**没有**降级路径：
 *  静默跳过会让"没验"看起来像"验过了"，而排版与界面状态只有真实渲染说了算。 */
function findBrowser() {
  for (const p of BROWSER_CANDIDATES) if (fs.existsSync(p)) return p;
  throw new Error(`找不到可用的浏览器（试过：\n  ${BROWSER_CANDIDATES.join('\n  ')}\n`
    + '浏览器验收不做静默跳过——拿不到真实渲染就等于没验。'
    + '请设 DATAINSIGHT_BROWSER=<可执行文件路径> 再跑。）');
}

/** 每档一个全新 profile 目录（坑③），并登记下来供收尾回收。 */
function profileDir(tag, prefix = 'datainsight-browser-prof') {
  const safe = String(tag).replace(/[^0-9A-Za-z_-]/g, '_');
  return path.join(os.tmpdir(), `${prefix}-${safe}`);
}

/** 起一次服务（本次验收自己的进程），返回 { base, child, pid, port, dataDir }。
 * opts 原样交给 ensureServer（批 V 用它给单个场景注入环境变量，见 browser-check 的 c.env）：
 * 合并顺序由 harness-server 保证——`STEPX_PORT` 永远最后作权威，调用方**覆盖不了端口**，
 * 所以"注入环境"不等于"注入一个可能打到体外服务的目标"（C-021 的根据没被削弱）。 */
async function startServer(opts) {
  return ensureServer(opts || {});
}

/** 把探针页临时复制进 stepx/console/ —— 同源才读得到控制台布局，也不把测试文件留在产品目录里。 */
function installProbe(fixtureFile, servedName) {
  const target = path.join(CONSOLE_DIR, servedName);
  fs.copyFileSync(fixtureFile, target);
  return target;
}

function uninstallProbe(servedName) {
  try {
    fs.rmSync(path.join(CONSOLE_DIR, servedName), { force: true });
  } catch { /* 已不在 */ }
}

/** 开一次页面跑一次探针。坑①：只能由 Node 这一侧驱动；非零退出很常见（无头收尾），
 *  所以这里不判成败——"有没有量到"由 readPayloads 的读回结果决定（取不到会由调用方判红）。
 *  动手前先删一遍 profile（坑③的正脸：每次都是全新目录），收尾回收交给 removeProfiles。 */
function openHeadless({ browser, url, viewport, profile, shotDir, budget = 30000 }) {
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {
    /* 删不掉（上一轮子进程还在写）不在这儿报错：下面的循环删除才是收尾的判据 */
  }
  const args = ['--headless=old', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--force-device-scale-factor=1', `--user-data-dir=${profile}`,
    `--window-size=${viewport.w + 40},${viewport.h + 60}`, `--virtual-time-budget=${budget}`];
  if (shotDir) args.push(`--screenshot=${path.join(shotDir, `${viewport.tag}.png`)}`);
  args.push(url);
  try {
    cp.execFileSync(browser, args, { stdio: 'ignore', timeout: 120000 });
  } catch {
    /* 见上：退出码不可信，读回为准 */
  }
}

/** 读回探针经 /exec 落进隔离目录的结果（一次导入 = 一份数据集文件）。 */
function readPayloads(dataDir, tag) {
  if (!fs.existsSync(dataDir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dataDir)) {
    if (!name.endsWith('.json')) continue;
    let ds;
    try {
      ds = JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8').replace(/^﻿/, ''));
    } catch {
      continue; // 与本工具无关的坏文件：跳过，不猜
    }
    if (!ds || !String(ds.name || '').startsWith(PROBE_NAME_PREFIX)) continue;
    const cell = ds.rows && ds.rows[0] && Object.values(ds.rows[0])[0];
    if (typeof cell !== 'string') continue;
    let payload;
    try {
      payload = JSON.parse(Buffer.from(cell, 'base64').toString('utf8'));
    } catch {
      continue;
    }
    if (payload.tag === tag) out.push(payload);
  }
  return out;
}

/** 轮询等某一档的回传落地（浏览器写盘比 execFileSync 返回慢半拍是常态）。 */
async function waitForPayload(dataDir, tag, { attempts = 20, every = 250 } = {}) {
  for (let t = 0; t < attempts; t += 1) {
    const list = readPayloads(dataDir, tag);
    if (list.length) return list[list.length - 1];
    await sleep(every);
  }
  return null;
}

/** 现场回收（坑④）。删到"确实不存在"为止，最多 rounds 轮；兜不住的返回路径清单，
 *  由调用方**打印出来**而不是静默当作干净——"删过"推不出"删净"。 */
async function removeProfiles(dirs, { rounds = 8, every = 300 } = {}) {
  const leftovers = [];
  for (const dir of dirs) {
    let gone = false;
    for (let t = 0; t < rounds && !gone; t += 1) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* 正被占用：下一轮再试 */
      }
      gone = !fs.existsSync(dir);
      if (!gone) await sleep(every);
    }
    if (!gone) leftovers.push(dir);
  }
  return leftovers;
}

module.exports = {
  CONSOLE_DIR, PROBE_NAME_PREFIX, sleep,
  findBrowser, profileDir, startServer, installProbe, uninstallProbe,
  openHeadless, readPayloads, waitForPayload, removeProfiles,
};
