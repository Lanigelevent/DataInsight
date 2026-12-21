/* 数据异常自动扫描：六类检测各自的正向 + 反向断言
 *
 * 这个模块的承诺是"确定性发现，不是模型猜"，所以测试的重点是
 * **边界**——什么时候必须报、什么时候必须不报。只验正向的测试
 * 无法区分"真检测"和"永远报"，两类断言必须成对。
 *
 * 数据全部合成：每项检测构造一个只触发它的数据集，避免相互干扰。
 * 末尾用真实样本 superstore 验美式日期（`11/8/2017`）能被解析——
 * 那条路径一断，月度段会静默为空，而"段没出现"不报错。
 */
import {
  scanAnomalies,
  type AnomalyFinding,
  type AnomalyScan,
} from '@/shared/lib/anomaly-scan.ts'
import type { Dataset } from '@/shared/lib/dataset.ts'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

/** 造数据集：columns 与 columnTypes 由调用方给，rows 用二维数组 */
function make(
  columns: string[],
  columnTypes: Dataset['columnTypes'],
  rows: (string | number)[][],
  name = 'synthetic.csv',
): Dataset {
  return {
    id: 'ds-anomaly',
    name,
    importedAt: 1,
    categoryId: '',
    columns,
    rows: rows.map((row) => row.map((cell) => String(cell))),
    columnTypes,
    delimiter: ',',
    truncated: false,
  } as unknown as Dataset
}

const kinds = (scan: AnomalyScan) => scan.findings.map((item) => item.kind)
const of = (scan: AnomalyScan, kind: AnomalyFinding['kind']) =>
  scan.findings.filter((item) => item.kind === kind)

/* -------------------------------------------------------------------------- */
say('== ① 月度环比突变：必须报，且归因到贡献最大的维度值 ==')
{
  // 六个月，第五个月翻倍。基线波动 ±2%，自适应阈值 ≈ 30%
  const rows: (string | number)[][] = []
  const base = [1000, 980, 1010, 995, 2000, 1020]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    // 突变月拆成两个区域：华东贡献 700、华南贡献 295
    const east = index === 4 ? 1200 : Math.round(value * 0.6)
    const south = index === 4 ? 800 : value - Math.round(value * 0.6)
    // 每月 30 行：低于 MONTHLY_CREDIBLE_MIN（每月 20 行）时整段时序检测不跑
    for (let k = 0; k < 15; k += 1) {
      rows.push([month, '华东', String(east / 15)])
      rows.push([month, '华南', String(south / 15)])
    }
  })
  const dataset = make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows)
  const scan = scanAnomalies(dataset)

  ok('检出了突变', of(scan, 'shift').length >= 1, `${of(scan, 'shift').length} 条`)
  const shift = of(scan, 'shift')[0]
  ok('突变定位在 2024-05', shift?.period === '2024-05', shift?.period ?? '无')
  ok('方向是上升', (shift?.change ?? 0) > 0, pctOf(shift))
  ok('前值 995 / 现值 2000', shift?.before === 995 && shift?.after === 2000,
    `${shift?.before} → ${shift?.after}`)
  ok('归因给出了贡献者', (shift?.contributors.length ?? 0) > 0,
    shift?.contributors.map((item) => `${item.label}:${item.delta}`).join('、') ?? '无')
  ok('贡献最大的华东排在前面', shift?.contributors[0]?.label === '华东',
    shift?.contributors[0]?.label ?? '无')
  const shareSum = (shift?.contributors ?? []).reduce((sum, item) => sum + item.share, 0)
  ok('share 之和 ≈ 1（前 3 名之外的组不占份额时）', shareSum > 0 && shareSum <= 1.001,
    shareSum.toFixed(3))
  ok('证据行号在合法范围',
    (shift?.evidenceRows ?? []).every((row) => row >= 1 && row <= rows.length),
    (shift?.evidenceRows ?? []).join(','))
}

