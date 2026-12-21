/* =============================================================================
 * 维度交叉 + 行均：哪个格子大，和哪个格子"每一行更值钱"，不是同一件事
 *
 * 补的是第八个断线。`crossTabulate` 早就算好了两个维度的交叉格子，
 * `buildDatasetBrief` 也把它写进了 brief（生成报告时模型看得见），
 * 它的注释把理由写得很清楚：
 *   两个维度各自分组只能讲单维度的结论，而"哪个区域卖得多"和
 *   "哪个区域卖得好"往往不是同一批格子。
 *
 * 但 App 里只有单维度的分组对比卡（BarChart）——用户能看到"哪个区域大"，
 * 看不到"哪个区域既大又划算"，更看不到**这两个答案是不是同一批格子**。
 *
 * 本模块在 crossTabulate 之上加一层：给每个格子算**行均**（合计 ÷ 行数），
 * 并分别指出「行数最多的格子」与「行均最高的格子」。当两者不是同一个时，
 * 那句对比本身就是结论；是同一个时也要说出来（说明没有薄利多销型分化）。
 *
 * 三条纪律：
 *
 *   a) **叫"行均"，不叫"客单价"**。count 是**行数**，不是订单数、不是客户数。
 *      一行在 superstore 里是一张订单里的一个商品，在监测表里是一个测点的一期。
 *      叫"客单价"是把行数当成了业务主体，那是臆造——用户会拿它去做定价决策。
 *
 *   b) **行数太少的格子不进"行均最高"**。一个只有 1 行的格子，行均等于它的
 *      合计，那是噪声不是洞察。门槛与 anomaly-scan 的月度可信行数同值量级。
 *      但它**仍然出现在格子里**（按 count 排序时它在就列），不隐瞒存在。
 *
 *   c) **一条格子都没有就不渲染**（返回 undefined）。
 * ========================================================================== */

import { parseNumber } from './csv'
import { looksLikeIdColumn } from './dataset'
import type { Dataset } from './dataset'

export interface CrossCellWithYield {
  a: string
  b: string
  /** 该格子的主指标合计 */
  value: number
  /** 该格子的行数 */
  count: number
  /** 行均 = value ÷ count */
  yield: number
}

export interface CrossTabReport {
  aColumn: string
  bColumn: string
  metric: string
  /** 按行数排序的前 N 个格子 */
  cells: CrossCellWithYield[]
  /** 全体行均（基准） */
  baseline: number
  /** 行数最多的格子 */
  busiest?: CrossCellWithYield
  /** 行均最高的格子（受 MIN_ROWS 约束） */
  bestYield?: CrossCellWithYield
  /** 参与统计的行数 */
  rows: number
}

/** 默认取前几个格子：手机上读得下，且行数前几位已覆盖主要结构 */
export const CROSS_TOP_N = 6

/** 竞争"行均最高"的最小行数。低于它的格子行均等于合计，是噪声不是洞察 */
export const MIN_ROWS_FOR_YIELD = 5

/** 第二维度的基数范围：2 个没有对比，24 个以上在手机上只是一列名词 */
const SECOND_DIM_MIN = 2
const SECOND_DIM_MAX = 24

/**
 * 挑第二个维度：主分组列之外的第一个「基数合适」的文本列。
 *
 * **为什么不复用 dataset-brief 的 pickExtraDimensions**：export 它会让这个
 * 模块（以及 import 它的 UI 组件）拖进整条 brief 依赖链——ai-insight、
 * report-styles、report-chapters 全都跟着进打包产物，只为挑一列。
 * 而这里的判据可以比它简单：brief 那套要按 tier 排序（品类优先于地区），
 * 这里只要"能对比"就行。抄一份小的，换一个小的包。
 */
export function pickSecondDimension(dataset: Dataset, aIndex: number): number {
  for (let index = 0; index < dataset.columns.length; index += 1) {
    if (index === aIndex) continue
    if (dataset.columnTypes[index] !== 'text') continue
    if (looksLikeIdColumn(dataset.columns[index])) continue
    const distinct = new Set<string>()
    for (const row of dataset.rows) {
      const label = (row[index] ?? '').trim()
      if (label !== '') distinct.add(label)
    }
    if (distinct.size >= SECOND_DIM_MIN && distinct.size <= SECOND_DIM_MAX) return index
  }
  return -1
}

