#!/usr/bin/env node
/* =============================================================================
 * android/emulator/launch-emulator.mjs —— 手机复刻模拟器的启动器（D3-D-037）
 *
 * 目标不是"随便开个模拟器"，而是把 StepX PZ261A 上**会影响回归判据**的
 * 那一层参数复刻出来：
 *   系统 API 36（Android 16）· 1200x2670 @ 520dpi · 深色 · 中文时区
 *   · 屏幕常亮 · 动画 1.0 · 无锁屏 · 4GB RAM / 16GB 数据盘
 *
 * 不能复刻的（如实写在这里，不装作一样）：
 *   - SoC / ABI：真机 arm64-v8a，模拟器 x86_64（引擎随后者单独出包，D3-D-037）；
 *   - 刷新率：真机默认 120Hz，模拟器 60Hz；
 *   - GPU / 相机 / 传感器 / 基带 / 厂商 ROM 行为；
 *   - Doze 的厂商差异、真实触摸延迟与手指误触。
 *
 * 用法：
 *   node android/emulator/launch-emulator.mjs [--avd PZ261A-API36] [--window] [--port 5554]
 * 产物：模拟器后台启动，日志在 android/emulator/runs/emulator-<port>.log
 * =============================================================================
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDevices } from '../device-guard.mjs';

const EMU_DIR = path.dirname(fileURLToPath(import.meta.url));
const ANDROID_DIR = path.resolve(EMU_DIR, '..');
const TOOLCHAIN = process.env.ANDROID_TOOLCHAIN ?? path.join(os.homedir(), 'toolchain');
const SDK = process.env.ANDROID_HOME ?? path.join(TOOLCHAIN, 'android-sdk');
const ADB = path.join(SDK, 'platform-tools/adb.exe');
const EMULATOR = path.join(SDK, 'emulator/emulator.exe');
const AVDMANAGER = path.join(SDK, 'cmdline-tools/latest/bin/avdmanager.bat');
const DEFAULT_AVD = 'PZ261A-API36';
const PROFILE = {
  width: 1200, height: 2670, density: 520,
  ram: '4096M', heap: '512M', dataBytes: '17179869184',
};

function argValue(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const avd = argValue('--avd', DEFAULT_AVD);
const port = Number(argValue('--port', '5554'));
const showWindow = process.argv.includes('--window');
const serial = `emulator-${port}`;

function adb(args, timeout = 30000) {
  try {
    return execFileSync(ADB, ['-s', serial, ...args], {
      encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024,
    }).trim();
  } catch (e) {
    return String(e.stdout ?? '') + String(e.stderr ?? '');
  }
}

function listAvds() {
  return execFileSync(EMULATOR, ['-list-avds'], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
}

function avdConfigPath() {
  return path.join(process.env.USERPROFILE ?? process.env.HOME, '.android', 'avd', `${avd}.avd`, 'config.ini');
}

function patchConfig() {
  const file = avdConfigPath();
  if (!fs.existsSync(file)) throw new Error(`AVD 配置不在场：${file}`);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const index = new Map();
  lines.forEach((line, i) => {
    const m = line.match(/^([^=]+)=/);
    if (m) index.set(m[1].trim(), i);
  });
  const want = {
    'avd.name': avd,
    'avd.id': avd,
    'hw.lcd.width': String(PROFILE.width),
    'hw.lcd.height': String(PROFILE.height),
    'hw.lcd.density': String(PROFILE.density),
    'hw.lcd.vsync': '60',
    'hw.ramSize': PROFILE.ram,
    'vm.heapSize': PROFILE.heap,
    'disk.dataPartition.size': PROFILE.dataBytes,
    'hw.gpu.enabled': 'yes',
    'hw.gpu.mode': 'swiftshader_indirect',
    'showDeviceFrame': 'no',
    'hw.audioInput': 'no',
    'hw.audioOutput': 'no',
    'hw.camera.back': 'none',
    'hw.camera.front': 'none',
    'hw.keyboard': 'yes',
  };
  for (const [k, v] of Object.entries(want)) {
    if (index.has(k)) lines[index.get(k)] = `${k} = ${v}`;
    else lines.push(`${k} = ${v}`);
  }
  fs.writeFileSync(file, lines.filter((l) => l !== '').join('\n') + '\n', 'utf8');
}

function ensureAvd() {
  if (!listAvds().includes(avd)) {
    console.log(`[avd] ${avd} 不存在，按 API 36 google_apis x86_64 创建...`);
    execFileSync(AVDMANAGER, [
      'create', 'avd', '-n', avd,
      '-k', 'system-images;android-36;google_apis;x86_64',
      '-d', 'pixel_6', '--force',
    ], {
      input: 'no\n', stdio: ['pipe', 'inherit', 'inherit'], shell: true,
      env: {
        ...process.env,
        JAVA_HOME: process.env.JAVA_HOME ?? path.join(TOOLCHAIN, 'jdk-17'),
        ANDROID_HOME: SDK,
      },
    });
  }
  patchConfig();
  console.log(`[avd] ${avd} · ${PROFILE.width}x${PROFILE.height} @${PROFILE.density}dpi · RAM ${PROFILE.ram}`);
}

/** 设备自证的 AVD 名（`adb emu avd name` 首行）。空串＝问不出来。 */
function avdNameOf(target) {
  try {
    const out = execFileSync(ADB, ['-s', target, 'emu', 'avd', 'name'], { encoding: 'utf8', timeout: 30000 });
    return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^OK\b/i.test(l))[0] ?? '';
  } catch {
    return '';
  }
}