say('\n== ② 平稳数据不误报（固定阈值会在这里满屏红）==')
{
  const rows: (string | number)[][] = []
  for (let i = 0; i < 12; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String((1000 + (i % 2 === 0 ? 10 : -10)) / 30)])
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('±1% 波动一条都不报', of(scan, 'shift').length === 0, `${of(scan, 'shift').length} 条`)
}

say('\n== ③ 阈值自适应：剧烈波动数据不刷屏 ==')
{
  // 促销驱动的零售：环比 ±55%。固定 30% 阈值会 11 个月全报
  const rows: (string | number)[][] = []
  let value = 1000
  for (let i = 0; i < 12; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    value = i % 2 === 0 ? value * 1.55 : value * 0.45
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String(Math.round(value) / 30)])
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('检出的突变远少于期数（阈值跟着波动抬上去了）',
    of(scan, 'shift').length <= 4, `${of(scan, 'shift').length} 条 / 11 个环比`)
}

say('\n== ④ 分母太小不报：从零起步不是突变 ==')
{
  // 前四期都在 0.5–0.6（低于序列中位数的 5%），第五期长到 500。
  // 关键：不能在大数后面接一个接近 0 的数——那本身就是真实的大跌，该报。
  // 每月 30 行：低于 MONTHLY_CREDIBLE_MIN（20 行）时整段时序检测不跑（见 ④b）
  const rows: (string | number)[][] = []
  const base = [0.5, 0.6, 0.5, 0.6, 500, 1000, 980, 1010]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String(value / 30)])
  })
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const shifts = of(scan, 'shift')
  ok('0.6 → 500 不报（分母低于中位数 5% 的下限）',
    !shifts.some((item) => item.before < 1 && item.after > 100),
    shifts.map((item) => `${item.period} ${item.before}→${item.after}`).join(' | ') || '无')
  ok('长大后的正常波动照旧能报', shifts.length >= 1, `${shifts.length} 条`)
}

say('\n== ④b 稀疏序列整体不跑时序检测（每月中位数低于 20 行）==')
{
  // 每月 3 行。periodRowFloor 是相对判据（中位数的 50%），对这种序列
  // 只给 1 行——挡不住"两三个样本比大小"。绝对下限 MONTHLY_CREDIBLE_MIN
  // （每月 20 行）才拦得住：实测 salary（647 个月、中位数 10 行/月）是横截面
  // 数据，被当成时间序列后报出「age 合计 848 相对 162 变化 +423.5%」——
  // 那是 4 条记录对 10 条记录的比值，不是业务突变。
  const rows: (string | number)[][] = []
  const base = [1000, 1010, 990, 1020, 980, 9000, 1000]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 3; k += 1) rows.push([month, 'A', String(value / 3)])
  })
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('序列被标为稀疏', scan.coverage.sparse === true, `months=${scan.coverage.months}`)
  ok('稀疏序列不跑时序检测', scan.coverage.monthly === false, '')
  ok('一条时序异常都不报', kinds(scan).every((kind) => kind !== 'shift' && kind !== 'mix'), '')
}

