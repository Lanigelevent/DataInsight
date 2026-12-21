/**
 * P3.2 冷启动性能闸（机制面）。
 *
 * 口径（来自 `records/perf-baseline-2026-11-18.md`）：
 * - 冷启 = `am force-stop` 后 `am start -W` 取 `TotalTime`；
 * - 同包复测漂移 **≥130ms**，所以允许带不得低于 130ms（tolerance 只能更宽，不能更窄）；
 * - 判定用中位数：`median <= baseline + max(130, tolerance)`。
 *
 * 本文件只提供**纯判定**与自检；真机/模拟器的采样与结论留 P4.3（设备轮统一实测）。
 */

export const BAND_MS = 130;

export function coldStartVerdict(samples, baselineMs, options = {}) {
  const toleranceMs = Number.isFinite(options.toleranceMs) ? options.toleranceMs : 0;
  if (!Array.isArray(samples) || samples.length < 5) {
    return { ok: false, reason: '样本不足（至少 5 次冷启）', median: null, allowed: null, bandApplied: null };
  }
  const nums = samples.filter((x) => Number.isFinite(x) && x > 0);
  if (nums.length !== samples.length) {
    return { ok: false, reason: '样本含非法读数（非正数）', median: null, allowed: null, bandApplied: null };
  }
  if (!Number.isFinite(baselineMs) || baselineMs <= 0) {
    return { ok: false, reason: '基线缺失（先测同设备同构建的基线）', median: null, allowed: null, bandApplied: null };
  }
  const sorted = [...nums].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const bandApplied = Math.max(BAND_MS, toleranceMs);
  const allowed = baselineMs + bandApplied;
  return { ok: median <= allowed, reason: median <= allowed ? '' : '冷启中位数超阈值', median, allowed, bandApplied };
}

const CASES = [
  ['样本不足不判绿', coldStartVerdict([2000, 2100], 1962), (r) => r.ok === false],
  ['非法读数不判绿', coldStartVerdict([2000, 0, 2100, 2200, 2300], 1962), (r) => r.ok === false],
  ['基线缺失不判绿', coldStartVerdict([2000, 2100, 2200, 2300, 2400], 0), (r) => r.ok === false],
  ['落在 130ms 波动带内判绿', coldStartVerdict([1980, 2000, 2060, 2100, 2120], 1962), (r) => r.ok === true && r.bandApplied === 130],
  ['超过波动带判红', coldStartVerdict([2100, 2150, 2200, 2250, 2300], 1962), (r) => r.ok === false],
  ['tolerance 小于波动带时仍按 130ms 判', coldStartVerdict([2080, 2090, 2100, 2110, 2120], 1962, { toleranceMs: 50 }), (r) => r.bandApplied === 130 && r.ok === false],
  ['更宽的 tolerance 允许更宽', coldStartVerdict([2200, 2210, 2220, 2230, 2240], 1962, { toleranceMs: 400 }), (r) => r.ok === true && r.bandApplied === 400],
];

export function selfTest() {
  const bad = CASES.filter(([, result, pred]) => !pred(result)).map(([name]) => name);
  return { ok: bad.length === 0, bad };
}

const isMain = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('android/perf-gate.mjs');
if (isMain) {
  const mode = process.argv[2] ?? '--selftest';
  if (mode === '--selftest') {
    const r = selfTest();
    console.log(r.ok ? `== perf-gate 自检通过（${CASES.length} 例，波动带 ${BAND_MS}ms）==` : `== perf-gate 自检失败：${r.bad.join('；')} ==`);
    process.exit(r.ok ? 0 : 1);
  }
  console.error('用法：node android/perf-gate.mjs --selftest（真机采样见 records/perf-baseline-2026-11-18.md）');
  process.exit(2);
}