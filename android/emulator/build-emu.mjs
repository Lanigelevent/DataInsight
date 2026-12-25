#!/usr/bin/env node
/* =============================================================================
 * android/emulator/build-emu.mjs —— 模拟器回归专用 APK（D3-D-037）
 *
 * **批 CU（2026-11-15）之后这支脚本瘦了一大圈**：它原来的全部理由是"生产包的 payload 是
 * arm64 Termux Node，x86_64 模拟器的转译层不认 LD_LIBRARY_PATH（实测 libz.so.1 not found），
 * 所以要换一份 x86_64 闭包临时打进 assets、构建完再恢复 arm64"。设备内 Node 引擎与
 * node.zip 一起退役后，assets 里只剩插件声明与构建证据，**与 ABI 无关**；一枚 APK 本来就
 * 同时带 arm64-v8a 与 x86_64 两份原生库（app/build.gradle 的 abiFilters）。
 * 于是换 ABI、恢复 arm64、单独留档 emu 标记这三件事全部消失。
 *
 * 它仍然存在的理由：模拟器台架要一份**自己那条链出的、带自己 sidecar 的**产物落在
 * artifacts/ 下，与仓库根那枚交付包分开记账（run-check 装的是这一枚）。
 *
 * 产物：
 *   android/artifacts/DataInsight-<versionName>-emu.apk
 *   android/artifacts/DataInsight-<versionName>-emu.apk.build-info.json（sidecar：证据 + APK 的 SHA-256）
 *
 * 纪律：
 *   - EX-12 第 3/8 步：全程占 assets 串行锁（与生产出包互斥——两个入口共用一处 assets）；
 *     构建前后各取一次输入指纹并对账，期间源码动过就判本轮无效。
 *   - 上游 pin（受跟踪配置 upstream-pin.json）：缺 pin / sha 不符 / 脏树 ⇒ 拒跑，与 build-apk.ps1 同一道闸。
 *
 * 用法：node android/emulator/build-emu.mjs
 * =============================================================================
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
/* 串行锁与输入指纹的口径只住在 build-fingerprint.mjs 一处（M3-C-036）：
 * 这边 import 着用，不在脚本里另写一遍"怎么算当前输入"。 */
import { fingerprint, lockAcquire, lockRelease, writeReadOnlyJson, GROUP_ORDER } from '../build-fingerprint.mjs';

const EMU_DIR = path.dirname(fileURLToPath(import.meta.url));
const ANDROID_DIR = path.resolve(EMU_DIR, '..');
const ROOT = path.resolve(ANDROID_DIR, '..');
const TOOLCHAIN = process.env.ANDROID_TOOLCHAIN ?? path.join(os.homedir(), 'toolchain');
const GRADLE = process.env.GRADLE_BAT ?? path.join(TOOLCHAIN, 'gradle-9.8.1/bin/gradle.bat');
const ARTIFACTS = path.join(ANDROID_DIR, 'artifacts');
const FINGERPRINT = path.join(ANDROID_DIR, 'build-fingerprint.mjs');
const SNAP = (name) => path.join(ANDROID_DIR, 'build', `snap-emu-${name}.json`);
const node = process.execPath;

/* ------------------------------------------------------------------ 串行锁 */

let locked = false;

/** 占住共用 assets 的串行锁，并告知子进程（make-payload）"父脚本已占，别再占"。 */
function acquireLock() {
  const r = lockAcquire({ owner: 'build-emu', ownerPid: process.pid });
  if (!r.ok) {
    throw new Error(`assets 串行锁被占：pid=${r.held.pid} ${r.held.name} 自 ${r.held.acquiredAt}` +
      `（${r.coolingMs > 0 ? `最小窗口还剩 ${Math.ceil(r.coolingMs / 1000)}s` : '持有者活着'}）——` +
      '两个出包入口共用 app/src/main/assets，不许并行出包（EX-12 第 3 步）')
  }
  locked = true;
  if (r.reclaimed) {
    console.log(`[!] 陈旧锁回收：原持有者 pid=${r.reclaimed.pid}（${r.reclaimed.name} @ ${r.reclaimed.acquiredAt}）`);
  }
  process.env.DI_ASSETS_LOCK_OWNER = 'build-emu';
  console.log(`[lock] assets 串行锁已占用：build-emu（pid=${process.pid}）`);
}

function releaseLock() {
  if (!locked) return;
  const r = lockRelease({ owner: 'build-emu' });
  locked = false;
  if (!r.ok) console.warn(`[!] assets 锁没释放（不是本轮占的：pid=${r.held?.pid} ${r.held?.name}）`);
  else console.log('[lock] assets 串行锁已释放');
}

/* -------------------------------------------------------------- 输入指纹对账 */

/**
 * 取一次指纹并落盘。输入不完整（整组缺席或缺件）直接抛错：
 * 没东西可比的树**推不出**"这一轮构建对得上当前源码"。
 */
function snapshot(name) {
  const { fp } = fingerprint({});
  if (fp.incomplete) {
    const why = [...(fp.absent ?? []).map((g) => `整组缺席：${g}`), ...(fp.missing ?? []).map((m) => `缺件：${m}`)].join('；');
    throw new Error(`输入不完整（${why}）——本轮构建无法自证，先把缺的源码补上`)
  }
  writeReadOnlyJson(SNAP(name), fp);
  console.log(`  指纹(${name})：${fp.aggregate.slice(0, 16)}…`);
  return fp;
}