function onlineEmulators() {
  try {
    return parseDevices(execFileSync(ADB, ['devices', '-l'], { encoding: 'utf8', timeout: 30000 })).online
      .filter((d) => /^emulator-\d+$/.test(d.serial));
  } catch {
    return [];
  }
}

/**
 * 第一处写盘之前的身份闸（D12 EX-01 / D11 F01）。
 *
 * 为什么必须写在 ensureAvd() 前面：`ensureAvd() → patchConfig()` 直接改
 * `~/.android/avd/<avd>.avd/config.ini`，而 adb 串号在这里是**按端口算出来的**
 * （`emulator-<port>`）。旧写法随后又用 `onlineEmulator()` 取"第一台在线模拟器"当
 * 目标——两台模拟器同时在跑时，就会出现"改了 A 的分辨率配置、把 B 的显示/输入法/深色模式
 * 全设了一遍"（D11 F01 的第 3 条静态路径）。写坏了才发现就晚了：这里 refuse 时**一个字节都不写**。
 */
function preflightIdentity() {
  const problems = [];
  const online = onlineEmulators();
  const mine = online.find((d) => d.serial === serial);
  if (mine) {
    const running = avdNameOf(serial);
    if (!running) problems.push(`${serial} 已在线但不肯自证 AVD 名：无法确认它就是「${avd}」`);
    else if (running !== avd) problems.push(`${serial} 上跑的是「${running}」，而本次要改配置的 AVD 是「${avd}」：串号与 AVD 对不上`);
  }
  const others = online.filter((d) => d.serial !== serial);
  return {
    problems,
    others,
    reuse: Boolean(mine),
    note: online.length
      ? `在线模拟器 ${online.length} 台：${online.map((d) => `${d.serial}(${avdNameOf(d.serial) || '?'})`).join('、')}`
      : '当前没有在线模拟器：本次按 --port 新开一台，并且只认这一台',
  };
}