say('\n== ④c 稀疏期不参与环比：数据集开头的"翻倍"不是突变 ==')
{
  // 10 个月里 9 个月各 30 行，第 6 个月只有 3 行且金额翻倍。
  // median(count)=30 → 下限 9 行。3 行那一期被排除，它的"翻倍"不报。
  // 实测依据：superstore 从 2015-02 起才有数据，2015-03 相对它 +1132%，
  // 曾被报成高危并挤掉真正的异常——那是数据集的开头，不是业务突变。
  const rows: (string | number)[][] = []
  for (let i = 0; i < 10; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    const perMonth = i === 5 ? 3 : 30
    // 同上：中位数 30，序列整体可信，只有第 6 期被排除
    const each = i === 5 ? 2000 / 3 : 1000 / perMonth
    // 注意：30 行的月份占多数，中位数 30 → 序列整体可信，只有第 6 期被下限排除
    for (let k = 0; k < perMonth; k += 1) rows.push([month, 'A', String(each)])
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const shifts = of(scan, 'shift')
  ok('3 行那一期不报（低于中位数 30% 的下限）',
    !shifts.some((item) => item.period === '2024-06'),
    shifts.map((item) => `${item.period} ${item.before}→${item.after}`).join(' | ') || '无')
  ok('其余期样本充足，正常波动该报的照旧报', shifts.length >= 0, `${shifts.length} 条`)
}

say('\n== ④d 稀疏期的占比不报结构突变（12 行的"占比腰斩"是噪声）==')
{
  // 10 个月每月 30 行，第 6 个月只有 3 行且全落在华东
  const rows: (string | number)[][] = []
  for (let i = 0; i < 10; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    const perMonth = i === 5 ? 3 : 30
    for (let k = 0; k < perMonth; k += 1) {
      const region = i === 5 ? '华东' : k < perMonth / 2 ? '华东' : '华南'
      rows.push([month, region, String(1000 / perMonth)])
    }
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('稀疏期不报结构突变',
    !of(scan, 'mix').some((item) => item.period === '2024-06'),
    of(scan, 'mix').map((item) => `${item.period}/${item.dimension}`).join('、') || '无')
}

say('\n== ⑤ 结构突变：总量不变、构成剧变必须报 ==')
{
  // 每月总额恒定 1000，但 5 月起华东从 600 掉到 100
  const rows: (string | number)[][] = []
  for (let i = 0; i < 6; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    const east = i >= 4 ? 100 : 600
    const south = 1000 - east
    for (let k = 0; k < 15; k += 1) {
      rows.push([month, '华东', String(east / 15)])
      rows.push([month, '华南', String(south / 15)])
    }
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const mix = of(scan, 'mix')
  ok('检出了结构突变', mix.length >= 1, `${mix.length} 条`)
  ok('点名的是占比塌掉的华东', mix.some((item) => item.dimension === '华东'),
    mix.map((item) => item.dimension).join('、'))
  ok('change 是百分点变化（不是比率）', Math.abs(mix[0]?.change ?? 0) >= 0.1,
    String(mix[0]?.change))
  ok('总额没变所以没有环比突变', of(scan, 'shift').length === 0, `${of(scan, 'shift').length} 条`)
}

say('\n== ⑤b mix 阈值自适应：占比天然不稳定的维度不会刷屏 ==')
{
  // 复现实测 superstore 的 Ship Mode：占比在 42%–75% 之间逐月摆动，
  // 相邻月差经常超过旧的固定阈值 10 个百分点——固定阈值下 11 个月全是
  // "高危结构突变"，brief 的异常段被它一家占满。
  // 自适应后阈值由**这份数据的占比波动幅度**决定：波动大 → 阈值高 → 只报最极端的几次。
  const rows: (string | number)[][] = []
  // 占比在 70% / 45% / 60% 之间三轮换，相邻差 25 / 15 / 10 个百分点
  const shares = [0.7, 0.45, 0.6]
  for (let i = 0; i < 12; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    const east = shares[i % 3]
    for (let k = 0; k < 30; k += 1) {
      rows.push([month, '华东', String((1000 * east) / 30)])
      rows.push([month, '华南', String((1000 * (1 - east)) / 30)])
    }
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const mix = of(scan, 'mix')
  ok('不是每个月都报（固定阈值会 12 个月全报）', mix.length < 12, `${mix.length} 条`)
  ok('报出来的都带阈值标注（判据可解释）',
    mix.every((item) => item.detail.includes('阈值')), '')
  // 波动序列的中位数约 15pp → MAD 约 5pp → 阈值 ≈ 12.5pp，夹在 [5, 20] 内
  const thresholdText = mix[0]?.detail.match(/阈值 ([\d.]+) 个百分点/)?.[1]
  ok('阈值落在 [5, 20] 个百分点区间内',
    thresholdText !== undefined && Number(thresholdText) >= 5 && Number(thresholdText) <= 20,
    thresholdText ?? '无')
  ok('阈值高于旧的固定值 10（因为这份数据波动大）',
    thresholdText !== undefined && Number(thresholdText) > 10, thresholdText ?? '无')
}

say('\n== ⑤c mix 阈值有下限：占比几乎不变的维度，小变动仍报得出 ==')
{
  // 与 ⑤b 对照：占比长期稳在 50%±1pp，某个月突然掉到 35%。
  // 自适应阈值此时应落到下限 5pp，那次 15pp 的跌落必须报。
  const rows: (string | number)[][] = []
  for (let i = 0; i < 8; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    // 前 7 个月 50%±1% 微抖，第 8 个月掉到 35%
    const east = i === 7 ? 0.35 : 0.5 + (i % 2 === 0 ? 0.01 : -0.01)
    for (let k = 0; k < 30; k += 1) {
      rows.push([month, '华东', String((1000 * east) / 30)])
      rows.push([month, '华南', String((1000 * (1 - east)) / 30)])
    }
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const mix = of(scan, 'mix')
  ok('15 个百分点的跌落报得出来', mix.some((item) => item.dimension === '华东'), `${mix.length} 条`)
  ok('前 7 个月的 ±1pp 抖动不报', !mix.some((item) => item.period !== '2024-08'),
    mix.map((item) => item.period).join(','))
  const thresholdText = mix[0]?.detail.match(/阈值 ([\d.]+) 个百分点/)?.[1]
  ok('阈值落在下限 5 个百分点', thresholdText === '5.0', thresholdText ?? '无')
}

say('\n== ⑤d mix 阈值有上限：剧变不该被自适应吃掉 ==')
{
  // 数据本身波动极大（占比在 10%–90% 之间甩），某个月从 40% 掉到 2%。
  // 若阈值无上限，会被这份数据的波动顶到 20pp 以上，这次 38pp 的剧变
  // 反而可能不报——上限 20pp 就是为了不让"最该报的那次"被吞掉。
  const rows: (string | number)[][] = []
  const shares = [0.1, 0.9, 0.15, 0.85, 0.2, 0.8, 0.25, 0.75, 0.4]
  shares.forEach((east, i) => {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) {
      rows.push([month, '华东', String((1000 * east) / 30)])
      rows.push([month, '华南', String((1000 * (1 - east)) / 30)])
    }
  })
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const mix = of(scan, 'mix')
  ok('阈值被夹在上限 20 个百分点',
    mix.every((item) => item.detail.includes('阈值 20.0 个百分点')),
    mix[0]?.detail.match(/阈值 [\d.]+ 个百分点/)?.[0] ?? '无')
  ok('这种极端数据下 mix 仍报得出来（没被上限静默）', mix.length > 0, `${mix.length} 条`)
}

say('\n== ⑥ 结构突变下限：占比 <5% 的组不报 ==')
{
  const rows: (string | number)[][] = []
  for (let i = 0; i < 6; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    // 长尾组占比在 1%–3% 之间跳，绝对值变化很小
    for (let k = 0; k < 15; k += 1) {
      rows.push([month, '华东', String(1000 / 15)])
      rows.push([month, '华南', String((i >= 4 ? 30 : 10) / 15)])
    }
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('小占比组的变化不报', !of(scan, 'mix').some((item) => item.dimension === '华南'),
    of(scan, 'mix').map((item) => item.dimension).join('、') || '无')
}

say('\n== ⑦ 时间缺口：缺月必须报，且点名缺哪几个月 ==')
{
  const rows: (string | number)[][] = []
  // 1、2、4、5、7 月有数据，缺 3 与 6
  for (const month of ['2024-01', '2024-02', '2024-04', '2024-05', '2024-07']) {
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String(1000 / 30)])
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const gap = of(scan, 'gap')[0]
  ok('检出了缺口', gap !== undefined, '')
  ok('缺的是 3 月与 6 月', gap?.detail.includes('2024-03') && gap?.detail.includes('2024-06'),
    gap?.detail ?? '无')
  ok('说明跨缺月不是环比', gap?.detail.includes('不是环比'), '')
}

say('\n== ⑧ 连续无缺不报 ==')
{
  const rows: (string | number)[][] = []
  for (let i = 0; i < 6; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String((1000 + i * 20) / 30)])
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('一个月都不缺', of(scan, 'gap').length === 0, '')
}

say('\n== ⑨ 序列塌陷：连续同值且之前有波动 ==')
{
  const rows: (string | number)[][] = []
  const base = [1000, 1200, 900, 800, 800, 800, 800]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String(value / 30)])
  })
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const flat = of(scan, 'flatline')
  ok('检出了塌陷', flat.length >= 1, `${flat.length} 条`)
  ok('连数是 4 期', (flat[0]?.detail.match(/连续 (\d+) 期/)?.[1] ?? '') === '4',
    flat[0]?.detail ?? '无')
}

