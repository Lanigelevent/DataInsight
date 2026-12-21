/* =============================================================================
 * 同比（YoY）：把「环比 +193%」还原成「其实只是季节性」
 *
 * 为什么需要：本工程的异常检测与趋势判断此前**只有环比**（这个月比上个月）。
 * 而环比在有季节性的业务上会系统性地误判——零售的 12 月比 11 月涨四成是
 * 圣诞季，旅游的 7 月比 6 月翻倍是暑期，海冰面积每年 9 月最小、3 月最大。
 *
 * **一个被实测修正的预设**：我原以为 superstore 的 2015-09 环比 +193% 是
 * 季节性（年度高峰）。算完同比发现不是——那个月同比 +103%，去年同期同样
 * 大涨，它是**真增长**，报出来是对的。真正该被同比降级的是 seaice：
 * 2010-11 环比 +33% 而同比 −2%，那是融冻周期的固定形状，年年如此。
 * 所以本模块的价值不是"少报几个异常"，而是**把该报的与不该报的分开**。
 *
 * 这正是行业里 Data Agent 与"只看环比"的分界：Tableau Pulse 的洞察流会区分
 * 「季节性波动」与「真实变化」，FineBI 的同比口径是经营分析报告的默认第一行。
 * 本模块补的是工程里缺的那一问：**这个变化去年也发生过吗？**
 *
 * 三条设计纪律：
 *
 *   a) **同比只在能比的时候才算**。需要"去年同月"真实存在（数据跨 ≥13 个月），
 *      且两期样本量都够（与 anomaly-scan 的 periodRowFloor 同一口径）。
 *      缺月时不算——拿 3 月比去年 3 月缺了一个月，那个"同比"是假的。
 *
 *   b) **同比不替代环比，是并排给**。环比回答"最近发生了什么"，
 *      同比回答"这和过去比正常吗"。两个问题的答案指向不同动作：
 *      环比大涨 + 同比持平 = 季节性，不用管；
 *      环比大涨 + 同比也大涨 = 真的在增长，要写进结论。
 *      所以本模块同时输出两个数，不合成一个"调整后增长"。
 *
 *   c) **确定性**。同一个 dataset 两次调用逐字相同（无随机、无时钟、无模型）。
 * ========================================================================== */

import type { Dataset } from './dataset'
import { parseNumber } from './csv'
import { looksLikeIdColumn } from './dataset'

/** 一个可算同比的月份 */
export interface YoYPoint {
  /** 当期（YYYY-MM） */
  month: string
  /** 去年同月（YYYY-MM）；数据里没有对应月份时为 undefined */
  lastYear: string | undefined
  /** 当期合计 */
  current: number
  /** 去年同月合计；不可比时为 undefined */
  previous: number | undefined
  /** 同比变化率（0.35 = +35%）；不可比时为 undefined */
  change: number | undefined
  /** 当期环比变化率（0.35 = +35%）；第一期或前值为 0 时为 undefined */
  mom: number | undefined
  /** 上一期（序列里上一个存在的月）合计，环比的参照值；第一期为 undefined */
  previousMonth: number | undefined
  /** 当期行数 */
  count: number
  /** 去年同月行数；去年同月不存在时为 undefined，样本量不足时**仍有值** */
  lastYearCount: number | undefined
}

export interface YoYReport {
  /** 全部月度点（按月份升序），含不可比的 */
  points: YoYPoint[]
  /** 指标列名 */
  metric: string
  /** 日期列名 */
  dateColumn: string
  /** 可算同比的月份数（去年同月存在且两期样本量都够） */
  comparable: number
  /** 月度序列的总点数 */
  months: number
  /** 被单点判据认定为季节性的月份（见 isSeasonal）。
   *  **不是全局季节性指标**——那个试过三种算法都不可靠，已放弃 */
  seasonalMonths: string[]
}

/** 同比要求的最小间隔（月）。12 个月是定义，少于它比的是"同年早些时候" */
const YEAR_MONTHS = 12

/** 参与同比的最小行数。与 anomaly-scan 的 MONTHLY_CREDIBLE_MIN 同值——
 *  在这里重复而不是 import：那个常量是模块内私有的，而同比要在 brief、
 *  UI、测试三方独立 import，反向引私有常量会成环。 */
const MIN_ROWS = 20

/** 月份解析与月份回推复用 group-yoy 的那一份。
 *
 *  为什么必须复用：页面上「整体同比」与「分组同比」两个数字挨着显示，
 *  如果它们各自解析日期、各自挑日期列，就会出现「整体 −13.6%、
 *  而各组加权算出来是 −11%」这种对不上的情形——用户没有任何线索
 *  知道这两个数不是一回事。共用一份实现，对不上就不可能发生。
 *
 *  （group-yoy 只 import csv 与 dataset，不 import 本模块，所以不成环。） */
import { findMonthIndex, monthKey as monthOf, shiftMonth } from './group-yoy'

const round2 = (value: number): number => Math.round(value * 100) / 100

/**
 * 算一份数据的同比。
 *
 * 找不到日期列或数值列时返回 undefined（调用方要能处理）。
 *
 * 维度选择与 anomaly-scan 一致：**只算主指标的合计**，不按维度分解。
 * 按维度算同比会让输出膨胀（8 个组 × 48 个月），而"这是不是季节性"
 * 这个问题在总量层面上就能回答。
 */
