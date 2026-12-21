/* =============================================================================
 * 维度交叉块：哪个格子大，和哪个格子"每一行更值钱"，不是同一件事
 *
 * 补的是第八个断线。`crossTabulate` 早算好了两个维度的交叉格子并接进了 brief，
 * 它的注释把理由写得很清楚：两个维度各自分组只能讲单维度的结论，而"哪个区域
 * 卖得多"和"哪个区域卖得好"往往不是同一批格子。
 *
 * 但 App 里只有单维度的分组对比卡——用户能看到"哪个区域大"，看不到"哪个区域
 * 既大又划算"，更看不到**这两个答案是不是同一批格子**。
 *
 * 呈现纪律：
 *
 *   a) **叫"行均"，不叫"客单价"**。count 是**行数**：一行在订单表里是一张订单
 *      里的一个商品，在监测表里是一个测点的一期。叫"客单价"是把行数当成了
 *      业务主体，用户会拿它去做定价决策——那是臆造。
 *
 *   b) **「行数最多」与「行均最高」的对比必须说出来**。是同一个格子时也要说
 *      （说明没有薄利多销型分化），否则读者不知道这次是"巧了"还是"没查"。
 *
 *   c) **行均旁边永远带行数**。脱离行数的行均不可信，而两者摆在一起，
 *      读者自己就能判断这个格子是"薄利多销"还是"少量大单"。
 * ========================================================================== */

import type { CrossTabReport } from '@/shared/lib/cross-tab'
import { formatCompact, formatFull } from './analysis-cards'

export function CrossTabBlock({
  report,
  onDrill,
}: {
  report: CrossTabReport | undefined
  /** 点某一行时下钻到第一个维度的那一格 */
  onDrill?: (label: string) => void
}) {
  // 一条格子都没有就不渲染：不留空块
  if (!report || report.cells.length === 0) return null

  const { cells, baseline, busiest, bestYield, metric, aColumn, bColumn } = report

  // 纪律 b：两个"最"是不是同一个格子，必须说出来
  const sameCell =
    busiest !== undefined &&
    bestYield !== undefined &&
    busiest.a === bestYield.a &&
    busiest.b === bestYield.b
  const conclusion = (() => {
    if (busiest === undefined || bestYield === undefined) return ''
    if (sameCell) {
      return `行数最多与行均最高是同一格（「${busiest.a} × ${busiest.b}」），这次没有"薄利多销"型的分化。`
    }
    return (
      `行数最多的是「${busiest.a} × ${busiest.b}」（${busiest.count} 行），` +
      `而行均最高的是「${bestYield.a} × ${bestYield.b}」（${bestYield.count} 行）——` +
      `大小和划算不是同一批格子。`
    )
  })()

  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-label text-muted-foreground">
        维度交叉（{aColumn} × {bColumn}，{metric} 合计，取行数最多的前 {cells.length} 格）
      </p>
      <ul className="mt-1.5 space-y-1">
        {cells.map((cell) => {
          const above = cell.yield >= baseline
          const row = (
            <>
              <span className="min-w-0 flex-1 truncate text-label text-surface-foreground">
                {cell.a} × {cell.b}
              </span>
              <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                {cell.count} 行
              </span>
              <span className="w-16 shrink-0 text-right text-label font-semibold tabular-nums text-surface-foreground">
                {formatCompact(cell.value)}
              </span>
              {/* 纪律 c：行均旁边永远带行数——脱离行数的行均不可信 */}
              <span
                className={
                  above
                    ? 'w-20 shrink-0 text-right text-caption tabular-nums text-success'
                    : 'w-20 shrink-0 text-right text-caption tabular-nums text-muted-foreground'
                }
              >
                行均 {formatCompact(cell.yield)}
              </span>
            </>
          )
          return (
            <li key={`${cell.a} ${cell.b}`}>
              {onDrill ? (
                <button
                  type="button"
                  onClick={() => onDrill(cell.a)}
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
      <p className="mt-1.5 text-caption tabular-nums text-muted-foreground">
        全体行均 {formatFull(baseline)}（{metric} 合计 ÷ {report.rows.toLocaleString('zh-CN')} 行；
        行均 = 格子合计 ÷ 格子行数，即<span className="text-surface-foreground">每行平均</span>）
      </p>
      {conclusion !== '' && (
        <p className="mt-1.5 text-caption leading-relaxed text-muted-foreground">
          <span className="text-surface-foreground">{conclusion}</span>
        </p>
      )}
    </div>
  )
}
