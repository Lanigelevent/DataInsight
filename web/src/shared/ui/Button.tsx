import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/shared/lib/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'danger-ghost' | 'hero' | 'hero-outline'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-foreground hover:brightness-110',
  secondary: 'bg-secondary text-secondary-foreground hover:brightness-[0.97]',
  outline: 'border border-border bg-surface text-surface-foreground hover:bg-accent',
  ghost: 'text-foreground hover:bg-accent hover:text-accent-foreground',
  // danger：红底实心，只给"确认弹窗里的一次性决策"用（如确认删除）。
  danger: 'bg-danger text-danger-foreground hover:brightness-110',
  // danger-ghost：红字 + 淡红底反馈，页面 / 列表里的破坏性入口默认用它（克制，不抢主行动）。
  // 口径见 ui-design-skill 的 references/02-app-ui-mobile-h5.md §5。
  'danger-ghost': 'text-danger hover:bg-danger/10 active:bg-danger/20',
  // hero / hero-outline：仪表盘头图（深炭黑卡）里的主 / 次按钮——白底炭黑字、白描边白字，
  // 只允许出现在 DashboardHero 内（页面上的按钮仍用上面的变体）。
  hero: 'bg-hero-foreground text-primary hover:brightness-95',
  'hero-outline': 'border border-hero-foreground/40 text-hero-foreground hover:bg-hero-foreground/10',
}

const SIZES: Record<ButtonSize, string> = {
  // sm（36px）：工具条 / 卡片头的紧凑按钮。视觉高度保持 36px，但用伪元素把**命中区**
  // 上下各扩 4px 到 44px——App UI 里也有几处 sm（图表切换、更多操作），
  // 36px 的硬热区在手机上是"点不准"的直接原因（见 07-mobile-adaptation.md §3）。
  sm: "relative h-9 px-3 text-caption rounded-md after:absolute after:-inset-y-1 after:inset-x-0 after:content-['']",
  md: 'min-h-tap px-4 text-body rounded-md',
  lg: 'min-h-[52px] px-5 text-title rounded-md',
  icon: 'size-11 rounded-md',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  /** 占满一行 */
  block?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'primary', size = 'md', loading = false, block = false, disabled, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      // **默认 type="button"**：原生 `<button>` 的默认 type 是 `submit`，
      // 放进 `<form>` 里就会变成提交按钮。本工程目前没有表单，所以这个坑还没踩到；
      // 但"按钮点了就提交"是最难查的一类 bug（表现是页面莫名刷新）。
      // 需要提交的调用方显式传 `type="submit"`——它在 `{...props}` 里，会覆盖这里。
      type="button"
      // loading 时禁用，避免重复触发原生调用（选图、扫码这类会重复弹窗）
      disabled={disabled || loading}
      className={cn(
        'inline-flex select-none items-center justify-center gap-2 font-medium',
        'transition-[transform,background-color,filter] duration-fast',
        // 触摸反馈：按下轻微缩放，配合原生 haptic 使用
        'active:scale-[0.97]',
        'disabled:pointer-events-none disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        block && 'w-full',
        className,
      )}
      {...props}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
})
