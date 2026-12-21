/* =============================================================================
 * 分组月度走势：这个组是长期如此，还是某一段时间变差？
 *
 * 补的是第九个断线，也是第一个**深度**类（不再是"算了没给人看"）。
 *
 * 现有的分组同比块答的是「最近一期 vs 去年同期」——一个点。而我自己的报告
 * 第 9 章把这个问题列进了「答不了的问题」：
 *   「Furniture 是长期如此还是某一段时间变差？本章的合计是全期的，
 *    没有时间维度。若它是某一年变差的，处置方式完全不同。」
 *
 * 实测（superstore，Category 维度，滚动 12 期基线）证明这个问题答得了，
 * 而且答案指向完全不同的动作：
 *
 *   Furniture    2018-01 起连续 4 期低于自身基线 30%，2018-12 反弹至 +71%
 *   Office Supplies  最近一期 +44%，全程无连续走弱
 *
 * 前者是「某一段时间变差」——该查那 4 个月发生了什么；后者是「一直如此」。
 * 一个合计数字把这两种情形压成同一个「Furniture 利润低」，那是失真。
 *
 * 三条纪律：
 *
 *   a) **基线是滚动 12 期，不是固定中位数**。中位数在有增长的数据上会让
 *      早期月份系统性偏低——实测那样会把"增长"误判成"前期一直差"。
 *      滚动基线把趋势自动吸收掉，剩下的才是偏离。
 *
 *   b) **按月份字符串回推取基线，不按数组位置**。某组在中间月份可能一行都
 *      没有（superstore 的 Machines 只有 39 期，Consumer 有 48 期），
 *      按 months[length-13] 取会取到错的月份，而且不报错。
 *      与 group-yoy 同一个坑、同一条纪律。
 *
 *   c) **只报连续段，不报单期；且只报"低于"那一侧**。单期大幅偏离很可能是
 *      季节性（圣诞季、暑期），而**连续 k 期同向偏离不是季节性**——季节性
 *      是一期一期来回摆的。这正是本模块与"环比异常检测"的分界：那边抓单期
 *      突变，这边抓持续漂移。
 *
 *      **为什么不报"高于"那一侧**：实测一开始报了，结果 dip 之后的基线被那几期
 *      低值拉低，恢复期全部变成正偏离，形成一段 9 期的伪"超常"段——那不是
 *      超常，是**从低谷回到常态**。而"哪一段变差"才指向动作（去查那几个月），
 *      "哪一段超常"的价值低且容易被恢复期伪造。
 * ========================================================================== */

import { monthKey, shiftMonth } from './group-yoy'
import { parseNumber } from './csv'
import type { Dataset } from './dataset'

/** 基线窗口（日历月）。12 个月 = 一个完整的年，季节性被均值吸收 */
export const BASELINE_WINDOW = 12

/** 基线至少要覆盖几个月。缺月太多的组，基线本身不可信 */
export const MIN_BASELINE_MONTHS = 6

/** 连续偏离阈值。低于它谈不上"这一段整体偏离」 */
export const RUN_THRESHOLD = 0.3

/** 连续几期才算「一段」。2 期太短，可能与单期突变分不开 */
export const MIN_RUN = 3

/** 默认只报前几个组：手机上读得下 */
export const GROUP_TREND_LIMIT = 3

export interface GroupTrendRun {
  /** 这段的起始月（YYYY-MM） */
  start: string
  /** 这段的结束月 */
  end: string
  /** 连续几期 */
  months: number
  /** 现在恒为 `below`（高于那一侧不报，见文件头纪律 c）。
   *  字段保留：若将来要报"超常"，判据要先解决"恢复期被误判"的问题 */
  direction: 'below'
  /** 这段的平均偏离幅度（正数） */
  deviation: number
}

export interface GroupTrendPoint {
  label: string
  /** 有数据的月份数 */
  periods: number
  /** 最近一期（YYYY-MM）；不足 13 期时为 undefined */
  lastMonth?: string
  /** 最近一期合计 */
  lastValue?: number
  /** 最近一期相对基线的偏离；基线段不足或基线的均值为 0 时为 undefined */
  deviation?: number
  /** 最长的一段连续偏离（同向、≥MIN_RUN 期） */
  run?: GroupTrendRun
}