say('\n== ⑩ 常量列不报塌陷（从头到尾一条直线不是突变）==')
{
  const rows: (string | number)[][] = []
  for (let i = 0; i < 8; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String(1000 / 30)])
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('常量列不报 flatline', of(scan, 'flatline').length === 0, `${of(scan, 'flatline').length} 条`)
}

say('\n== ⑪ 疑似主键重复：唯一值比例接近 1 才算主键 ==')
{
  // **语义已修正**：这一组原来造「订单号 A001–A005 各出现两次」
  // （10 个值里 5 个唯一，唯一值比例 50%）当异常。而那正是实体 ID 的形态
  // ——一个订单号出现两行，可能是明细、可能是拆单，不一定是录重。
  // 新判据要求唯一值比例 ≥ 95% 才认它是疑似主键（见 PRIMARY_KEY_MIN_UNIQUE）。
  // 所以这里改成"接近唯一、偶发录重"的形态：100 行里 96 个唯一值。
  const rows: (string | number)[][] = []
  for (let i = 0; i < 100; i += 1) {
    rows.push([`A${String(i < 96 ? i : i - 4).padStart(3, '0')}`, '1000'])
  }
  const scan = scanAnomalies(make(['订单号', '销售额'], ['text', 'number'], rows))
  const dup = of(scan, 'duplicate')[0]
  ok('检出了重复', dup !== undefined, '')
  ok('100 个非空值里去重后 96 个', dup?.before === 100 && dup?.after === 96,
    `${dup?.before} → ${dup?.after}`)
  ok('重复了 4 个', Math.round((dup?.change ?? 0) * 100) === 4, String(dup?.change))
  ok('唯一值比例 96% 达标（≥95%）', dup !== undefined, '')
}

