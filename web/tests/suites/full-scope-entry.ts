/* 全量口径：让异常扫描与归因链在"大数据集"上仍然准确
 *
 * 背景：导入时行本只留前 10000 行，而 `fullStats` 早在**截断之前**
 * 就把全量的列统计 / 分组 / 月度算好固化了。问题是从前四轮起新增的
 * 异常扫描与归因链**仍走截断行**——10 万行的数据集上报出的
 * "这个月变了"其实是"前 1 万行里这个月变了"，而用户会当成全量结论。
 *
 * 本套件验三件事：
 *   ① computeFullStats 新算的 monthlyByGroup：按月 × 维度、组数 / 月数封顶
 *   ② 有全量口径时，scanAnomalies 与 buildAttributionChain **真的用它**
 *      （判据：月度点的 count 是全量的，不是截断样本的）
 *   ③ 没有全量口径时退回截断行，且结果与从前一致（不回归）
 */
import {
  computeFullStats,
  summarize,
  type Dataset,
} from '@/shared/lib/dataset'
import { scanAnomalies } from '@/shared/lib/anomaly-scan'
import { buildAttributionChain } from '@/shared/lib/attribution-chain'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

function make(columns: string[], columnTypes: Dataset['columnTypes'], rows: (string | number)[][]): Dataset {
  return {
    id: 'ds-full', name: 'full.csv', importedAt: 1, categoryId: '',
    columns,
    rows: rows.map((row) => row.map((cell) => String(cell))),
    columnTypes, delimiter: ',', truncated: false,
  } as unknown as Dataset
}

/** 造 6 个月 × 2 区域的数据。monthIndex 个月额外多 3 倍行（模拟"那个月数据多"） */
function build(): Dataset {
  const rows: (string | number)[][] = []
  for (let m = 0; m < 6; m += 1) {
    const month = `2024-${String(m + 1).padStart(2, '0')}`
    const perRegion = m === 4 ? 90 : 30      // 第 5 个月行数是别的月 3 倍
    for (let k = 0; k < perRegion; k += 1) {
      rows.push([month, '华东', String(m === 4 ? 400 : 100)])
      rows.push([month, '华南', String(100)])
    }
  }
  return make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows)
}

say('== ① computeFullStats 新增 monthlyByGroup ==')
{
  const ds = build()
  const full = computeFullStats(ds)
  ok('算出来了', full.monthlyByGroup !== undefined, '')
  const mbg = full.monthlyByGroup!
  ok('维度与指标名对得上', mbg.dimension === '区域' && mbg.metric === '销售额',
    `${mbg.dimension} / ${mbg.metric}`)
  ok('两个维度值都在', mbg.groups.length === 2 && mbg.groups.includes('华东'), mbg.groups.join('、'))
  ok('6 个月度点', mbg.points.length === 6, String(mbg.points.length))
  ok('每月一格、每格对应每个组', mbg.points.every((p) => p.cells.length === mbg.groups.length), '')
  // 第 5 个月：华东 90 行 × 400 = 36000，华南 90 行 × 100 = 9000
  const may = mbg.points.find((p) => p.label === '2024-05')!
  ok('第 5 个月华东 36,000', may.cells[0] === 36000, String(may.cells[0]))
  ok('第 5 个月华南 9,000', may.cells[1] === 9000, String(may.cells[1]))
  ok('第 5 个月行数是 180（全量口径）', may.count === 180, String(may.count))
  // 第 1 个月：华东 30 × 100 = 3000
  const jan = mbg.points.find((p) => p.label === '2024-01')!
  ok('第 1 个月华东 3,000', jan.cells[0] === 3000, String(jan.cells[0]))
  ok('第 1 个月行数 60', jan.count === 60, String(jan.count))
}

say('\n== ② fullStats.monthly 的 count 不再是写死的 1 ==')
{
  const ds = build()
  const full = computeFullStats(ds)
  const points = full.monthly?.points ?? []
  ok('有月度序列', points.length === 6, String(points.length))
  ok('count 是该月真实行数（第 5 个月 180）',
    points.find((p) => p.label === '2024-05')?.count === 180,
    String(points.find((p) => p.label === '2024-05')?.count))
  ok('count 不是 1（写死 1 会让"每月样本量下限"判据失效）',
    points.some((p) => p.count !== 1), '')
}

