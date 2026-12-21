#!/usr/bin/env node
/* =============================================================================
 * android/emulator/run-check.mjs —— 模拟器一条命令跑完整回归（D3-D-037）
 *
 * 串起四件事：
 *   1) 启动/复用 PZ261A-API36（1200x2670 @520，API 36，深色）；
 *   2) 安装模拟器回归包（android/artifacts/DataInsight-<ver>-emu.apk）；
 *   3) 把手机上的 4 份数据集样本推入应用私有目录（复刻应用状态）；
 *   4) 以 --emulator 模式跑 device-check.mjs 全步，并把输出同时留档。
 *
 * 批 CU（2026-11-15）：payload 标记退役 ⇒ 不再读 expected-payload-version.txt、
 * 也不再转交 --expect-marker。包不再有 ABI 之分（一枚 APK 带两份原生库）。
 *
 * 隔离纪律（D12 EX-01，2026-10-28 改造）：
 *   · 目标由 `--port`/`--serial` 派生后**逐条核实**（在线 / AVD 自证名 / 登记簿 / qemu=1），
 *     不再有"取第一台在线模拟器"那一步——两台同跑时旧写法会把回归挂到另一台上；
 *   · 推样本前先读 files/data，读不出就不推（分不清哪些是本轮新建的）；
 *   · 只有 AVD 登记在 emulator/dedicated-avds.json 里才推样本、才转交 --allow-wipe；
 *     没登记 ⇒ 直接拒绝，不在别人的工作机上做破坏性动作；
 *   · 跑完只删"推前不在场"的那几个文件，同名覆盖的留着（原内容已经没了，删掉只会更糟）。
 *
 * 产物：android/emulator/runs/device-check-<时间戳>.log
 * 用法：node android/emulator/run-check.mjs [--serial emulator-5554] [--port 5554]
 *       [--avd PZ261A-API36] [--build]
 *   --build  先跑 build-emu.mjs 重新出包（会 clean，约 1-2 分钟）
 * =============================================================================
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveTarget } from '../device-guard.mjs';

const EMU_DIR = path.dirname(fileURLToPath(import.meta.url));
const ANDROID_DIR = path.resolve(EMU_DIR, '..');
const ROOT = path.resolve(ANDROID_DIR, '..');
const TOOLCHAIN = process.env.ANDROID_TOOLCHAIN ?? path.join(os.homedir(), 'toolchain');
const SDK = process.env.ANDROID_HOME ?? path.join(TOOLCHAIN, 'android-sdk');
const ADB = path.join(SDK, 'platform-tools/adb.exe');
const PACKAGE = 'zcx.datainsight';
const DEFAULT_AVD = 'PZ261A-API36';
const REGISTRY = path.join(EMU_DIR, 'dedicated-avds.json');
const node = process.execPath;
function versionName() {
  const gradle = fs.readFileSync(path.join(ANDROID_DIR, 'app', 'build.gradle'), 'utf8');
  const m = gradle.match(/versionName\s+"([^"]+)"/);
  if (!m) throw new Error('读不到 app/build.gradle 的 versionName');
  return m[1];
}
const APK = path.join(ANDROID_DIR, `artifacts/DataInsight-${versionName()}-emu.apk`);
const FIXTURES = path.join(EMU_DIR, 'fixtures/phone-data');
const RUNS = path.join(EMU_DIR, 'runs');

function argValue(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function adb(serial, args, timeout = 120000, input) {
  return execFileSync(ADB, ['-s', serial, ...args], {
    encoding: 'utf8', timeout, input, maxBuffer: 32 * 1024 * 1024,
  }).trim();
}

/**
 * 专用测试机登记簿（AVD 名清单）。读不出＝空表＝没有任何机器可以做破坏性动作；
 * 这不是"保守"，是唯一不撒谎的默认值——登记簿坏了就当没人登记过。
 */
function readRegistry() {
  try {
    const list = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
    return Array.isArray(list.avds) ? list.avds.filter((x) => typeof x === 'string' && x) : [];
  } catch {
    return [];
  }
}