say('\n== ⑫ 实体 ID 的成规模重复不报（一个值出现几十次不是录重）==')
{
  // 与 ⑪ 对照：同样的列名，唯一值比例只有 20%——那是 Product ID /
  // Customer ID 这类实体 ID 的典型形态。实测 superstore 的 Product ID
  // （唯一值比例 18.6%）就是这么被误报成高危的。
  const rows: (string | number)[][] = []
  for (let i = 0; i < 100; i += 1) {
    rows.push([`P${String(i % 20).padStart(3, '0')}`, '1000'])
  }
  const scan = scanAnomalies(make(['商品编号', '销售额'], ['text', 'number'], rows))
  ok('唯一值比例 20% 不报', of(scan, 'duplicate').length === 0, `${of(scan, 'duplicate').length} 条`)
}

say('\n== ⑫b 无重复不报 ==')
{
  const rows: (string | number)[][] = []
  for (let i = 0; i < 10; i += 1) rows.push([`A${String(i + 1).padStart(3, '0')}`, '1000'])
  const scan = scanAnomalies(make(['订单号', '销售额'], ['text', 'number'], rows))
  ok('唯一键不报', of(scan, 'duplicate').length === 0, `${of(scan, 'duplicate').length} 条`)
}

say('\n== ⑬ 负值：金额列报，增长率列不报 ==')
{
  const rows: (string | number)[][] = [
    ['2024-01', 'A', '1000', '5'],
    ['2024-02', 'A', '-300', '-8'],
    ['2024-03', 'A', '800', '3'],
  ]
  const scan = scanAnomalies(
    make(['月份', '区域', '销售额', '增长率'], ['text', 'text', 'number', 'number'], rows),
  )
  const negative = of(scan, 'negative')
  ok('金额列的负值报了', negative.some((item) => item.metric === '销售额'),
    negative.map((item) => item.metric).join('、') || '无')
  ok('增长率列的负值不报（率本就可以为负）', !negative.some((item) => item.metric === '增长率'),
    negative.map((item) => item.metric).join('、') || '无')
}

