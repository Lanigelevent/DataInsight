/* =============================================================================
 * StatGrid —— 「标签 + 大数」的横向格子组
 *
 * 为什么要有这个组件：质量卡的三个计数（重复行 / 空值占比 / 数值列）与下钻弹层的
 * 三个大数（合计 / 笔数 / 占全体）写的是**同一段结构**——一个 `<dl>` 里几个
 * `<div>`，每个一行小标签 + 一行大数。两处各手写一遍同样的 `<dt>` / `<dd>` 类名，
 * 而且**已经漂了**：
 *
 *   质量卡的三个计数    text-title
 *   下钻弹层的三个大数  font-display text-title
 *   质量卡的综合分      font-display text-display
 *
 * 同一个 App 里同一类数字三种写法。读者未必说得出哪里不对，但"看起来像随手写的"。
 *
 * 形态参考素材 info-card：它用的是 `dl > dt/dd` 的只读信息行语义——**但它的结构是
 * 纵向堆叠的一行一个**（左标签右值、50px 行高），不是这里要的横向并排几个大数。
 * 所以只借它的语义（`<dl>` 而不是一堆 `<div>`，读屏软件能报"这是一组术语与解释"），
 * 结构按本工程自己的来。
 *
 * 用法：
 *   <StatGrid items={[{ label: '重复行', value: 3 }, { label: '空值占比', value: '1.2%' }]} />
 *   <StatGrid columns={3} items={[…]} />   // 默认就是 3 列
 * ========================================================================== */

import type { ReactNode } from 'react'

import { cn } from '@/shared/lib/cn'

export interface StatItem {
  /** 标签（小字那行） */
  label: ReactNode
  /** 数值（大数那行）。传节点就能塞徽标 / 链接 / "—" */
  value: ReactNode
}

export function StatGrid({
  items,
  columns,
  className,
  ariaLabel,
}: {
  items: StatItem[]
  /** 列数，默认 3（现有两处都是三个）。给了就按它均分，不给按 items 长度 */
  columns?: number
  className?: string
  /** 整组信息的用途，读屏软件会念。不传就不加 aria-label（不硬编一个含糊的） */
  ariaLabel?: string
}) {
  const cols = columns ?? items.length
  return (
    <dl
      aria-label={ariaLabel}
      className={cn('grid gap-3', className)}
      // 用内联 gridTemplateColumns 而不是 grid-cols-N：列数来自 items.length，
      // 而 Tailwind 的类名必须静态写死（动态拼类名会被门禁 G8 拦，也会让
      // tailwind-merge 把颜色类合并掉）。minmax(0, 1fr) 让长数值截断而不是撑破格子。
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {items.map((item, index) => (
        // 用下标当 key：items 是渲染期就固定的静态列表，不会重排也不会增删
        <div key={index} className="min-w-0">
          <dt className="text-label text-muted-foreground">{item.label}</dt>
          {/* 大数口径统一到 font-display：质量卡的综合分、下钻弹层的三个数本来就用它，
              只有质量卡这三个计数漏了。同一类数字，字体族必须一样。 */}
          <dd className="mt-0.5 font-display text-title font-semibold tabular-nums tracking-tight text-surface-foreground">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