/** 设备自证的 AVD 名：`--allow-wipe` 的许可绑在它上面，不绑在命令行参数上。 */
function avdNameOf(serial) {
  try {
    const out = execFileSync(ADB, ['-s', serial, 'emu', 'avd', 'name'], { encoding: 'utf8', timeout: 30000 });
    return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^OK\b/i.test(l))[0] ?? '';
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

/** 旧引擎目录 files/data 的文件名清单；目录尚未创建等于空基线，真正读不出才返回 null。 */
function listDataDir(serial) {
  try {
    const out = execFileSync(ADB, ['-s', serial, 'shell', 'run-as', PACKAGE, 'ls', 'files/data'], {
      encoding: 'utf8', timeout: 60000,
    });
    return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l.endsWith('.json'));
  } catch {
    /* 新装应用第一次写入前不会有 files/data。只有父目录可读且确实没有 data 这一项，
     * 才能把"目录不存在"解释成空基线；父目录也读不出时仍按未知处理。 */
    try {
      const parent = execFileSync(ADB, ['-s', serial, 'shell', 'run-as', PACKAGE, 'ls', 'files'], {
        encoding: 'utf8', timeout: 60000,
      });
      const hasData = parent.split(/\r?\n/).map((l) => l.trim()).includes('data');
      return hasData ? null : [];
    } catch {
      /* 全新安装后应用还没启动过时，连 files/ 都尚未创建。只要 run-as 能列出包数据根，
       * 且根里确实没有 files，就仍是可证明的空基线；run-as 本身失败才返回未知。 */
      try {
        const root = execFileSync(ADB, ['-s', serial, 'shell', 'run-as', PACKAGE, 'ls'], {
          encoding: 'utf8', timeout: 60000,
        });
        const hasFiles = root.split(/\r?\n/).map((l) => l.trim()).includes('files');
        return hasFiles ? null : [];
      } catch {
        return null;
      }
    }
  }
}

function pushPhoneDatasets(serial, { dedicated }) {
  const files = fs.readdirSync(FIXTURES).filter((f) => f.endsWith('.json'));
  if (!files.length) throw new Error(`没有数据集样本：${FIXTURES}`);
  /* 这一步会**覆盖同名数据集**（force-stop + run-as cat > files/data/<name>），
   * 所以它只允许发生在登记过的专用模拟器上：在别人的工作机上"复刻手机状态"
   * 就是把人家的真数据换成我的样本，还一条通知都没有（D12 EX-01）。 */
  if (!dedicated) {
    throw new Error(
      `拒绝复刻手机数据集：${serial} 的 AVD 没登记在 ${path.relative(ROOT, REGISTRY)} 里。` +
        '推样本会覆盖同名真实数据，只允许在专用测试机上做。',
    );
  }
  const before = listDataDir(serial);
  if (before === null) throw new Error('推样本前读不出 files/data 现有清单：分不清哪些是本轮新建的，宁可不推');
  adb(serial, ['shell', 'am', 'force-stop', PACKAGE]);
  adb(serial, ['shell', `run-as ${PACKAGE} sh -c 'mkdir -p files/data'`], 30000);
  for (const name of files) {
    const data = fs.readFileSync(path.join(FIXTURES, name));
    adb(serial, ['shell', `run-as ${PACKAGE} sh -c 'cat > files/data/${name}'`], 60000, data);
  }
  const after = listDataDir(serial) ?? [];
  const created = after.filter((n) => !before.includes(n));
  const overwritten = files.filter((n) => before.includes(n));
  console.log(`[data] 手机数据集已复刻：${files.length} 份（新建 ${created.length} · 覆盖同名 ${overwritten.length}${overwritten.length ? `：${overwritten.join('、')}` : ''}）`);
  console.log(`[data] 归属基线读不出时按"未知"处理：这里推前 ${before.length} 份 / 推后 ${after.length} 份`);
  return { before, created };
}

/** 收场：只删**本轮推出来、且推前不在场**的那几个文件；同名覆盖的那几份留着（原内容已经没了，删掉只会更糟）。 */
function removeCreatedFixtures(serial, created) {
  if (!created.length) return '没有本轮新建的样本文件需要清理';
  const failed = [];
  for (const name of created) {
    try {
      execFileSync(ADB, ['-s', serial, 'shell', 'run-as', PACKAGE, 'rm', '-f', `files/data/${name}`], { encoding: 'utf8', timeout: 60000 });
    } catch {
      failed.push(name);
    }
  }
  const left = listDataDir(serial) ?? [];
  const residual = created.filter((n) => left.includes(n));
  return failed.length || residual.length
    ? `清理不彻底：删除失败 ${failed.join('、') || '无'} · 仍在场 ${residual.join('、') || '无'}`
    : `删了 ${created.length} 份本轮新建的样本（${created.join('、')}）`;
}

