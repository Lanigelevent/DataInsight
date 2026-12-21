/* =============================================================================
 * 趋势极值行：折线画出来了，峰谷要指出来
 *
 * 补的是第六个断线。`buildDatasetBrief` 早就算好了「月度极值：峰值 X（占 N 个
 * 月合计的 P%）、谷值 Y；首月 → 末月，+Z%」，而它的注释把理由写得很清楚：
 * 不给的话只能从一长串月份里目测，**实测目测错过真实峰值月**。
 *
 * 但 UI 上只有一条折线——峰值在哪全靠眼睛找。48 个点的折线在手机上，
 * 峰值和次峰值差 3% 时根本分不出来。
 *
 * 一条纪律：**极值必须与折线同口径**。
 *
 * brief 的月度极值来自 `monthlySeries`（按月汇总主数值列），而折线来自
 * `buildSeries(xIndex, valueIndex)`（按用户选的 X 列聚合，重复值取均值）。
 * 两者在 X 列不是日期、或用户换了列时给出不同的峰谷。所以这里**不从 brief
 * 取数，从折线自己的 data 算**——用户看着折线，报出来的峰值必须是他眼前
 * 那条线的峰值，否则比不报更糟。
 *
 * 第二：极值基于**全部**数据点，不受「图中只显示前 N 个点」的显示截断影响。
 * 「峰值是哪一期」是数据事实，不该因为屏幕窄而变。截断时趋势卡已有提示。
 * ========================================================================== */

import type { SeriesPoint } from '@/shared/lib/dataset'
import { formatCompact } from './analysis-cards'

/** 少于 3 个点没有"趋势"可言：峰值就是全部点，报了等于没报 */
const MIN_POINTS = 3

const pct = (ratio: number, digits = 1): string => `${(ratio * 100).toFixed(digits)}%`

export function TrendExtremes({
  data,
  metric,
}: {
  /** 折线的全部数据点（不是截断后显示的那些） */
  data: SeriesPoint[]
  metric: string
}) {
  // 点太少 / 没有值时不渲染：不留一行没信息量的文字
  if (data.length < MIN_POINTS) return null
  const usable = data.filter((point) => Number.isFinite(point.y))
  if (usable.length < MIN_POINTS) return null

  const peak = usable.reduce((best, point) => (point.y > best.y ? point : best))
  const trough = usable.reduce((worst, point) => (point.y < worst.y ? point : worst))
  const total = usable.reduce((sum, point) => sum + point.y, 0)
  const first = usable[0]
  const last = usable[usable.length - 1]

  // 合计为 0 时占比无定义：不编一个百分比出来
  const share = total !== 0 ? `（占这 ${usable.length} 个点合计的 ${pct(peak.y / total)}）` : ''
  // 首点为 0 时变化率无定义：只给首尾值，不给百分比
  const change =
    first.y !== 0
      ? `${last.y >= first.y ? '+' : '−'}${pct(Math.abs((last.y - first.y) / first.y))}`
      : ''

  return (
    <div className="mt-2 border-t border-border pt-2">
      <p className="text-label text-muted-foreground">
        峰值 <span className="tabular-nums text-surface-foreground">{peak.x}</span>{' '}
        <span className="tabular-nums text-surface-foreground">{formatCompact(peak.y)}</span>
        {share !== '' && <span className="tabular-nums"> {share}</span>}
        {' ；谷值 '}
        <span className="tabular-nums text-surface-foreground">{trough.x}</span>{' '}
        <span className="tabular-nums text-surface-foreground">{formatCompact(trough.y)}</span>
      </p>
      <p className="mt-0.5 text-label tabular-nums text-muted-foreground">
        {metric}：首点 {first.x} {formatCompact(first.y)} → 末点 {last.x} {formatCompact(last.y)}
        {change !== '' && <span className="text-surface-foreground">，{change}</span>}
      </p>
    </div>
  )
}
