/* =============================================================================
 * 分组同比：整体在涨，但哪个组在跌？
 *
 * 为什么单独一个模块：UI 上原本有两个各自为政的东西——
 *
 *   · 分组对比卡（BarChart）给的是**全期合计**，答不了「这个组最近怎么样」；
 *   · 同比块（YoYBlock）给的是**整体**同比，答不了「是谁拖累的」。
 *
 * 而这两问的答案拼起来才指向动作：「整体同比 +5%，但 Tables 同比 −18%、
 * 占 31%」——该查的是 Tables，不是整体。
 *
 * 实测第 9 章自己把这条列进了「答不了的问题」：
 *   「Furniture 是长期如此还是某一段时间变差？本章的合计是全期的，
 *    没有时间维度。若它是某一年变差的，处置方式完全不同。」
 * 本章补的正是「分组 × 时间」这一层在 UI 上的缺口。
 *
 * 三条纪律：
 *
 *   a) **按月份字符串对齐，不按数组位置**。某组在中间月份可能一行都没有
 *      （实测 superstore 的 Machines 只有 39 期，而 Consumer 有 48 期），
 *      按 `months[length - 13]` 取「去年同期」会取到错的月份——而且不报错，
 *      只是数字对不上。所以走 `shiftMonth(last, -12)` 回推，再查 Map。
 *
 *   b) **「拖累」是相对的，不是绝对的**。判据是「落后整体 ≥5 个百分点」，
 *      不是「同比为负」。整体同比 −20% 时某组 −8% 是**强于**整体，
 *      说它拖累就是错的。
 *
 *   c) **带行数**。最近一期只有一两行的组，同比数字是噪声。行数随结果一起
 *      出去，让读的人自己判断，不在这里偷偷过滤——过滤了就等于隐瞒存在。
 * ========================================================================== */

import { parseNumber } from './csv'
import type { Dataset } from './dataset'

/** 一个组在「最近一期 vs 去年同期」上的表现 */
export interface GroupYoYPoint {
  label: string
  /** 最近一期合计 */
  current: number
  /** 去年同期合计 */
  previous: number
  /** 同比；去年同期为 0 / 不存在时为 undefined */
  change: number | undefined
  /** 最近一期占全体的比例（0–1） */
  share: number
  /** 最近一期的行数：太少则同比是噪声 */
  rows: number
}

export interface GroupYoYReport {
  metric: string
  dimension: string
  /** 最近一期，`YYYY-MM` */
  period: string
  /** 去年同期，`YYYY-MM` */
  previousPeriod: string
  /** 全体（不分组）同比，作对照基准 */
  overall: number | undefined
  /** 按最近一期体量排序的前 N 个组 */
  points: GroupYoYPoint[]
  /** 落后整体 ≥ 5 个百分点的组名——「拖累项」 */
  laggards: string[]
}

/** 落后整体多少个百分点才算「拖累」。
 *  5pp 是下限：低于它时分组的同比差异更可能是抽样噪声而不是结构差异 */
export const LAGGARD_GAP = 0.05

/** 默认只取前 3 个组：手机上读得下，且体量前三已经覆盖主要结构 */
export const GROUP_YOY_LIMIT = 3

/** 最近一期行数少于此值的组，同比数字标注为不可信 */
export const MIN_ROWS_FOR_CHANGE = 3

/**
 * 月份键解析：认 `2017-11`、`2017/11/8` 与美式 `11/8/2017`（superstore 的
 * Order Date 就是最后一种）。
 *
 * **为什么在这里再写一份**：仓库里现在有四份同构实现（dataset-brief、
 * yoy.ts、anomaly-scan.ts、这里）。dataset-brief 那份不能 import——它已经
 * import 了 yoy.ts，而 yoy 要找日期列，绕回来就是环。抽一个公共
 * `month-key.ts` 是对的做法，但统一三处正则会改变边界行为，进而改动
 * `tests/baseline/brief-baseline.json` 的 150 份输出——拿契约基线换代码
 * 整洁，不值。要做得单独一轮，带基线 diff 一起验。
 *
 * 漏掉一种写法的后果是**静默的**：整段不出现，没有任何报错，只是这条
 * 再也答不了（实测过：只认 `\d{4}[-/]\d{1,2}` 时 superstore 整段为空）。
 */
