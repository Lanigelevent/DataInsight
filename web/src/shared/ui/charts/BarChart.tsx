import { useEffect, useState } from 'react'

import { cn } from '@/shared/lib/cn'

export interface BarItem {
  label: string
  value: number
  /** 占合计比例（0–1），直接标注在数值旁 */
  share: number
}

/** 相邻两根条的生长间隔：条数多时也不会等太久 */
const STEP_MS = 40

/**
 * 横向条形图（分类对比）：单系列 → 无图例（标题即说明），每根条直接标注数值与占比
 * （dataviz 的 relief rule：浅色系列色对白底 <3:1 时以可见标签兜底）。
 *
 * 规格：条高 12px（≤24）、数据端 6px 圆角 / 基线端方角、条间留白由 space-y-2 给足（>2px surface gap）、
 * 轨道用 muted 底（同色系浅档）衬托最大值 100% 的比例关系。
 *
 * `onBarClick` 传了才可点：下钻的入口。不传时整行仍是 div——不给一个
 * 点了没反应的"假按钮"（那比不能点更糟：用户会以为 App 卡了）。
 * 可点时整行是 button，最小高度 44px 满足触摸目标；视觉上仍是一行条，
 * 不额外加边框或底色（图表不是控件，不该长得像按钮）。
 */
export function BarChart({
  data,
  format,
  emptyText = '没有可绘制的数据',
  onBarClick,
}: {
  data: BarItem[]
  format?: (value: number) => string
  emptyText?: string
  onBarClick?: (item: BarItem) => void
}) {
  if (data.length === 0) {
    return <p className="py-6 text-center text-caption text-muted-foreground">{emptyText}</p>
  }
  const max = Math.max(...data.map((item) => Math.abs(item.value)), 0)
  // 有负值就切到「中线两侧」的画法：账面上 -120 与 +120 等长，
  // 全向右画会让亏损和盈利看起来是同一件事。没有负值时保持原来的左对齐。
  const hasNegative = data.some((item) => item.value < 0)
  const text = format ?? ((value: number) => value.toLocaleString('zh-CN'))

  // 入场生长：挂载后从 0 宽过渡到目标宽度（切换列不重放——只有第一次进入页面时长一次）
  const [grown, setGrown] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setGrown(true))
    return () => cancelAnimationFrame(id)
  }, [])

  return (
    <div className="space-y-2">
      {data.map((item, barIndex) => {
        const percent = max === 0 ? 0 : Math.max(Math.round((Math.abs(item.value) / max) * 100), 1.5)
        const body = (
          <>
            <span
              className="w-16 shrink-0 truncate text-right text-caption text-muted-foreground"
              title={item.label}
            >
              {item.label}
            </span>
            <div className="relative h-3 flex-1 rounded-sm bg-muted">
              {hasNegative && (
                <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-border" />
              )}
              <div
                className={cn(
                  'chart-grow absolute inset-y-0 bg-series-1',
                  hasNegative && item.value < 0 ? 'rounded-l-sm' : 'rounded-r-sm',
                )}
                style={{
                  // 中线模式：条长减半（两侧各占一半轨道），负值贴中线向左长
                  ...(hasNegative
                    ? item.value < 0
                      ? { right: '50%' }
                      : { left: '50%' }
                    : { left: 0 }),
                  width: grown ? `${hasNegative ? percent / 2 : percent}%` : '0%',
                  transitionDelay: `${barIndex * STEP_MS}ms`,
                }}
              />
            </div>
            <span className="w-14 shrink-0 text-right text-caption font-medium tabular-nums text-surface-foreground">
              {text(item.value)}
            </span>
            <span className="w-9 shrink-0 text-right text-caption tabular-nums text-muted-foreground">
              {/* share 为 NaN = 这一组不适合谈占比（负值抵消 / 平均模式），不印错的百分比 */}
              {Number.isFinite(item.share) ? `${Math.round(item.share * 100)}%` : ''}
            </span>
          </>
        )
        // 不可点：保持原来的 div（零行为变化，老调用方完全不受影响）
        if (!onBarClick) {
          return (
            <div key={item.label} className="flex items-center gap-2">
              {body}
            </div>
          )
        }
        return (
          <button
            key={item.label}
            type="button"
            onClick={() => onBarClick(item)}
            className="flex min-h-[44px] w-full items-center gap-2 rounded-md text-left transition-colors active:bg-accent"
          >
            {body}
          </button>
        )
      })}
    </div>
  )
}
