/**
 * P4.3 帧率口径（2026-12-11 决定 A）：StepX PZ261A 的 `dumpsys gfxinfo` 汇总计数器
 * （`Total frames rendered`）在该 ROM 上恒 0，汇总口径的 janky/百分位不可用。
 * 改用 **`dumpsys gfxinfo <pkg> framestats` 的逐帧行**作正式口径：
 *
 * - 完成时钟取 `SwapBuffersCompleted`（该 ROM 的 `FrameCompleted` 列写的是垃圾值；
 *   只有当 SwapBuffersCompleted 不可用时才回退 FrameCompleted，且必须落在合理窗内）；
 * - 单帧延迟 = `SwapBuffersCompleted - IntendedVsync`（ns → ms）；
 * - janky = 延迟 > **2 × FrameInterval**（本机 120Hz，Interval≈8.3ms）；
 * - 样本窗：`gfxinfo reset` → 20+ 次滑动 → `gfxinfo framestats`；
 * - 有效帧 < 30 或有效率 < 80% ⇒ **NOT_RUN**，不折成 0% janky。
 *
 * 纯判定件：不碰 adb、不读设备；采样在设备侧（见 samples）。`--file` 可现场算一份已存样本。
 */
export const MIN_FRAMES = 30;
export const MIN_VALID_RATIO = 0.8;
export const JANK_FACTOR = 2;

const HEADER_KEYS = ['Continuation', 'IntendedVsync', 'FrameInterval', 'SwapBuffersCompleted', 'FrameCompleted'];

export function parseFrameStats(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const hi = lines.findIndex((l) => l.includes('IntendedVsync'));
  if (hi < 0) return { rows: [], invalid: 0, reason: '找不到 framestats 表头' };
  const header = lines[hi].trim().split(',').map((s) => s.trim()).filter(Boolean);
  const idx = {};
  for (const k of HEADER_KEYS) idx[k] = header.indexOf(k);
  if (idx.IntendedVsync < 0 || idx.FrameInterval < 0 || idx.SwapBuffersCompleted < 0) {
    return { rows: [], invalid: 0, reason: 'framestats 表头缺 IntendedVsync / FrameInterval / SwapBuffersCompleted' };
  }
  const rows = [];
  let invalid = 0;
  for (const raw of lines.slice(hi + 1)) {
    const l = raw.trim().replace(/,+$/, '');
    if (!/^-?\d/.test(l)) break;
    const cols = l.split(',');
    if (cols.length < header.length) { invalid += 1; continue; }
    const num = (k) => {
      const i = idx[k];
      if (i < 0) return null;
      const v = cols[i];
      return /^-?\d+$/.test(v) ? Number(v) : null;
    };
    const intended = num('IntendedVsync');
    const interval = num('FrameInterval');
    let done = num('SwapBuffersCompleted');
    /* 该 ROM 的 FrameCompleted 列是垃圾值：只在 SwapBuffersCompleted 不可用时回退，
     * 且完成时刻必须晚于起点、不超过 1s（跨时钟或脏列会落到 1e18 量级，一眼可判）。 */
    if (done == null || done <= intended || done - intended > 1e9) {
      const alt = num('FrameCompleted');
      done = alt != null && alt > intended && alt - intended <= 1e9 ? alt : null;
    }
    if (intended == null || interval == null || interval <= 0 || done == null) { invalid += 1; continue; }
    rows.push({ latencyMs: (done - intended) / 1e6, intervalMs: interval / 1e6 });
  }
  return { rows, invalid, reason: '' };
}

function pct(sorted, q) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
}

