/* =============================================================================
 * 分组同比块：整体在涨，但哪个组在跌？
 *
 * 补的是 UI 上的第二个断线。此前页面上有两个各自为政的东西：
 *
 *   · 分组对比卡给的是**全期合计**，答不了「这个组最近怎么样」；
 *   · 同比块（YoYBlock）给的是**整体**同比，答不了「是谁拖累的」。
 *
 * 而这两问的答案拼起来才指向动作。superstore 的 2018-12 是最直白的例子：
 * 整体同比 −13.6%，看着像全面下滑；可 Consumer +1.9%、Home Office +7.7%
 * 都在涨，跌的是 Corporate（−42.3%，占 24.5%）。不拆开看就会去查整体。
 *
 * 三条呈现纪律：
 *
 *   a) **不合成「剔除 X 后的增长」**。那是一个业务上不存在的指标，
 *      而且它会把「整体 −13.6%」这个真实事实从屏幕上抹掉。
 *      整体与各组并排给，读者自己判断。
 *
 *   b) **「拖累」是相对的**。判据是落后整体 ≥5 个百分点，不是同比为负。
 *      整体 −20% 时某组 −8% 是强于整体，标成拖累就是错的。
 *
 *   c) **行数少于 3 行的组要标注**。一两条记录的同比是噪声，不能和
 *      上百行的组摆在同一行里看着一样可信。
 * ========================================================================== */

import { MIN_ROWS_FOR_CHANGE, type GroupYoYReport } from '@/shared/lib/group-yoy'
import { cn } from '@/shared/lib/cn'

const pct = (ratio: number): string => `${(Math.abs(ratio) * 100).toFixed(1)}%`

export function GroupYoYBlock({
  report,
  onDrill,
}: {
  report: GroupYoYReport | undefined
  /** 点组名时下钻到这一组；不传则整行不可点 */
  onDrill?: (label: string) => void
}) {
  // 一条都列不出来就不渲染：不留空块（与 YoYBlock 同一条纪律）
  if (!report || report.points.length === 0) return null

  const { points, period, previousPeriod, overall, metric, dimension } = report
  // 只说**列出来的**组里谁拖累。未列出的组报了名字却给不了数字，是吊胃口
  const shownLaggards = points.filter((point) => report.laggards.includes(point.label))
  const hiddenLaggards = report.laggards.length - shownLaggards.length

  const conclusion = (() => {
    if (overall === undefined) return ''
    if (shownLaggards.length === 0) {
      // **不说"都强于整体"**：整体 −14% 时某组 −17% 是**弱于**整体，
      // 只是差距没到 5 个百分点。说"强于"是把没到阈值说成方向相反。
      // 把阈值写进句子，读者才知道判据是什么。
      return `列出的 ${points.length} 个组与整体的差距都在 5 个百分点以内，没有哪个组单独拖累整体。`
    }
    const names = shownLaggards.map((point) => `「${point.label}」`).join('、')
    const tail = hiddenLaggards > 0 ? `（另有 ${hiddenLaggards} 个组也落后整体，未列出）` : ''
    return `拖累整体的是 ${names}${tail}`
  })()

  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-label text-muted-foreground">
        分组同比（{metric}，按{dimension}；{period} vs 去年同月 {previousPeriod}）
      </p>

      {overall !== undefined && (
        <p className="mt-1 text-caption text-muted-foreground">
          整体{' '}
          <span
            className={cn(
              'font-semibold tabular-nums',
              overall >= 0 ? 'text-success' : 'text-danger',
            )}
          >
            {overall >= 0 ? '+' : '−'}
            {pct(overall)}
          </span>
        </p>
      )}

      <ul className="mt-1.5 space-y-1">
        {points.map((point) => {
          const change = point.change
          const thin = point.rows < MIN_ROWS_FOR_CHANGE
          const row = (
            <>
              <span className="min-w-0 flex-1 truncate text-label text-surface-foreground">
                {point.label}
                {thin && (
                  <span className="ml-1 text-caption text-muted-foreground">
                    （{point.rows} 行，样本少）
                  </span>
                )}
              </span>
              <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                占 {(point.share * 100).toFixed(1)}%
              </span>
              <span
                className={cn(
                  'w-16 shrink-0 text-right text-label font-semibold tabular-nums',
                  change === undefined
                    ? 'text-muted-foreground'
                    : change >= 0
                      ? 'text-success'
                      : 'text-danger',
                )}
              >
                {change === undefined ? '—' : `${change >= 0 ? '+' : '−'}${pct(change)}`}
              </span>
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

      {conclusion !== '' && (
        <p className="mt-2 text-caption leading-relaxed text-muted-foreground">
          <span className="text-surface-foreground">{conclusion}</span>
          去年同期为 {previousPeriod} 的同一列合计；占比是 {period} 占全体的比例。
        </p>
      )}
    </div>
  )
}