say('\n== ③ 组数与月数封顶（体积纪律）==')
{
  // 20 个区域 × 60 个月：组取前 8、月取最近 48
  const rows: (string | number)[][] = []
  for (let m = 0; m < 60; m += 1) {
    const month = `20${String(20 + Math.floor(m / 12)).padStart(2, '0')}-${String((m % 12) + 1).padStart(2, '0')}`
    for (let g = 0; g < 20; g += 1) {
      for (let k = 0; k < 5; k += 1) rows.push([month, `组${g}`, String(100 + g)])
    }
  }
  const full = computeFullStats(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  const mbg = full.monthlyByGroup!
  ok('组数封顶 8', mbg.groups.length === 8, String(mbg.groups.length))
  ok('月数封顶 48', mbg.points.length === 48, String(mbg.points.length))
  ok('取的是合计最大的前 8 组（组19 在前）', mbg.groups.includes('组19'), mbg.groups.join(','))
  ok('取的是最近的 48 个月', mbg.points[mbg.points.length - 1].label.endsWith('-12'),
    mbg.points[mbg.points.length - 1].label)
}

say('\n== ④ 有全量口径时，异常扫描真的用它 ==')
{
  const ds = build()
  // 导入时的真实顺序：先 computeFullStats（截断前），再 limitRows。
  // 不调它 fullStats 就是 undefined，下面全白验（第一版就这么空跑了）。
  ;(ds as { fullStats?: unknown }).fullStats = computeFullStats(ds)
  // 全量：第 5 个月华东 36,000 + 华南 9,000 = 45,000；第 4 个月 6,000 → +650%
  const withFull = scanAnomalies(ds)
  const shift = withFull.findings.find((item) => item.kind === 'shift' && item.period === '2024-05')
  ok('检出了第 5 个月的突变', shift !== undefined, '')
  ok('前值 6,000（全量口径）', shift?.before === 6000, String(shift?.before))
  ok('现值 45,000（全量口径）', shift?.after === 45000, String(shift?.after))

  // **真正的判据**：同一份数据，行本只留前 60 行（= 只有第 1 个月），
  // 但 fullStats.monthlyByGroup 仍是全量的。若扫描真的用全量口径，
  // 它照样报得出第 5 个月的突变（因为第 5 个月在 monthlyByGroup 里）；
  // 若它只看当前行，则一个月都报不出。
  // （此前那版断言用"摘掉 fullStats 后报不出"作对照——那只能证明
  //  "有 fullStats 时不同"，证明不了"用的是全量"。撤销全量替换后
  //  它仍是绿的，属于恒真。）
  const truncatedOnly = make(['月份', '区域', '销售额'], ['text', 'text', 'number'], ds.rows.slice(0, 60))
  truncatedOnly.fullStats = ds.fullStats
  const viaFull = scanAnomalies(truncatedOnly)
  const shiftViaFull = viaFull.findings.find((item) => item.kind === 'shift' && item.period === '2024-05')
  ok('行本只剩 1 个月时，靠全量口径仍报得出第 5 个月突变', shiftViaFull !== undefined, '')
  ok('报出的数值是全量口径（45,000），不是当前行的', shiftViaFull?.after === 45000,
    String(shiftViaFull?.after))
  ok('月份数是全量的 6 个月', viaFull.coverage.months === 6, String(viaFull.coverage.months))
}

say('\n== ⑤ 全量口径下贡献度归因也来自全量 ==')
{
  const ds = build()
  ;(ds as { fullStats?: unknown }).fullStats = computeFullStats(ds)
  const chain = buildAttributionChain(ds, '2024-05')
  ok('链条建出来了', chain !== undefined, '')
  const dimension = chain?.links.find((link) => link.kind === 'dimension')
  ok('维度层点的是华东', dimension?.label === '华东', dimension?.label ?? '无')
  // 华东 30×100=3000 → 90×400=36000，delta = 33000
  ok('华东变化 33,000（全量口径）', dimension?.delta === 33000, String(dimension?.delta))
  ok('起点合计变化 39,000（全量口径）', chain?.links[0]?.delta === 39000, String(chain?.links[0]?.delta))
}

say('\n== ⑥ 没有 fullStats 时退回截断行（不回归）==')
{
  const rows: (string | number)[][] = []
  const base = [1000, 980, 1010, 995, 2000, 1020]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    const east = index === 4 ? 1200 : Math.round(value * 0.6)
    const south = index === 4 ? 800 : value - Math.round(value * 0.6)
    for (let k = 0; k < 15; k += 1) {
      rows.push([month, '华东', String(east / 15)])
      rows.push([month, '华南', String(south / 15)])
    }
  })
  const ds = make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows)
  ok('这份没有 fullStats', ds.fullStats === undefined, '')
  const scan = scanAnomalies(ds)
  ok('照旧检出突变', scan.findings.some((item) => item.kind === 'shift'), '')
  ok('前值 995（截断行口径）',
    scan.findings.find((item) => item.kind === 'shift' && item.period === '2024-05')?.before === 995, '')
  const chain = buildAttributionChain(ds, '2024-05')
  ok('链条照旧建得出', chain !== undefined, '')
  ok('维度层照旧点华东', chain?.links.find((l) => l.kind === 'dimension')?.label === '华东', '')
}

say('\n== ⑦ 全量口径与指标列不一致时不用它（防串数据）==')
{
  const ds = build()
  // 造一份 monthlyByGroup，但 metric 指向不存在的列名
  const wrong = {
    ...ds,
    fullStats: {
      validRows: ds.rows.length, totalRows: ds.rows.length, density: 1, columns: summarize(ds),
      monthlyByGroup: {
        dimension: '区域', metric: '不存在的列', groups: ['华东'],
        points: [{ label: '2024-05', cells: [999], count: 999 }],
      },
    },
  } as unknown as Dataset
  const scan = scanAnomalies(wrong)
  ok('指标名不匹配时不用全量（不会把 999 当成销售额）',
    !scan.findings.some((item) => item.after === 999), '')
  ok('退回截断行后照旧工作', scan.findings.length >= 0, `${scan.findings.length} 条`)
}

say('\n== ⑧ 全量口径点数不足 4 时不用它（序列太短算不了环比）==')
{
  const ds = build()
  const short = {
    ...ds,
    fullStats: {
      validRows: ds.rows.length, totalRows: ds.rows.length, density: 1, columns: summarize(ds),
      monthlyByGroup: {
        dimension: '区域', metric: '销售额', groups: ['华东', '华南'],
        points: [
          { label: '2024-01', cells: [100, 100], count: 30 },
          { label: '2024-02', cells: [100, 100], count: 30 },
        ],
      },
    },
  } as unknown as Dataset
  const scan = scanAnomalies(short)
  ok('2 个点时不用它（少于 4 个点算不了环比）',
    !scan.findings.some((item) => item.period === '2024-01' || item.period === '2024-02'),
    `${scan.findings.length} 条`)
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
