/* =============================================================================
 * 图表下钻：点一根柱子，看到这个分类的**明细与对比**
 *
 * 为什么单独一个模块：此前的分类对比只有一层——每根条一个合计。
 * 用户在手机上看到「华东 120 万、华南 80 万」，接下来想问的三件事
 * （华东是多少笔凑出来的？华东内部哪个子类占大头？华东的客单价比全体高吗）
 * **一件都答不了**，只能退出 App 自己去 Excel 里筛。
 *
 * 行业选型三标准里「可视化与交互」明确要求钻取联动；移动端的分层范式是
 * 「指标卡 → 关键图 → 点击下钻明细」（九数云 / SmartBI 的口径），
 * 第三层在本工程完全空缺——这个模块补的就是它。
 *
 * 三条纪律与 anomaly-scan 一致：
 *   a) **纯函数、确定性**：同一份数据两次下钻结果逐字相同，测试可逐字段断言
 *   b) **每个数字能回到原始行**：rows 带原始行号，evidenceRows 供核对
 *   c) **不给平均数陷阱**：单均必须与全体单均并列给。只给组内均值时，
 *     用户会以为"这组更好"——而组内均值高可能只是因为样本少
 * ========================================================================== */

import type { Dataset } from './dataset'
import { parseNumber } from './csv'
import { looksLikeIdColumn, summarize } from './dataset'

/** 下钻出的明细行 */
export interface DrillDownRow {
  /** 原始行号（数据行，不含表头，从 1 计）——"这个结论能回到原始行"的凭据 */
  row: number
  /** 该行的全部单元格（按 dataset.columns 顺序） */
  cells: string[]
}

/** 第二维度上的分布 */
export interface DrillDownCross {
  /** 第二维度的列名 */
  dimension: string
  items: { label: string; value: number; share: number }[]
}

export interface DrillDown {
  /** 被下钻的分类值 */
  group: string
  groupColumn: string
  metric: string
  /** 求和模式：该组合计；平均模式：该组单均（此时 total 无意义，用 mean） */
  mode: 'sum' | 'avg'
  total: number
  count: number
  mean: number
  /** 占全体比例（0–1）；平均模式不适用 → NaN（UI 不印错的百分比） */
  share: number
  overall: { total: number; count: number; mean: number }
  /** 该组单均 ÷ 全体单均。>1 = 该组笔均更高 */
  meanRatio: number
  crosses: DrillDownCross[]
  rows: DrillDownRow[]
  evidenceRows: number[]
}

/** 最多展开几个第二维度。两个是手机上能读的上限，第三个要滚动才看见 */
const CROSS_LIMIT = 2
/** 最多给多少行明细。再多就该让用户去看原始数据预览，而不是在这个弹层里翻 */
const ROW_LIMIT = 20

/**
 * 下钻一个分类。
 *
 * `groupIndex` / `valueIndex` 为 -1 时返回 undefined（没有分组列或数值列）。
 * `group` 不存在于该列时同样返回 undefined——调用方要能处理"点了个空组"。
 */