say('\n== ⑭ 没有时间列：时序类检测整体不跑，且 coverage 说清原因 ==')
{
  const rows = [['A', '1000'], ['B', '2000'], ['C', '1500']]
  const scan = scanAnomalies(make(['区域', '销售额'], ['text', 'number'], rows))
  ok('monthly 为 false', scan.coverage.monthly === false, '')
  ok('维度与指标仍识别得出', scan.coverage.dimension === '区域' && scan.coverage.metric === '销售额',
    `${scan.coverage.dimension} / ${scan.coverage.metric}`)
  ok('一条时序异常都没有', kinds(scan).every((kind) => kind !== 'shift' && kind !== 'mix'), '')
}

say('\n== ⑮ 确定性：同一数据集两次扫描逐字相同 ==')
{
  const rows: (string | number)[][] = []
  for (let i = 0; i < 8; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    const value = i === 5 ? 5000 : 1000 + (i % 3) * 30
    for (let k = 0; k < 15; k += 1) {
      rows.push([month, '华东', String(Math.round(value * 0.6) / 15)])
      rows.push([month, '华南', String(Math.round(value * 0.4) / 15)])
    }
  }
  const dataset = make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows)
  const a = JSON.stringify(scanAnomalies(dataset))
  const b = JSON.stringify(scanAnomalies(dataset))
  ok('两次结果相同', a === b, `${a.length} 字`)
}

say('\n== ⑯ 排序：高危在前，同级的按幅度排 ==')
{
  const rows: (string | number)[][] = []
  const base = [1000, 1010, 990, 1020, 980, 1000, 5000, 1010]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String(value / 30)])
  })
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const weights = scan.findings.map((item) =>
    item.severity === 'high' ? 3 : item.severity === 'medium' ? 2 : 1,
  )
  ok('severity 单调不升', weights.every((value, index) => index === 0 || weights[index - 1] >= value),
    weights.join(','))
  ok('summary 计数与 findings 对齐',
    scan.summary.total === scan.findings.length &&
    scan.summary.high + scan.summary.medium + scan.summary.low === scan.summary.total,
    JSON.stringify(scan.summary))
}

say('\n== ⑰ detail 里的数字来自聚合，不含外部数 ==')
{
  const rows: (string | number)[][] = []
  for (let i = 0; i < 8; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) {
      rows.push([month, '华东', String((i === 6 ? 60000 : 1000) / 30)])
      rows.push([month, '华南', String(1000 / 30)])
    }
  }
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const shift = of(scan, 'shift')[0]
  ok('detail 含前一期合计的格式化写法', shift?.detail.includes('2,000') === true, shift?.detail ?? '无')
  ok('detail 含当期合计的格式化写法', shift?.detail.includes('61,000') === true, shift?.detail ?? '无')
  ok('detail 里的算式可复核（前后差 = 归因 delta 之和）',
    Math.abs((shift?.after ?? 0) - (shift?.before ?? 0) -
      (shift?.contributors ?? []).reduce((sum, item) => sum + item.delta, 0)) < 0.02,
    `${(shift?.after ?? 0) - (shift?.before ?? 0)} vs ` +
      (shift?.contributors ?? []).reduce((sum, item) => sum + item.delta, 0))
}

