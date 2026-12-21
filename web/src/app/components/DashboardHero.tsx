import { AlertTriangle } from 'lucide-react'
import type { ReactNode } from 'react'

import { cn } from '@/shared/lib/cn'

/**
 * 仪表盘头图（全站记忆点）：深炭黑渐变卡（monochrome 主题的 primary 色族），
 * 页面第一块通栏放置（.page 内第一个元素，左右与页面内容对齐）。
 *
 * 两种形态由 children 决定：
 *  - 品牌态（无数据）：App 名 + 一句话 + 导入主按钮；
 *  - 数据态：数据集名 + 规模徽标 + 指标带 + 迷你趋势线。
 *
 * 深色是结构（卡片），不是深色主题——页面主体仍是浅色一套配色。
 * 纸白页面上一块炭黑，是全页对比最强的记忆点。
 */
export function DashboardHero({
  title,
  badge,
  caption,
  hint,
  children,
  className,
}: {
  title: ReactNode
  /** 右上角徽标（半透明底白字），如「本机数据」 */
  badge?: ReactNode
  /** 标题下方的一行副文案 */
  caption?: ReactNode
  /** 需要提醒用户的警示（如「统计仅基于前 N 行」）——用 warning 色，不用 caption 的弱化色 */
  hint?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <section
      className={cn(
        'rounded-lg bg-gradient-to-br from-hero-from to-hero-to p-4 text-hero-foreground shadow-card',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {/* hero 主标题 = display 档 + 衬线族：与页面标题同级（这是用户第一眼看到的标题） */}
          <h2 className="font-display truncate text-display font-semibold tracking-tight">{title}</h2>
          {caption && <p className="mt-1 text-label text-hero-muted">{caption}</p>}
          {/* 失真提示必须显眼：统计口径有问题是"这份报告能不能信"的前提 */}
          {hint && (
            <p className="mt-1.5 flex items-start gap-1.5 text-label font-medium text-warning-surface">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {hint}
            </p>
          )}
        </div>
        {badge && (
          <span className="mt-1 shrink-0 rounded-full bg-hero-foreground/15 px-2 py-0.5 text-caption font-medium text-hero-foreground">
            {badge}
          </span>
        )}
      </div>
      {children}
    </section>
  )
}

/** 头图里的指标格（label 灰白 + value 大数字，横排成一行的指标带） */
export function HeroMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-label text-hero-muted">{label}</p>
      {/* display 28px 大数字：数据类 App 的排版灵魂——数字要比标题更抢眼 */}
      <p className="mt-0.5 text-display font-semibold tabular-nums tracking-tight">{value}</p>
    </div>
  )
}