export interface GroupTrendReport {
  metric: string
  dimension: string
  /** 基线窗口（日历月），写进 UI 让读者知道口径 */
  window: number
  /** 连续偏离阈值 */
  threshold: number
  points: GroupTrendPoint[]
}

/**
 * 分组月度走势。返回 undefined 的情形：任一列无效、日期列解析不出月份、
 * 一个组都取不到。**组数不够也返回报告**——短组仍列出来（只说"无从判断"），
 * 藏掉会让人以为这个组没有走势，而事实是数据不够。
 */
export function groupTrend(
  dataset: Dataset,
  groupIndex: number,
  valueIndex: number,
  dateIndex: number,
  limit: number = GROUP_TREND_LIMIT,
): GroupTrendReport | undefined {
  if (groupIndex < 0 || valueIndex < 0 || dateIndex < 0) return undefined
  if (groupIndex >= dataset.columns.length) return undefined
  if (valueIndex >= dataset.columns.length) return undefined
  if (dateIndex >= dataset.columns.length) return undefined

  // 一次扫描：每个组一份「月份 → 合计」
  const byGroup = new Map<string, Map<string, number>>()
  for (const row of dataset.rows) {
    const month = monthKey(row[dateIndex] ?? '')
    if (month === undefined) continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const label = (row[groupIndex] ?? '').trim()
    if (label === '') continue
    const byMonth = byGroup.get(label) ?? new Map<string, number>()
    byMonth.set(month, (byMonth.get(month) ?? 0) + value)
    byGroup.set(label, byMonth)
  }
  if (byGroup.size === 0) return undefined

  const points: GroupTrendPoint[] = []
  for (const [label, byMonth] of byGroup) {
    const months = [...byMonth.keys()].sort()
    const periods = months.length
    // 纪律 b：基线按**日历月**回推。某个日历月没数据就跳过它，
    // 因此均值可能只覆盖不足 12 个月——覆盖太少时基线不可信（见 MIN_BASELINE_MONTHS）
    const deviations: { month: string; value: number; base: number; dev: number }[] = []
    for (const month of months) {
      let sum = 0
      let covered = 0
      for (let back = 1; back <= BASELINE_WINDOW; back += 1) {
        const key = shiftMonth(month, -back)
        const value = byMonth.get(key)
        if (value === undefined) continue
        sum += value
        covered += 1
      }
      if (covered < MIN_BASELINE_MONTHS) continue
      const base = sum / covered
      if (base === 0) continue
      deviations.push({ month, value: byMonth.get(month)!, base, dev: (byMonth.get(month)! - base) / Math.abs(base) })
    }
    if (deviations.length === 0) {
      // 一期基线都算不出来：这个组仍然存在（不隐瞒），只是没有可报的走势
      points.push({ label, periods })
      continue
    }

    // 最长的一段**低于**基线的连续偏离（见文件头纪律 c：不报高于那一侧）
    let run: GroupTrendRun | undefined
    let runStart = -1
    const flush = (endIndex: number): void => {
      if (runStart < 0) return
      const length = endIndex - runStart + 1
      if (length < MIN_RUN) return
      const slice = deviations.slice(runStart, endIndex + 1)
      const deviation = slice.reduce((sum, item) => sum + Math.abs(item.dev), 0) / slice.length
      if (run === undefined || length > run.months) {
        run = {
          start: deviations[runStart].month,
          end: deviations[endIndex].month,
          months: length,
          direction: 'below',
          deviation,
        }
      }
    }
    deviations.forEach((item, index) => {
      // 只认「低于基线阈值」的期；其余（含高于）都截断当前段
      if (item.dev > -RUN_THRESHOLD) {
        flush(index - 1)
        runStart = -1
        return
      }
      if (runStart < 0) runStart = index
    })
    flush(deviations.length - 1)

    const last = deviations[deviations.length - 1]
    points.push({
      label,
      periods,
      lastMonth: last.month,
      lastValue: last.value,
      deviation: Math.round(last.dev * 100) / 100,
      run,
    })
  }
  if (points.length === 0) return undefined

  // 按体量排（最近一期合计）：读的人先看大头
  points.sort((a, b) => (b.lastValue ?? 0) - (a.lastValue ?? 0))

  return {
    metric: dataset.columns[valueIndex],
    dimension: dataset.columns[groupIndex],
    window: BASELINE_WINDOW,
    threshold: RUN_THRESHOLD,
    points: points.slice(0, limit),
  }
}