async function waitBoot(timeoutMs = 240000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (adb(['shell', 'getprop', 'sys.boot_completed']) === '1') return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

async function main() {
  const identity = preflightIdentity();
  console.log(`[gate] ${identity.note}`);
  if (identity.problems.length) {
    console.error('[x] 身份闸没过，停在这里（未写 config.ini、未对任何设备下设置）：');
    for (const p of identity.problems) console.error(`  · ${p}`);
    console.error(`  → 改 --port / --avd 让它们指向同一台，或先 adb -s <那台> emu kill 再跑。`);
    process.exit(2);
  }
  if (identity.others.length) {
    console.log(`[gate] 另有 ${identity.others.length} 台模拟器在线（${identity.others.map((d) => d.serial).join('、')}）：` +
      `本次只驱动 ${serial}，不会"取第一台在线的"顶替它`);
  }

  ensureAvd();

  let target = identity.reuse ? serial : '';
  if (target) {
    console.log(`[boot] ${serial} 已在线且自证是 ${avd}（复用；要强制新开请先 adb -s ${serial} emu kill）`);
  } else {
    const runs = path.join(EMU_DIR, 'runs');
    fs.mkdirSync(runs, { recursive: true });
    const logPath = path.join(runs, `emulator-${port}.log`);
    const logFd = fs.openSync(logPath, 'a');
    const args = [
      '-avd', avd,
      '-port', String(port),
      '-no-boot-anim', '-no-snapshot', '-no-audio',
      '-gpu', 'swiftshader_indirect',
      '-memory', '4096', '-cores', '4',
    ];
    if (!showWindow) args.push('-no-window');
    console.log(`[boot] 启动 ${avd}（${showWindow ? '窗口' : '无窗口'}）... 日志 ${path.relative(ANDROID_DIR, logPath)}`);
    const child = spawn(EMULATOR, args, {
      detached: true,
      stdio: ['ignore', logFd, logFd],
      windowsHide: true,
    });
    child.unref();
    fs.closeSync(logFd);
    target = serial;

    // adb 的模拟器端口是固定映射；先等**这一台**上线（不是"任何一台"），再等系统启动完成
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
      if (onlineEmulators().some((d) => d.serial === serial)) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (!onlineEmulators().some((d) => d.serial === serial)) {
      throw new Error(`${serial} 240s 没上线（--port ${port} 可能被占用，看 runs/emulator-${port}.log）`);
    }
  }

  if (!(await waitBoot())) {
    throw new Error(`模拟器 ${target} 启动超时（240s）——看 android/emulator/runs/emulator-${port}.log`);
  }

  /* 开机之后再核一次身份：端口映射可能被别的实例抢走，而 `adb devices` 只认串号不认 AVD。
   * 下面那一串 wm/settings/cmd 是**真的在改这台机器**，所以这里不过就一条都不下发。 */
  const bootedAvd = avdNameOf(serial);
  if (bootedAvd !== avd) {
    console.error(`[x] 开机后 ${serial} 自证 AVD 是「${bootedAvd || '问不出来'}」，不是本次的「${avd}」：设备写动作一条都没下发`);
    process.exit(2);
  }
  console.log(`[gate] ${serial} 自证 AVD=${bootedAvd}：开始对齐显示与交互口径`);

  console.log(`[profile] 对齐手机显示与交互口径...`);
  adb(['shell', 'wm', 'size', `${PROFILE.width}x${PROFILE.height}`]);
  adb(['shell', 'wm', 'density', String(PROFILE.density)]);
  adb(['shell', 'settings', 'put', 'system', 'screen_off_timeout', '600000']);
  adb(['shell', 'settings', 'put', 'system', 'font_scale', '1.0']);
  adb(['shell', 'settings', 'put', 'global', 'window_animation_scale', '1.0']);
  adb(['shell', 'settings', 'put', 'global', 'transition_animation_scale', '1.0']);
  adb(['shell', 'settings', 'put', 'global', 'animator_duration_scale', '1.0']);
  adb(['shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0']);
  adb(['shell', 'settings', 'put', 'global', 'time_zone', 'Asia/Shanghai']);
  adb(['shell', 'settings', 'put', 'system', 'system_locales', 'zh-CN']);
  adb(['shell', 'cmd', 'uimode', 'night', 'yes']);
  adb(['shell', 'svc', 'power', 'stayon', 'true']);
  adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
  adb(['shell', 'wm', 'dismiss-keyguard']);
  adb(['shell', 'locksettings', 'set-disabled', 'true']); // 无锁屏；失败无妨（本就没设密码）

  const size = adb(['shell', 'wm', 'size']).replace(/\s+/g, ' ');
  const density = adb(['shell', 'wm', 'density']).replace(/\s+/g, ' ');
  const sdk = adb(['shell', 'getprop', 'ro.build.version.sdk']);
  const qemu = adb(['shell', 'getprop', 'ro.kernel.qemu']);
  const night = adb(['shell', 'cmd', 'uimode', 'night']);

  console.log('\n== 模拟器就绪 ==');
  console.log(`  serial：${target}`);
  console.log(`  API：${sdk}（qemu=${qemu}）`);
  console.log(`  显示：${size} · ${density}`);
  console.log(`  深色：${night}`);
  console.log(`  下一步：node android/emulator/run-check.mjs --serial ${target}`);
}

main().catch((e) => {
  console.error(`[x] ${e.message}`);
  process.exit(1);
});