/** 前后对账：变了就报出变了哪几组，然后判定本轮无效。 */
function compareSnapshots(before, after, label) {
  if (before.aggregate === after.aggregate) {
    console.log(`  [ok] ${label}：前后输入指纹相同（${before.aggregate.slice(0, 16)}…）`);
    return;
  }
  const changed = GROUP_ORDER.filter((g) => before.groups[g] !== after.groups[g]);
  throw new Error(`${label}：构建期间输入变了（${changed.join('、') || '聚合变了但组没变：检查指纹器口径'}）——` +
    '这个 APK 不能算当前源码的产物，重跑整轮，别只补打包')
}

function run(cmd, args, options = {}) {
  console.log(`\n$ ${path.basename(cmd)} ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', ...options });
}

function versionName() {
  const gradle = fs.readFileSync(path.join(ANDROID_DIR, 'app', 'build.gradle'), 'utf8');
  const m = gradle.match(/versionName\s+"([^"]+)"/);
  if (!m) throw new Error('读不到 app/build.gradle 的 versionName');
  return m[1];
}

try {
  console.log('== DataInsight 模拟器回归专用 APK ==');
  acquireLock();

  console.log('\n[1/5] 取构建前输入指纹 + 随包资产就位（插件声明 + 构建证据）...');
  const fpBefore = snapshot('before');
  run(node, [path.join(ANDROID_DIR, 'make-payload.mjs')]);

  console.log('\n[2/5] Gradle clean + assembleDebug...');
  // 必须 clean：Gradle 增量替换 assets 时会在 APK 尾部留下旧包孤儿数据（D5-T-054）。
  /* 上游 pin（2026-11-15，受跟踪配置 upstream-pin.json）：缺 pin / sha 不符 / 脏树 ⇒ 拒跑。
   * 与 build-apk.ps1 同一道闸：不带 pin 会编进对方活工作树，而指纹按 DI_STR_AGENT_DIR 记，
   * 两侧口径分裂会产出"指纹说 pin、包里是活树"的包。 */
  const pinnedUpstream = process.env.DI_STR_AGENT_DIR;
  if (!pinnedUpstream) throw new Error('未设置 DI_STR_AGENT_DIR（上游钉位）：拒绝出模拟器包——不带 pin 会编进对方活工作树且与指纹口径分裂');
  const pinSpec = JSON.parse(fs.readFileSync(path.join(ANDROID_DIR, 'upstream-pin.json'), 'utf8'));
  const pinHead = execFileSync('git', ['-C', pinnedUpstream, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (pinHead !== pinSpec.sha) throw new Error(`上游 pin 身份不符：${pinnedUpstream} HEAD=${pinHead}，配置要求 ${pinSpec.sha}——拒跑`);
  const pinDirty = execFileSync('git', ['-C', pinnedUpstream, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
  if (pinDirty) throw new Error(`上游 pin 工作树是脏的（${pinnedUpstream}）：拒跑——设备证据必须钉在提交过的那份上游上`);
  console.log(`  [pin] 上游钉到 ${pinnedUpstream}（HEAD=${pinHead}，与 upstream-pin.json 一致、干净）`);
  run(GRADLE, ['-p', ANDROID_DIR, '-PstrAgentDir=' + pinnedUpstream, '-I', path.join(ANDROID_DIR, 'gradle', 'str-agent-out.init.gradle'),
    'clean', 'assembleDebug', '--no-daemon', '-q'], {
    shell: true,
    env: {
      ...process.env,
      JAVA_HOME: process.env.JAVA_HOME ?? path.join(TOOLCHAIN, 'jdk-17'),
      ANDROID_HOME: process.env.ANDROID_HOME ?? path.join(TOOLCHAIN, 'android-sdk'),
    },
  });

  console.log('\n[3/5] 取构建后输入指纹并对账（不一致 ⇒ 本轮构建无效）...');
  compareSnapshots(fpBefore, snapshot('after'), '构建前后');

  console.log('\n[4/5] 落产物到 android/artifacts/...');
  const version = versionName();
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  const src = path.join(ANDROID_DIR, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  const dest = path.join(ARTIFACTS, `DataInsight-${version}-emu.apk`);
  fs.copyFileSync(src, dest);
  console.log(`  ${path.relative(ROOT, dest)}  ${(fs.statSync(dest).size / 1048576).toFixed(1)} MB`);

  console.log('\n[5/5] 干净包审计 + sidecar 证据...');
  run(node, [path.join(ANDROID_DIR, 'audit-apk.mjs'), '--emulator', dest]);
  /* 审计没通过时上面那行已经抛错，走不到这里——不合格的包不留证据。 */
  run(node, [FINGERPRINT, '--write-build-info', '--sidecar', dest]);

  console.log('\n== 完成 ==');
  console.log(`  APK：${dest}`);
  console.log('  下一步：node android/emulator/run-check.mjs');
} catch (e) {
  console.error(`\n[x] 模拟器出包失败：${e.message}`);
  /* process.exit 会跳过 finally：失败路径必须自己把锁放掉，否则崩一次就把 assets
   * 锁在原地，下一轮出包白等一个最小持有窗口（还要靠"回收"话术解释）。 */
  releaseLock();
  process.exit(1);
} finally {
  releaseLock();
}