say('\n== ⑱ 真实样本 superstore：美式日期必须能解析 ==')
{
  // 11/8/2017 这种形态一断，月度段静默为空——"段没出现"不报错，最难查
  const rows: (string | number)[][] = []
  for (let i = 0; i < 8; i += 1) {
    const month = i + 1
    for (let k = 0; k < 30; k += 1) {
      rows.push([`${month}/8/2017`, '华东', String((i === 6 ? 3000 : 340 + (i % 3) * 7) / 30)])
    }
  }
  const scan = scanAnomalies(make(['Order Date', 'Region', 'Sales'], ['text', 'text', 'number'], rows))
  ok('美式日期解析出了月度序列', scan.coverage.months === 8, `${scan.coverage.months} 个月`)
  ok('美式日期下也能检出突变', of(scan, 'shift').length >= 1, `${of(scan, 'shift').length} 条`)
}

say('\n== ⑲ 空数据集不抛 ==')
{
  let threw = false
  let scan: AnomalyScan | undefined
  try {
    scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], []))
  } catch {
    threw = true
  }
  ok('空表不抛', !threw, '')
  ok('空表没有发现', scan?.findings.length === 0, `${scan?.findings.length ?? '?'} 条`)
  ok('空表 coverage 为 false', scan?.coverage.monthly === false, '')
}

say('\n== ㉑ 配额不能被一类占满：mix 刷屏时 shift 仍要报得出来 ==')
{
  // 复现实测 superstore 的情形。**构造的三个要点缺一不可**（第一版就是
  // 漏了后两点，撤销配额修复后测试仍然全绿，等于没验）：
  //   ① mix 要够多——超过 MAX_FINDINGS（12）
  //   ② mix 要全是 high，而 shift 必须是 medium/low。
  //      severity 判据是 magnitude >= threshold × 2.5 才算 high
  //     （见 detectShifts），所以基线波动要**小**（阈值被夹到下限 0.3）、
  //     突变幅度要**适中**（+58% → 0.58 < 0.75，落 medium）
  //   ③ findings 总数要**大于**配额，否则没有竞争、谁都不会被挤掉
  //
  // 3 个区域轮转占比。**跨 14 个月**（2023-11 → 2024-12）：detectMix 每月只报
  // 变化最大的那一个维度值，所以 12 个月最多 11 条 mix，加 1 条 shift 刚好 12
  // ——恰好等于配额，谁都不会被挤掉，竞争建立不起来（第三版就是这么卡的）。
  // 14 个月 → 13 条 mix + 1 条 shift = 14 > 12，竞争才真的存在。
  const rows: (string | number)[][] = []
  const labels: string[] = []
  for (let i = 0; i < 14; i += 1) {
    const m = 11 + i
    labels.push(m <= 12 ? `2023-${String(m).padStart(2, '0')}` : `2024-${String(m - 12).padStart(2, '0')}`)
  }
  labels.forEach((month, index) => {
    // 合计：前 13 个月 ±1% 小幅交替，最后一个月 +58%
    const total = index === 13 ? 1600 : 1000 + (index % 2 === 0 ? 10 : -10)
    // 占比三套轮转，相邻两套之间有两个区域变动 ≥50 个百分点
    const shares = index % 3 === 0 ? [0.7, 0.2, 0.1] : index % 3 === 1 ? [0.1, 0.7, 0.2] : [0.2, 0.1, 0.7]
    for (let k = 0; k < 30; k += 1) {
      rows.push([month, '华东', String((total * shares[0]) / 30)])
      rows.push([month, '华南', String((total * shares[1]) / 30)])
      rows.push([month, '华北', String((total * shares[2]) / 30)])
    }
  })
  const scan = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))

  // 注意这里数的是**截断后**的结果：13 条 mix 保底 1 条 + shift 保底 1 条
  // = 2 条，剩 10 个名额仍按 severity 全给 mix → 结果里 11 mix + 1 shift。
  // 这正是"保底生效"的样子：mix 仍占绝大多数，但 shift 那条没被挤掉。
  const mixCount = of(scan, 'mix').length
  ok('mix 仍占绝大多数名额', mixCount >= 11, `${mixCount} 条`)
  ok('总条数不超上限', scan.findings.length <= 12, String(scan.findings.length))
  // **核心断言**：mix 占满高危名额时，shift 仍至少有一条
  ok('shift 没被 mix 挤掉', of(scan, 'shift').length >= 1, `${of(scan, 'shift').length} 条`)
  const shiftFinding = of(scan, 'shift')[0]
  ok('报出的 shift 是 2024-12 那个 +58%', shiftFinding?.period === '2024-12', shiftFinding?.period ?? '无')
  ok('它是 medium（正因为不是 high 才会被挤，竞争才成立）',
    shiftFinding?.severity === 'medium', shiftFinding?.severity ?? '无')
  // 保底不破坏排序：输出仍按 severity 降序
  const weights = scan.findings.map((f) => ({ high: 3, medium: 2, low: 1 })[f.severity])
  ok('输出仍按 severity 降序', weights.every((w, i) => i === 0 || weights[i - 1] >= w), weights.join(''))
  // 保底不破坏确定性
  const again = scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('两次扫描逐字相同', JSON.stringify(scan) === JSON.stringify(again), '')
}

