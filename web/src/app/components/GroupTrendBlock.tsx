/* =============================================================================
 * 分组走势块：这个组是长期如此，还是某一段时间变差？
 *
 * 补的是第九个断线，也是第一个**深度**类。分组同比块答的是「最近一期 vs
 * 去年同期」——一个点；而这个块答的是一条线：**哪一组在哪一段时间整体偏离
 * 了它自己的常态**。
 *
 * 这正是我报告第 9 章列进「答不了的问题」那一条，而实测证明它答得了：
 * superstore 的 Furniture 在 2018-01 起连续 4 期低于自身基线 30%，
 * 2018-12 又反弹至 +71%——「某一段时间变差」；
 * 而 Office Supplies 全程无连续走弱——「一直如此」。
 * 一个合计数字把这两种情形压成同一个「Furniture 利润低」，那是失真。
 *
 * 呈现纪律：
 *
 *   a) **单期偏离不解读方向，只解读连续段**。单期大幅偏离很可能是季节性
 *      （圣诞季、暑期）——实测 superstore 三个 Segment 的 2018-12 全部
 *      高于自身基线 40% 以上，那是 12 月，不是"变好"。
 *      而**连续 k 期同向偏离不是季节性**：季节性是一期一期来回摆的。
 *
 *   b) **口径必须写在标题旁**：基线是前 12 个日历月、阈值 30%、
 *      至少连续 3 期。三个数不说清，读者无法判断"偏离"有多夸张。
 *
 *   c) **不足 13 期的组也要列出来**（只说"期数不够，无从判断"），
 *      不偷偷藏掉——藏掉会让人以为这个组没有走势，而事实是数据不够。
 * ========================================================================== */

import type { GroupTrendReport } from '@/shared/lib/group-trend'
import { formatCompact } from './analysis-cards'

export function GroupTrendBlock({
  report,
  onDrill,
}: {
  report: GroupTrendReport | undefined
  /** 点组名时下钻到这一组 */
  onDrill?: (label: string) => void
}) {
  if (!report || report.points.length === 0) return null

  const { points, metric, dimension, window: baseWindow, threshold } = report
  const runs = points.filter((point) => point.run !== undefined)

  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-label text-muted-foreground">
        分组走势（{metric}，按{dimension}；本月 vs 前 {baseWindow} 个日历月的自身基线）
      </p>
      <ul className="mt-1.5 space-y-1">
        {points.map((point) => {
          const row = (
            <>
              <span className="min-w-0 flex-1 truncate text-label text-surface-foreground">
                {point.label}
              </span>
              {point.deviation === undefined || point.lastMonth === undefined ? (
                // 纪律 c：期数不够的组也列出来，说清为什么没有数
                <span className="shrink-0 text-caption text-muted-foreground">
                  {point.periods} 期，不足 {baseWindow + 1} 期无从判断
                </span>
              ) : (
                <>
                  <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                    {point.lastMonth} {formatCompact(point.lastValue ?? 0)}
                  </span>
                  <span className="w-16 shrink-0 text-right text-label font-semibold tabular-nums text-surface-foreground">
                    {point.deviation >= 0 ? '+' : '−'}
                    {Math.abs(point.deviation * 100).toFixed(0)}%
                  </span>
                </>
              )}
            </>
          )
          return (
            <li key={point.label}>
              {onDrill ? (
                <button
                  type="button"
                  onClick={() => onDrill(point.label)}
                  className="flex min-h-[44px] w-full items-baseline gap-2 px-2 py-1 text-left"
                >
                  {row}
                </button>
              ) : (
                <div className="flex items-baseline gap-2 px-2 py-1">{row}</div>
              )}
            </li>
          )
        })}
      </ul>

      {/* 纪律 a：连续段才是结论，单期不是 */}
      {runs.length > 0 && (
        <ul className="mt-2 space-y-1">
          {runs.map((point) => {
            const run = point.run!
            const below = run.direction === 'below'
            return (
              <li key={point.label} className="text-caption leading-relaxed text-muted-foreground">
                <span className={below ? 'text-danger' : 'text-success'}>
                  {point.label} 从 {run.start} 起连续 {run.months} 期
                  {below ? '低于' : '高于'}自身基线 {(run.deviation * 100).toFixed(0)}%
                </span>
                （至 {run.end}）
                {below ? '——是一段时间的走弱，不是单月波动' : '——是一段时间的超常，不是单月波动'}
              </li>
            )
          })}
        </ul>
      )}

      {runs.length === 0 && (
        <p className="mt-2 text-caption leading-relaxed text-muted-foreground">
          <span className="text-surface-foreground">
            列出的 {points.length} 个组都没有连续 {Math.round(threshold * 100)}% 以上的偏离段
          </span>
          （不足 {baseWindow + 1} 期的组无从判断）。单期的大幅变化更可能是季节性，
          要看是不是年年如此，往上看同比。
        </p>
      )}

      <p className="mt-1.5 text-caption text-muted-foreground">
        基线 = 前 {baseWindow} 个日历月的均值（缺月的日历月跳过）；偏离 =（本月 − 基线）÷ |基线|；
        连续段需 ≥3 期同向且偏离 ≥{Math.round(threshold * 100)}%
      </p>
    </div>
  )
}