export function monthKey(raw: string): string | undefined {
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

/** 把 `YYYY-MM` 回推 n 个月。只比字符串与算术，不用 Date——月份进位
 *  （`2024-01` 减一月必须落 `2023-12`）用毫秒算会被时区与月末天数带偏。 */
export function shiftMonth(month: string, delta: number): string {
  const match = /^((?:19|20)\d{2})-(\d{2})$/.exec(month)
  if (match === null) return month
  const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

/**
 * 找日期列：第一个**文本列**且存在能解析出月份的行。
 *
 * 判据与 `yoy.ts` 的 yearOverYear 一致——**必须一致**，否则页面上
 * 「整体同比」与「分组同比」会基于不同的日期列，两个数字对不上，
 * 而用户没有任何线索知道它们不是一回事。
 */
export function findMonthIndex(dataset: Dataset): number {
  return dataset.columns.findIndex((_name, index) => {
    if (dataset.columnTypes[index] !== 'text') return false
    return dataset.rows.some((row) => monthKey(row[index] ?? '') !== undefined)
  })
}

/**
 * 分组同比。返回 undefined 的三种情形：没有日期列、没有可比的两期、
 * 一个组都取不到——**调用方据此不渲染**，不留一个空块。
 */
export function groupYearOverYear(
  dataset: Dataset,
  groupIndex: number,
  valueIndex: number,
  dateIndex: number,
  limit: number = GROUP_YOY_LIMIT,
): GroupYoYReport | undefined {
  if (groupIndex < 0 || valueIndex < 0 || dateIndex < 0) return undefined
  if (groupIndex >= dataset.columns.length) return undefined
  if (valueIndex >= dataset.columns.length) return undefined
  if (dateIndex >= dataset.columns.length) return undefined

  // 一次扫描同时攒下：全体月度合计、分组月度合计、月度行数
  const overallByMonth = new Map<string, number>()
  const groupByMonth = new Map<string, Map<string, number>>()
  const rowsByMonth = new Map<string, number>()
  const groupRowsByMonth = new Map<string, Map<string, number>>()

  for (const row of dataset.rows) {
    const key = monthKey(row[dateIndex] ?? '')
    if (key === undefined) continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const label = (row[groupIndex] ?? '').trim()
    if (label === '') continue

    overallByMonth.set(key, (overallByMonth.get(key) ?? 0) + value)
    rowsByMonth.set(key, (rowsByMonth.get(key) ?? 0) + 1)

    const byMonth = groupByMonth.get(label) ?? new Map<string, number>()
    byMonth.set(key, (byMonth.get(key) ?? 0) + value)
    groupByMonth.set(label, byMonth)

    const groupRows = groupRowsByMonth.get(label) ?? new Map<string, number>()
    groupRows.set(key, (groupRows.get(key) ?? 0) + 1)
    groupRowsByMonth.set(label, groupRows)
  }

  // 最近一期 = 全体的最后一个月。**不取「各组最后一个月的最大值」**：
  // 那样会把一个只在一月出现过的组拖进来，它没有去年同期可比，
  // 却会让整段因为「取到了更晚的月份」而对不上别的组。
  let period = ''
  for (const key of overallByMonth.keys()) if (key > period) period = key
  if (period === '') return undefined

  const previousPeriod = shiftMonth(period, -12)
  const previousTotal = overallByMonth.get(previousPeriod)
  const currentTotal = overallByMonth.get(period) ?? 0
  if (previousTotal === undefined || previousTotal === 0) return undefined

  // **同比一律 round2**：与 yoy.ts 的 yearOverYear 同一个精度。
  // 页面上「整体同比」与「分组同比」两个数挨着显示，一个用原始值
  // （−13.577%）一个用两位小数（−14%）会让人以为它们不是一回事。
  const round2 = (value: number): number => Math.round(value * 100) / 100
  const ratio = (current: number, previous: number): number | undefined =>
    previous === 0 ? undefined : round2((current - previous) / Math.abs(previous))
  const overall = ratio(currentTotal, previousTotal)

  const points: GroupYoYPoint[] = []
  for (const [label, byMonth] of groupByMonth) {
    const current = byMonth.get(period)
    const previous = byMonth.get(previousPeriod)
    // 两期都要有才可比：只有一期的组进不来，硬给它一个「从 0 增长」是造数据
    if (current === undefined || previous === undefined) continue
    points.push({
      label,
      current,
      previous,
      change: ratio(current, previous),
      share: currentTotal === 0 ? 0 : current / currentTotal,
      rows: groupRowsByMonth.get(label)?.get(period) ?? 0,
    })
  }
  if (points.length === 0) return undefined

  // 按最近一期体量排：读的人先看大头，且与分组对比卡的排序一致
  points.sort((a, b) => b.current - a.current)

  const overallChange = overall ?? 0
  // **行数门槛必须在这里执行，不能只在 UI 标注**。
  //
  // 这条纪律声明了很久（见 MIN_ROWS_FOR_CHANGE 的注释「同比数字标注为不可信」），
  // 但**常量从未被使用**：`ratio()` 不看行数、laggards 也不看。UI 那边老老实实
  // 按它做了「（1 行，样本少）」的标注，于是出现一句自相矛盾的话——
  // 同一行上面写着「Langley（1 行，样本少）」，下面的结论句却说
  // 「拖累整体的是「Langley」」。
  //
  // 实测复现（salary.csv，1994-12 vs 1993-12）：Langley 最近一期只有 1 行，
  // 算出 −5.0% 就进了拖累项。那 5% 是一个人的工资波动，不是结构差异。
  //
  // 处理方式：**change 保留、laggards 排除**。
  //  · change 保留是因为它是真算出来的数，UI 已经标了"样本少"——
  //    删掉它等于把已有信息也藏了
  //  · laggards 是**结论**，结论不能建立在 1 行样本上
  const laggards = points
    .filter(
      (point) =>
        point.change !== undefined &&
        point.rows >= MIN_ROWS_FOR_CHANGE &&
        point.change - overallChange <= -LAGGARD_GAP,
    )
    .map((point) => point.label)

  return {
    metric: dataset.columns[valueIndex],
    dimension: dataset.columns[groupIndex],
    period,
    previousPeriod,
    overall,
    points: points.slice(0, limit),
    laggards,
  }
}