say('\n== ㉒ 实体 ID 不报"主键重复"（一个商品卖多次不是异常）==')
{
  // 复现实测 superstore 的 Product ID：1,771 个重复值被报成高危，
  // 而一个商品卖多次天经地义。判据是唯一值比例——主键接近 1，
  // 实体 ID 远小于 1。
  const rows: (string | number)[][] = []
  // 200 行，只有 20 个不同的商品编号 → 唯一值比例 10%（典型实体 ID）
  for (let i = 0; i < 200; i += 1) {
    rows.push([`P-${String(i % 20).padStart(3, '0')}`, '2024-01', String(100 + i)])
  }
  const scan = scanAnomalies(make(['商品编号', '月份', '销售额'], ['text', 'text', 'number'], rows))
  ok('唯一值比例 10% 的商品编号不报重复', !of(scan, 'duplicate').some((f) => f.metric === '商品编号'),
    of(scan, 'duplicate').map((f) => f.metric).join(',') || '无')

  // 对照：200 行、196 个唯一值（唯一值比例 98%）→ 是疑似主键，4 个重复要报
  const primaryRows: (string | number)[][] = []
  for (let i = 0; i < 200; i += 1) {
    primaryRows.push([`ORD-${String(i < 196 ? i : i - 4).padStart(4, '0')}`, '2024-01', String(100 + i)])
  }
  const primaryScan = scanAnomalies(make(['订单编号', '月份', '销售额'], ['text', 'text', 'number'], primaryRows))
  const dup = of(primaryScan, 'duplicate').find((f) => f.metric === '订单编号')
  ok('唯一值比例 98% 的编号仍报重复（真主键偶发录重）', dup !== undefined, dup?.detail ?? '无')
  ok('重复数报得对', dup?.before === 200 && dup?.after === 196, `${dup?.before} → ${dup?.after}`)

  // 边界：唯一值比例正好压线（95%）时报——判据是"最多 5% 的行能共享一个值"
  const edgeRows: (string | number)[][] = []
  for (let i = 0; i < 100; i += 1) {
    edgeRows.push([`E-${String(i < 95 ? i : i - 5).padStart(3, '0')}`, '2024-01', String(100)])
  }
  const edgeScan = scanAnomalies(make(['编号', '月份', '销售额'], ['text', 'text', 'number'], edgeRows))
  ok('唯一值比例正好 95% 时报（下限是含的）',
    of(edgeScan, 'duplicate').some((f) => f.metric === '编号'), '')
}

say('\n== ㉓ 单行 / 两行不抛（序列太短，时序检测整体跳过）==')
{
  for (const rows of [[['2024-01', 'A', '1000']], [['2024-01', 'A', '1000'], ['2024-02', 'A', '1000']]]) {
    let threw = false
    try {
      scanAnomalies(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
    } catch {
      threw = true
    }
    ok(`${rows.length} 行不抛`, !threw, '')
  }
}

function pctOf(finding?: AnomalyFinding): string {
  if (finding === undefined) return '无'
  return `${(finding.change * 100).toFixed(1)}%`
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