/**
 * 维度交叉 + 行均。返回 undefined 的情形：任一列无效、挑不到第二维度、
 * 一个格子都没有、主指标一列都解析不出数字。
 */
export function crossTabulateWithYield(
  dataset: Dataset,
  aIndex: number,
  bIndex: number,
  valueIndex: number,
  topN: number = CROSS_TOP_N,
): CrossTabReport | undefined {
  if (aIndex < 0 || bIndex < 0 || valueIndex < 0) return undefined
  if (aIndex >= dataset.columns.length) return undefined
  if (bIndex >= dataset.columns.length) return undefined
  if (valueIndex >= dataset.columns.length) return undefined
  // 两维不能是同一列，也不能和指标列相同（否则"交叉"退化成单维度）
  if (aIndex === bIndex || aIndex === valueIndex || bIndex === valueIndex) return undefined

  // 格子用**嵌套 Map 查找 + 一个数组保序**，不用 `${a} ${b}` 拼一个扁平 key。
  //
  // 原来拼 key 用的是 NUL 字节（\x00）当分隔符——选它的理由是对的：
  // NUL 不可能出现在 CSV 的文本值里，比 `|` / `\t` 安全（维度值里带竖线
  // 是常见的，「华东|华北」会被劈成两个格子）。但它有个代价：**整个文件
  // 对 grep / sed / diff 变成 binary file matches**。实测 `grep -n export
  // src/shared/lib/cross-tab.ts` 输出 "binary file matches"，
  // 于是"全文搜一个词"会静默漏掉这个文件——为了一个分隔符，把文件
  // 从可搜索的工具链里摘了出去。
  //
  // 嵌套 Map 不需要分隔符：第一层按 a、第二层按 b，两个维度各自都是
  // 完整字符串，不存在"拼起来会撞"的问题。**order 数组是必须的**——
  // 只靠 [...byA.values()].flatMap() 拿到的顺序是"按 a 分组、组内按 b"，
  // 而原实现是"按 (a,b) 第一次出现的顺序"。cells 按 count 降序排，
  // count 相同的格子相对次序由 all 的顺序决定，换顺序就会改输出
  // （tests/baseline/analysis-baseline.json 会红）。
  type Cell = { a: string; b: string; total: number; count: number }
  const byA = new Map<string, Map<string, Cell>>()
  const order: Cell[] = []
  let totalValue = 0
  let totalRows = 0

  for (const row of dataset.rows) {
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const a = (row[aIndex] ?? '').trim() || '（空）'
    const b = (row[bIndex] ?? '').trim() || '（空）'
    let rowCells = byA.get(a)
    if (!rowCells) {
      rowCells = new Map()
      byA.set(a, rowCells)
    }
    let cell = rowCells.get(b)
    if (!cell) {
      cell = { a, b, total: 0, count: 0 }
      rowCells.set(b, cell)
      order.push(cell)
    }
    cell.total += value
    cell.count += 1
    totalValue += value
    totalRows += 1
  }
  if (order.length === 0) return undefined

  const all: CrossCellWithYield[] = order.map((cell) => ({
    a: cell.a,
    b: cell.b,
    value: cell.total,
    count: cell.count,
    yield: cell.count === 0 ? 0 : cell.total / cell.count,
  }))

  // 按行数排：读的人先看大头，与分组对比卡的排序一致
  const byCount = [...all].sort((x, y) => y.count - x.count)
  // 行均最高：**先过行数门槛再排**。不过门槛的话一个 1 行的格子永远第一
  const credible = all.filter((cell) => cell.count >= MIN_ROWS_FOR_YIELD)
  const byYield =
    credible.length > 0
      ? credible.reduce((best, cell) => (cell.yield > best.yield ? cell : best))
      : undefined

  return {
    aColumn: dataset.columns[aIndex],
    bColumn: dataset.columns[bIndex],
    metric: dataset.columns[valueIndex],
    cells: byCount.slice(0, topN),
    baseline: totalRows === 0 ? 0 : totalValue / totalRows,
    busiest: byCount[0],
    bestYield: byYield,
    rows: totalRows,
  }
}