export function yearOverYear(dataset: Dataset): YoYReport | undefined {
  const dateIndex = findMonthIndex(dataset)
  const valueIndex = dataset.columns.findIndex((name, index) => {
    if (dataset.columnTypes[index] !== 'number') return false
    return !looksLikeIdColumn(name)
  })
  if (dateIndex < 0 || valueIndex < 0) return undefined

  const metric = dataset.columns[valueIndex]
  const dateColumn = dataset.columns[dateIndex]

  // 一次遍历：月度合计 + 行数
  const totals = new Map<string, { total: number; count: number }>()
  for (const row of dataset.rows) {
    const month = monthOf(row[dateIndex] ?? '')
    if (month === undefined) continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const bucket = totals.get(month) ?? { total: 0, count: 0 }
    bucket.total += value
    bucket.count += 1
    totals.set(month, bucket)
  }

  const sorted = [...totals.keys()].sort()
  const points: YoYPoint[] = []
  let comparable = 0

  sorted.forEach((month, index) => {
    const bucket = totals.get(month)!
    const lastYear = shiftMonth(month, -YEAR_MONTHS)
    const lastBucket = totals.get(lastYear)
    // 纪律 a：去年同月必须真实存在，且两期样本量都够
    const canCompare =
      lastBucket !== undefined && bucket.count >= MIN_ROWS && lastBucket.count >= MIN_ROWS

    // 环比：与序列里的上一个**月**比（缺月时是上一个存在的月，
    // 这与 anomaly-scan 的 series 一致——那里也是按存在的月排序后相邻比）
    const prev = index > 0 ? totals.get(sorted[index - 1]) : undefined
    const mom =
      prev !== undefined && prev.total !== 0
        ? round2((bucket.total - prev.total) / Math.abs(prev.total))
        : undefined

    const change =
      canCompare && lastBucket.total !== 0
        ? round2((bucket.total - lastBucket.total) / Math.abs(lastBucket.total))
        : undefined

    if (canCompare) comparable += 1

    points.push({
      month,
      lastYear: lastBucket === undefined ? undefined : lastYear,
      current: round2(bucket.total),
      previous: canCompare ? round2(lastBucket.total) : undefined,
      change,
      mom,
      previousMonth: prev === undefined ? undefined : round2(prev.total),
      count: bucket.count,
      // **不可比时也记行数**：去年同月存在但样本量不足时，调用方要能说清
      // "那个月只有 N 行"——那与"数据只覆盖一年"是两件事，处置方式不同
      lastYearCount: lastBucket?.count,
    })
  })

  return {
    points,
    metric,
    dateColumn,
    comparable,
    months: sorted.length,
    seasonalMonths: points.filter(isSeasonal).map((point) => point.month),
  }
}

/** 环比"大幅变化"的下限。低于它谈不上"这个月突然变了" */
const MOM_SIGNIFICANT = 0.3

/** 同比"温和"的上限。高于它说明去年也变了，不是季节性的年年如此 */
const YOY_MILD = 0.1

/**
 * 单点判据：这个月的环比变化，是不是**季节性**的？
 *
 * 三个条件同时满足才算：
 *   ① 环比大幅变化（≥30%）——否则谈不上"这个月突然变了"
 *   ② 同比温和（<10%）——去年同期基本持平，说明这个变化不是趋势带来的
 *   ③ 两者**符号相反**——环比涨而同比跌（或反之），说明它在围绕某个
 *      稳定水平摆动，而不是在增长 / 衰退
 *
 * **为什么只做单点判据、不给全局"季节性强度"**：试过三个全局指标
 * （环比与同比反向的比例、历年环比方向一致性、去趋势后的分位一致性），
 * 在真实数据上全部不可靠——seaice 有 30 年下降趋势，局部去趋势去不掉，
 * 于是教科书级的季节性反而得分最低（0.17），而 superstore 那种主要是
 * 趋势的数据得分最高（0.33）。**可靠的全局季节分解是重量级算法，
 * 本工程不做**，所以只提供一个可解释的单点判据，宁少勿错。
 *
 * 实测：superstore 2015-09（环比 +193%、同比 +103%）不判季节性——它是
 * 真增长；seaice 2010-11（环比 +33%、同比 −2%）判季节性——那是融冻周期。
 */
export function isSeasonal(point: YoYPoint): boolean {
  if (point.mom === undefined || point.change === undefined) return false
  return (
    Math.abs(point.mom) >= MOM_SIGNIFICANT &&
    Math.abs(point.change) < YOY_MILD &&
    Math.sign(point.mom) !== Math.sign(point.change)
  )
}

/**
 * 一个月的同比结论，写成能直接进报告的一句话。
 *
 * 为什么单独一个函数：brief、异常卡、报告三处都要用同一套措辞，
 * 各写一份会出现"同比 +12%"与"同比增长 12 个百分点"混用——
 * 后者把比率说成了百分点，是**单位错误**，而读者看不出来。
 */
export function yoyPhrase(point: YoYPoint): string {
  if (point.change === undefined) return '没有可比的去年同月数据'
  const pct = (value: number): string => {
    const sign = value > 0 ? '+' : value < 0 ? '−' : ''
    return `${sign}${(Math.abs(value) * 100).toFixed(1)}%`
  }
  const mom = point.mom === undefined ? '环比不可比' : `环比 ${pct(point.mom)}`
  return `同比 ${pct(point.change)}（${mom}）`
}