export function drillDown(
  dataset: Dataset,
  groupIndex: number,
  valueIndex: number,
  group: string,
  mode: 'sum' | 'avg' = 'sum',
): DrillDown | undefined {
  if (groupIndex < 0 || valueIndex < 0) return undefined
  if (groupIndex >= dataset.columns.length || valueIndex >= dataset.columns.length) return undefined

  const groupColumn = dataset.columns[groupIndex]
  const metric = dataset.columns[valueIndex]

  let groupTotal = 0
  let groupCount = 0
  let overallTotal = 0
  let overallCount = 0
  /** 该组命中的原始行号 */
  const hitRows: number[] = []
  /** 第二维度的值 → 该组在此维度上的合计 */
  const crossBuckets = new Map<number, Map<string, number>>()

  const dateIndex = dataset.columns.findIndex((_name, index) => {
    if (dataset.columnTypes[index] !== 'text') return false
    return dataset.rows.some((row) => monthOf(row[index] ?? '') !== undefined)
  })
  // 第二维度：除分组列 / 时间列 / 指标列外，基数 2–24 的文本列。
  // 上限比 pickDefaultColumns 宽——下钻要的是"这个组内部还能怎么拆"，
  // 32 个监测点也有意义。ID 列排除（它没有分组含义）。
  const stats = summarize(dataset)
  const crossIndexes = dataset.columns
    .map((name, index) => ({ name, index }))
    .filter(({ name, index }) => {
      if (index === groupIndex || index === dateIndex || index === valueIndex) return false
      if (dataset.columnTypes[index] !== 'text') return false
      if (looksLikeIdColumn(name)) return false
      const distinct = stats.find((stat) => stat.name === name)?.distinct ?? 0
      return distinct >= 2 && distinct <= 24
    })
    .slice(0, CROSS_LIMIT)
    .map((item) => item.index)

  for (let r = 0; r < dataset.rows.length; r += 1) {
    const value = parseNumber(dataset.rows[r][valueIndex] ?? '')
    if (value === undefined) continue
    overallTotal += value
    overallCount += 1
    if ((dataset.rows[r][groupIndex] ?? '').trim() !== group) continue
    groupTotal += value
    groupCount += 1
    if (hitRows.length < ROW_LIMIT) hitRows.push(r + 1)
    for (const index of crossIndexes) {
      const label = (dataset.rows[r][index] ?? '').trim()
      if (label === '') continue
      const buckets = crossBuckets.get(index) ?? new Map<string, number>()
      buckets.set(label, (buckets.get(label) ?? 0) + value)
      crossBuckets.set(index, buckets)
    }
  }

  // 组不存在：一个值都没有。返回 undefined 而不是空对象——
  // 空对象会让 UI 显示"合计 0"，那是把"没有这组"说成"这组是 0"
  if (groupCount === 0) return undefined

  const round2 = (value: number): number => Math.round(value * 100) / 100
  const groupMean = groupTotal / groupCount
  const overallMean = overallCount === 0 ? 0 : overallTotal / overallCount

  const crosses: DrillDownCross[] = crossIndexes.map((index) => {
    const buckets = crossBuckets.get(index) ?? new Map<string, number>()
    const sum = [...buckets.values()].reduce((total, value) => total + value, 0)
    return {
      dimension: dataset.columns[index],
      items: [...buckets.entries()]
        .map(([label, value]) => ({
          label,
          value: round2(value),
          // 占比的分母是**该组合计**，不是全体——用户看的是"华东内部谁占大头"
          share: sum === 0 ? 0 : value / sum,
        }))
        .sort((a, b) => b.value - a.value),
    }
  })

  return {
    group,
    groupColumn,
    metric,
    mode,
    total: round2(groupTotal),
    count: groupCount,
    mean: round2(groupMean),
    // 平均模式下**占比无意义**：两组单均之比不是占比（"华东笔均 192、
    // 占全体 63.9%"是错的——192 与全体笔均 150 之间没有占比关系）。
    // 给 NaN 让调用方不得不判一次，而不是印一个看起来像结论的错数。
    share:
      mode === 'avg' || overallTotal === 0 ? Number.NaN : groupTotal / overallTotal,
    overall: { total: round2(overallTotal), count: overallCount, mean: round2(overallMean) },
    meanRatio: overallMean === 0 ? Number.NaN : groupMean / overallMean,
    crosses,
    rows: hitRows.map((row) => ({
      row,
      cells: dataset.rows[row - 1].slice(0, dataset.columns.length),
    })),
    evidenceRows: hitRows,
  }
}

/** 月份解析：与 anomaly-scan 同源（认 `2017-11`、`2017/11/8` 与美式 `11/8/2017`）。
 *  复制而不 import：anomaly-scan 没有导出它，而为一个 12 行的解析函数
 *  打开那个模块的公开面不值当。改动时两处一起改。 */
function monthOf(raw: string): string | undefined {
  const text = raw.trim()
  if (text === '') return undefined
  const iso = /^((?:19|20)\d{2})[-/.年](\d{1,2})/.exec(text)
  if (iso) {
    const mon = Number(iso[2])
    if (mon >= 1 && mon <= 12) return `${iso[1]}-${String(mon).padStart(2, '0')}`
  }
  const us = /^(\d{1,2})[-/](\d{1,2})[-/]((?:19|20)\d{2})/.exec(text)
  if (us) {
    const mon = Number(us[1])
    if (mon >= 1 && mon <= 12) return `${us[3]}-${String(mon).padStart(2, '0')}`
  }
  return undefined
}