function teeCommand(label, args) {
  fs.mkdirSync(RUNS, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logPath = path.join(RUNS, `${label}-${stamp}.log`);
  const log = fs.createWriteStream(logPath, { encoding: 'utf8' });
  console.log(`[log] ${path.relative(ROOT, logPath)}`);
  return new Promise((resolve) => {
    const child = spawn(node, args, { stdio: ['inherit', 'pipe', 'pipe'], env: process.env });
    child.stdout.on('data', (d) => { process.stdout.write(d); log.write(d); });
    child.stderr.on('data', (d) => { process.stderr.write(d); log.write(d); });
    child.on('close', (code) => {
      log.end();
      resolve({ code: code ?? 1, logPath });
    });
  });
}

async function main() {
  if (process.argv.includes('--build') || !fs.existsSync(APK)) {
    console.log('[1/4] 出模拟器回归包...');
    execFileSync(node, [path.join(EMU_DIR, 'build-emu.mjs')], { stdio: 'inherit' });
  }
  if (!fs.existsSync(APK)) throw new Error(`APK 不在场：${APK}`);

  console.log('[2/4] 启动/复用复刻模拟器...');
  /* 端口是唯一入口：不再"取第一台在线模拟器"（旧 firstEmulator() 会在两台同跑时
   * 把回归挂到另一台上，而 launcher 改的配置写在本次 --port 那台上——D11 F01）。
   * --serial 派生自本次启动端口，随后必须逐条核实（在线 / AVD 名 / 登记簿 / qemu）。 */
  /* 端口不写死 5554：本机常另有项目的模拟器占着 5554（2026-11-13 现读：emulator-5554 = 别人的
   * `wff_api34`），而登记过的专用 AVD 在别的端口 ⇒ 不带 `--port` 的那一轮在身份闸前停手，
   * 整轮白跑（闸的行为是对的：零写入、零装机，红的是我方默认值）。
   * 取法：在在线的 `emulator-*` 里找**设备自证 AVD 名命中登记簿**的那台的端口；
   * 一台都不在线（专用机没开）才回落 5554，由 launcher 去把那台启起来——今天的默认值就是这条路。 */
  const dedicatedPort = () => {
    const reg = readRegistry()
    if (!reg.length) return '5554'
    for (const line of devicesText().split(/\r?\n/)) {
      const s = /^\s*(emulator-\d+)\b/.exec(line)?.[1]
      if (!s) continue
      const avd = avdNameOf(s)
      if (avd && reg.includes(avd)) return s.split('-')[1]
    }
    return '5554'
  }
  const port = argValue('--serial', '').match(/(\d+)$/)?.[1] ?? (argValue('--port', '') || dedicatedPort())
  const avd = argValue('--avd', DEFAULT_AVD);
  execFileSync(node, [
    path.join(EMU_DIR, 'launch-emulator.mjs'),
    '--port', port,
    '--avd', avd,
  ], { stdio: 'inherit' });
  const serial = argValue('--serial', '') || `emulator-${port}`;
  const observedAvd = avdNameOf(serial);
  const target = resolveTarget({
    serialFlag: serial,
    devicesText: devicesText(),
    port,
    expectedAvd: avd,
    avdName: observedAvd,
    registeredDedicated: readRegistry(),
    qemu: (() => {
      try {
        return adb(serial, ['shell', 'getprop', 'ro.kernel.qemu'], 30000);
      } catch {
        return '';
      }
    })(),
  });
  if (!target.ok) {
    throw new Error(`目标身份没过闸（未装机、未推数据）：\n  · ${target.problems.join('\n  · ')}`);
  }
  console.log(`[gate] ${target.note}`);

  /* 输入链前置（2026-12-02 实测）：中文 locale 下 LatinIME 的默认子类型是中文拼音，
   * `input text` 会把 `_`→`＿`、字母折成中文（`a_b_c`→`啊＿不＿`）；把 IME 全关，Compose 又收不到注入。
   * 修法：**系统语言保持 zh-CN**（系统面板文案与判据锚点不变），只把 LatinIME 的启用/选中子类型
   * 钉到 English (US)（`mSubtypeLocale=en_US`、`mIsAsciiCapable=true`），并写 `di_ime_ascii=1`
   * 供 device-check 判断"这个 IME 可以直接用、不要关"。 */
  const IME_PKG = 'com.google.android.inputmethod.latin';
  const IME_ID = `${IME_PKG}/com.android.inputmethod.latin.LatinIME`;
  /* 中文系统语言下 LatinIME 默认只暴露中文拼音子类型；把**这个应用**的 locale 设成 en-US 并重启
   * IME 后，带标签的 English (US) 子类型才回到候选表（2026-12-02 实测：146→148 条）。 */
  adb(serial, ['shell', `cmd locale set-app-locales ${IME_PKG} --user 0 --locales en-US`], 30000);
  adb(serial, ['shell', `am force-stop ${IME_PKG}`], 30000);
  adb(serial, ['shell', `ime set ${IME_ID}`], 30000);
  /* 2026-12-02 实测：`cmd locale set-app-locales` 之后，显式 English (US) 子类型
   * （mSubtypeId=1594443099）要过几秒才注册；首次读取可能只看到 mSubtypeId=0 的隐式子类型。
   * 有界重试，避免把注册时序抖动误判成"输入链不可用"。 */
  let imeList = '';
  let enUs = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    imeList = adb(serial, ['shell', 'ime', 'list', '-a'], 60000);
    enUs = imeList.match(/mSubtypeId=([1-9]\d*) [^\n]*mSubtypeLocale=en_US [^\n]*mSubtypeHashCode=(\d+)/);
    if (enUs) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (!enUs) throw new Error(`LatinIME 没有可选的 en_US 子类型：输入链无法钉 ASCII（读不到 mSubtypeId/mSubtypeLocale=en_US/mSubtypeHashCode；已重试 10 次，最后读到 ${imeList.length} 字节）`);
  const enUsHash = enUs[2];
  const enabledNow = adb(serial, ['shell', 'settings', 'get', 'secure', 'enabled_input_methods'], 30000).trim();
  const rebuilt = enabledNow.split(':').filter(Boolean).map((entry) => {
    const id = entry.split(';')[0];
    return id === IME_ID ? `${id};${enUsHash}` : entry;
  }).join(':');
  adb(serial, ['shell', `settings put secure enabled_input_methods '${rebuilt}'`], 30000);
  adb(serial, ['shell', `settings put secure selected_input_method_subtype ${enUsHash}`], 30000);
  adb(serial, ['shell', `ime set ${IME_ID}`], 30000);
  adb(serial, ['shell', 'settings', 'put', 'global', 'di_ime_ascii', '1'], 30000);
  const selNow = adb(serial, ['shell', 'settings', 'get', 'secure', 'selected_input_method_subtype'], 30000).trim();
  const enNow = adb(serial, ['shell', 'settings', 'get', 'secure', 'enabled_input_methods'], 30000).trim();
  if (selNow !== enUsHash || !enNow.includes(`${IME_ID};${enUsHash}`)) {
    throw new Error(`ASCII 输入法没钉住：selected=${selNow} enabled=${enNow}（期望 ${IME_ID};${enUsHash}）`);
  }
  const sysLocales = adb(serial, ['shell', 'settings', 'get', 'system', 'system_locales'], 30000).trim();
  console.log(`[input] LatinIME 子类型已钉 English (US)（${enUsHash}），系统语言保持 ${sysLocales}；di_ime_ascii=1`);

  let created = [];
  let code = 1;
  try {
    console.log(`[3/4] 安装模拟器包并复刻手机数据（${serial}）...`);
    const install = adb(serial, ['install', '-r', '-d', APK], 300000);
    console.log(`  ${install.split(/\r?\n/).slice(-1)[0]}`);
    if (!/Success/i.test(install)) throw new Error('APK 安装失败');
    created = pushPhoneDatasets(serial, { dedicated: target.dedicated }).created;

    console.log('[4/4] device-check（--emulator）...');
    /* --allow-wipe 只在这台 AVD 登记过的前提下才转交：登记簿是空表 / AVD 名对不上时，
     * 下面的空态清场会被 device-check 拒掉并按未覆盖记账，而不是悄悄删掉别人的数据。 */
    const childArgs = [
      path.join(ANDROID_DIR, 'device-check.mjs'),
      '--emulator',
      '--serial', serial,
      '--apk', APK,
      '--shots', path.join(ANDROID_DIR, 'artifacts'),
      '--dedicated-avd', observedAvd,
    ];
    if (target.dedicated) childArgs.push('--allow-wipe');
    const result = await teeCommand('device-check', childArgs);
    code = result.code;
    console.log(`\n[结果] exit=${code} · 日志 ${path.relative(ROOT, result.logPath)}`);
  } finally {
    if (created.length) console.log(`[data] 收场：${removeCreatedFixtures(serial, created)}`);
  }
  process.exit(code);
}

main().catch((e) => {
  console.error(`[x] ${e.message}`);
  process.exit(1);
});
