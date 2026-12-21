#!/usr/bin/env node
/**
 * P3.2 夜间性能班：真机冷启采样 → 判据 → 留证（可复跑，可挂计划任务）。
 *
 * 协议（records/perf-gate-2026-12-10.md §1）：
 *   冷启 = `am force-stop` → `am start -W` 取 TotalTime；≥5 次；中位数判定；
 *   阈值 = 基线 + max(130ms, tolerance)；样本不足/非法/无基线一律不判绿。
 *
 * 用法：
 *   node android/perf-night.mjs                    # 默认 15 次，取唯一 USB 真机
 *   node android/perf-night.mjs --serial <SN> --samples 15
 *   node android/perf-night.mjs --baseline-ms 639   # 临时覆盖基线（留证记录来源）
 *   node android/perf-night.mjs --selftest          # 纯解析与判定自检（不碰设备）
 *
 * 退出码：0 判绿；1 判红（中位数超阈值）；2 不作数（无设备/无基线/读数无效）。
 * 留证：android/build/perf-night/<时间戳>/{samples.txt,summary.json} + latest.json。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { coldStartVerdict, BAND_MS } from './perf-gate.mjs'

const ANDROID_DIR = dirname(fileURLToPath(import.meta.url))
const ROOT = join(ANDROID_DIR, '..')
const TOOLCHAIN = process.env.ANDROID_TOOLCHAIN ?? join(process.env.USERPROFILE ?? process.env.HOME ?? '', 'toolchain')
const SDK = process.env.ANDROID_HOME ?? join(TOOLCHAIN, 'android-sdk')
const ADB = process.env.ADB ?? join(SDK, 'platform-tools', 'adb.exe')
const PKG = 'zcx.datainsight'
const ACTIVITY = `${PKG}/.MainActivity`
const BASELINES = join(ANDROID_DIR, 'perf-baselines.json')
const OUT_ROOT = join(ANDROID_DIR, 'build', 'perf-night')
const FORCE_STOP_SETTLE_MS = 1500
const DEFAULT_SAMPLES = 15

export function parseTotalTime(stdout) {
  const m = String(stdout).match(/TotalTime:\s*(\d+)/)
  return m ? Number(m[1]) : null
}

export function parseLaunchOk(stdout) {
  return /Status:\s*ok/.test(String(stdout))
}

function argValue(argv, name) {
  const i = argv.indexOf(name)
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null
}

function adbText(serial, args, timeout = 60000) {
  return execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 })
}

function listDevices() {
  const out = execFileSync(ADB, ['devices', '-l'], { encoding: 'utf8', timeout: 30000 })
  return out
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line && /\sdevice\b/.test(line))
    .map((line) => {
      const serial = line.split(/\s+/)[0]
      const model = (line.match(/model:(\S+)/) || [])[1] ?? ''
      return { serial, model, usb: !serial.includes(':') && !serial.startsWith('emulator-') }
    })
}

function pickSerial(argv) {
  const explicit = argValue(argv, '--serial') ?? process.env.ANDROID_SERIAL
  if (explicit) return { serial: explicit, how: 'explicit' }
  const devices = listDevices()
  const usb = devices.filter((d) => d.usb)
  if (usb.length === 1) return { serial: usb[0].serial, how: 'usb-auto' }
  return { error: usb.length === 0 ? `没有 USB 真机（现连：${devices.map((d) => d.serial).join(', ') || '无'}）` : `USB 真机不唯一：${usb.map((d) => d.serial).join(', ')}` }
}

function deviceProfile(serial) {
  const model = adbText(serial, ['shell', 'getprop', 'ro.product.model']).trim()
  const release = adbText(serial, ['shell', 'getprop', 'ro.build.version.release']).trim()
  const pkg = adbText(serial, ['shell', 'dumpsys', 'package', PKG])
  const versionName = (pkg.match(/versionName=(\S+)/) || [])[1] ?? ''
  const versionCode = (pkg.match(/versionCode=(\d+)/) || [])[1] ?? ''
  return { model, androidRelease: release, versionName, versionCode }
}

function baselineFor(model, override) {
  if (Number.isFinite(override) && override > 0) {
    return { baselineMs: override, source: 'cli --baseline-ms（临时覆盖，不作长期门槛）' }
  }
  if (!existsSync(BASELINES)) return null
  const table = JSON.parse(readFileSync(BASELINES, 'utf8'))
  const entry = table[model]
  if (!entry || !Number.isFinite(entry.baselineMs)) return null
  return { baselineMs: entry.baselineMs, source: entry.source ?? 'android/perf-baselines.json' }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function sampleColdStarts(serial, count) {
  const samples = []
  for (let i = 1; i <= count; i += 1) {
    adbText(serial, ['shell', 'am', 'force-stop', PKG], 30000)
    await sleep(FORCE_STOP_SETTLE_MS)
    const out = adbText(serial, ['shell', 'am', 'start', '-W', '-n', ACTIVITY], 120000)
    const ms = parseTotalTime(out)
    if (!parseLaunchOk(out) || ms === null) {
      return { error: `第 ${i} 次冷启读数无效：${out.trim().split(/\r?\n/).slice(-3).join(' | ')}`, samples }
    }
    samples.push(ms)
    console.log(`· 冷启 ${i}/${count}：${ms} ms`)
  }
  return { samples }
}

function writeEvidence(summary, samples) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = join(OUT_ROOT, stamp)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'samples.txt'), samples.map((ms, i) => `${i + 1}\t${ms}`).join('\n') + '\n')
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  writeFileSync(join(OUT_ROOT, 'latest.json'), JSON.stringify({ ...summary, dir }, null, 2) + '\n')
  return dir
}

async function main(argv) {
  const count = Number(argValue(argv, '--samples') ?? DEFAULT_SAMPLES)
  if (!Number.isInteger(count) || count < 5) {
    console.error('样本数必须 ≥5（协议下限）')
    return 2
  }
  const picked = pickSerial(argv)
  if (picked.error) {
    console.error(`不作数：${picked.error}`)
    return 2
  }
  const serial = picked.serial
  const profile = deviceProfile(serial)
  const override = Number(argValue(argv, '--baseline-ms') ?? NaN)
  const baseline = baselineFor(profile.model, override)
  if (!baseline) {
    console.error(`不作数：设备型号 ${profile.model} 没有登记基线（android/perf-baselines.json）；先按协议测同设备基线再登记`)
    return 2
  }
  console.log(`· 设备 ${serial}（${profile.model} / Android ${profile.androidRelease} / ${PKG} ${profile.versionName}(${profile.versionCode})）`)
  console.log(`· 基线 ${baseline.baselineMs} ms（${baseline.source}），波动带 ${BAND_MS} ms，样本 ${count}`)
  const result = await sampleColdStarts(serial, count)
  const hostKind = serial.startsWith('emulator-') ? 'emulator' : 'device'
  if (result.error) {
    const summary = {
      generatedAt: new Date().toISOString(),
      mode: 'perf-night',
      hostKind,
      serial,
      ...profile,
      baseline,
      bandMs: BAND_MS,
      samples: result.samples,
      error: result.error,
      verdict: { ok: false, reason: '读数无效（不作数）' },
    }
    const dir = writeEvidence(summary, result.samples)
    console.error(`不作数：${result.error}（证据：${dir}）`)
    return 2
  }
  const verdict = coldStartVerdict(result.samples, baseline.baselineMs)
  const summary = {
    generatedAt: new Date().toISOString(),
    mode: 'perf-night',
    hostKind,
    serial,
    ...profile,
    baseline,
    bandMs: BAND_MS,
    samples: result.samples,
    verdict,
  }
  const dir = writeEvidence(summary, result.samples)
  console.log(`== 中位 ${verdict.median} ms，允许 ≤ ${verdict.allowed} ms（基线 ${baseline.baselineMs} + 带 ${verdict.bandApplied}）⇒ ${verdict.ok ? '绿' : '红：' + verdict.reason} ==`)
  console.log(`== 证据：${dir} ==`)
  return verdict.ok ? 0 : 1
}

const CASES = [
  ['解析 TotalTime', parseTotalTime('Status: ok\nLaunchState: COLD\nTotalTime: 639\nWaitTime: 700') === 639],
  ['缺 TotalTime 不瞎猜', parseTotalTime('Status: ok\nWaitTime: 700') === null],
  ['Status ok 识别', parseLaunchOk('Status: ok\nTotalTime: 639') === true],
  ['Status 失败识别', parseLaunchOk('Error: Activity not started') === false],
  ['判定件联动（超带判红）', coldStartVerdict([900, 905, 910, 915, 920], 639).ok === false],
]

function selfTest() {
  const bad = CASES.filter(([, ok]) => !ok).map(([name]) => name)
  console.log(bad.length ? `== perf-night 自检失败：${bad.join('；')} ==` : `== perf-night 自检通过（${CASES.length} 例） ==`)
  return bad.length === 0 ? 0 : 1
}

const isMain = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('android/perf-night.mjs')
if (isMain) {
  const argv = process.argv.slice(2)
  if (argv.includes('--selftest')) {
    process.exit(selfTest())
  }
  process.exit(await main(argv))
}