export function frameVerdict(text) {
  const parsed = parseFrameStats(text);
  if (parsed.reason) return { state: 'NOT_RUN', ok: false, reason: parsed.reason, n: 0 };
  const n = parsed.rows.length;
  const total = n + parsed.invalid;
  if (total === 0) return { state: 'NOT_RUN', ok: false, reason: 'framestats 没有逐帧行', n: 0 };
  if (n < MIN_FRAMES) {
    return { state: 'NOT_RUN', ok: false, reason: `有效帧 ${n} < ${MIN_FRAMES}：样本不足，不判绿`, n };
  }
  if (n / total < MIN_VALID_RATIO) {
    return { state: 'NOT_RUN', ok: false, reason: `有效率 ${(100 * n / total).toFixed(1)}% < ${MIN_VALID_RATIO * 100}%`, n };
  }
  const lat = parsed.rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  const intervals = parsed.rows.map((r) => r.intervalMs).sort((a, b) => a - b);
  const intervalMs = pct(intervals, 0.5);
  const janky = parsed.rows.filter((r) => r.latencyMs > JANK_FACTOR * r.intervalMs).length;
  return {
    state: 'VERIFIED',
    ok: true,
    n,
    invalid: parsed.invalid,
    intervalMs,
    p50: pct(lat, 0.5),
    p90: pct(lat, 0.9),
    p99: pct(lat, 0.99),
    janky,
    jankyRatio: janky / n,
    reason: '',
  };
}

function synth(n, { intervalNs = 8302015, latNs = 3_700_000, jankAt = -1 } = {}) {
  const header = 'Flags,FrameTimelineVsyncId,IntendedVsync,Vsync,InputEventId,HandleInputStart,AnimationStart,PerformTraversalsStart,DrawStart,FrameDeadline,FrameStartTime,FrameInterval,WorkloadTarget,SyncQueued,SyncStart,IssueDrawCommandsStart,SwapBuffers,FrameCompleted,DequeueBufferDuration,QueueBufferDuration,GpuCompleted,SwapBuffersCompleted,DisplayPresentTime,CommandSubmissionCompleted,';
  const rows = [];
  for (let i = 0; i < n; i++) {
    const intended = 4_000_000_000_000_000 + i * intervalNs;
    const swap = intended + (i === jankAt ? 5 * intervalNs : latNs);
    const cols = new Array(24).fill('0');
    cols[2] = String(intended);
    cols[11] = String(intervalNs);
    cols[17] = '2314885530818453536';
    cols[21] = String(swap);
    rows.push(cols.join(',') + ',');
  }
  return header + '\n' + rows.join('\n') + '\n';
}

export function selfTest() {
  const cases = [
    ['干净 40 帧判 VERIFIED', frameVerdict(synth(40)), (r) => r.state === 'VERIFIED' && r.n === 40 && r.janky === 0],
    ['含 1 帧 >2×Interval 记 janky', frameVerdict(synth(40, { jankAt: 7 })), (r) => r.state === 'VERIFIED' && r.janky === 1],
    ['样本不足（29 帧）不判绿', frameVerdict(synth(29)), (r) => r.state === 'NOT_RUN' && /样本不足/.test(r.reason)],
    ['空文本不判绿', frameVerdict(''), (r) => r.state === 'NOT_RUN'],
    ['FrameCompleted 垃圾列不参与（SwapBuffersCompleted 可用）', frameVerdict(synth(40)), (r) => r.state === 'VERIFIED' && r.p50 < 10],
    ['Interval 为 0 的行记无效，有效率不足不判绿', frameVerdict(synth(10) + synth(50, { intervalNs: 0 })), (r) => r.state === 'NOT_RUN'],
  ];
  const bad = cases.filter(([, r, pred]) => !pred(r)).map(([name]) => name);
  return { ok: bad.length === 0, bad, cases: cases.length };
}

const isMain = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('android/frame-stats.mjs');
if (isMain) {
  const fileIdx = process.argv.indexOf('--file');
  if (fileIdx > 0 && process.argv[fileIdx + 1]) {
    const fs = await import('node:fs');
    const r = frameVerdict(fs.readFileSync(process.argv[fileIdx + 1], 'utf8'));
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.state === 'VERIFIED' ? 0 : 2);
  }
  const r = selfTest();
  console.log(r.ok ? `== frame-stats 自检通过（${r.cases} 例，阈值 ${JANK_FACTOR}×Interval / ≥${MIN_FRAMES} 帧 / 有效率≥${MIN_VALID_RATIO * 100}%）==` : `== frame-stats 自检失败：${r.bad.join('；')} ==`);
  process.exit(r.ok ? 0 : 1);
}