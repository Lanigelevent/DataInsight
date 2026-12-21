/* =============================================================================
 * 同比块：把「环比 +193%」还原成「其实只是季节性」
 *
 * 为什么单独一个组件：同比（yoy.ts）此前只接进了 brief——也就是只有生成
 * 报告时模型才看得见。**用户在自己的 App 里完全看不到同比**，而他问的
 * 恰恰是"这和去年比怎么样"。算出来了但不给人看，等于没做。
 *
 * 三条呈现纪律：
 *
 *   a) **只列最近两个可比的月份**。12 个月全列就回到了平铺，而用户想知道的
 *      是"现在和去年比如何"，不是翻阅一份同比年表。
 *
 *   b) **环比同比并排给，不合成一个"调整后增长"**。环比回答"最近发生了什么"，
 *      同比回答"这和过去比正常吗"——两个问题的答案指向不同动作。
 *      合成一个数会臆造出一个业务上不存在的指标。
 *
 *      **这一条曾经只写没做**：`YoYPoint.mom` 一直算着，但组件只渲染了
 *      同比，环比那一格根本没上屏。纪律写的是"并排给"，实现给的是"只给一半"。
 *      本轮补上，并把环比的参照值（上一期合计）也一起显示——
 *      一个孤零零的「环比 −29.2%」读者无法判断它算的对不对。
 *
 *   c) **判定为季节性时必须说出来**。否则用户看到"环比 +33%、同比 −2%"
 *      会以为数据有问题，而那是年年如此的固定形状（海冰、圣诞季、年终奖）。
 * ========================================================================== */

import { useMemo } from 'react'

import { isSeasonal, type YoYReport } from '@/shared/lib/yoy'
import { cn } from '@/shared/lib/cn'
import { formatCompact } from './analysis-cards'

export function YoYBlock({ report }: { report: YoYReport | undefined }) {
  // 最近两个**可比**的月份，新的在前
  const recent = useMemo(
    () => (report?.points ?? []).filter((point) => point.change !== undefined).slice(-2).reverse(),
    [report],
  )

  // 一条都可比就不渲染：**不留一个空块**。空块会让人以为同比功能坏了
  if (recent.length === 0) return null

  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-label text-muted-foreground">
        同比（{report?.metric ?? ''}，vs 去年同月）
      </p>
      <ul className="mt-1.5 space-y-2">
        {recent.map((point) => {
          const change = point.change ?? 0
          const mom = point.mom
          const momUp = (mom ?? 0) > 0
          return (
            <li key={point.month}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="shrink-0 text-label tabular-nums text-surface-foreground">
                  {point.month}
                </span>
                <span className="min-w-0 flex-1 truncate text-right text-caption tabular-nums text-muted-foreground">
                  {formatCompact(point.current)}
                </span>
                <span
                  className={cn(
                    'w-16 shrink-0 text-right text-label font-semibold tabular-nums',
                    change > 0 ? 'text-success' : 'text-danger',
                  )}
                >
                  {change > 0 ? '+' : '−'}
                  {Math.abs(change * 100).toFixed(1)}%
                </span>
              </div>
              {/* 纪律 b：环比与同比**并排给**，各带自己的参照值。
                  参照值必须给——一个孤零零的「环比 −29.2%」读者无法判断它算得对不对 */}
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-caption tabular-nums">
                <span className="text-muted-foreground">
                  环比{' '}
                  {mom === undefined ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <span className={momUp ? 'text-success' : 'text-danger'}>
                      {momUp ? '+' : '−'}
                      {Math.abs(mom * 100).toFixed(1)}%
                    </span>
                  )}
                  {point.previousMonth !== undefined && `（上月 ${formatCompact(point.previousMonth)}）`}
                </span>
                <span className="text-muted-foreground">
                  同比{' '}
                  <span className={change > 0 ? 'text-success' : 'text-danger'}>
                    {change > 0 ? '+' : '−'}
                    {Math.abs(change * 100).toFixed(1)}%
                  </span>
                  {point.previous !== undefined && `（去年同月 ${formatCompact(point.previous)}）`}
                </span>
              </div>
            </li>
          )
        })}
      </ul>
      {recent.some((point) => isSeasonal(point)) && (
        <p className="mt-2 text-caption leading-relaxed text-muted-foreground">
          这几期的环比大幅变化在去年同期也出现（同比基本持平），
          <span className="text-surface-foreground">很可能是季节性波动</span>
          ，不必当异常处理。
        </p>
      )}
    </div>
  )
}
