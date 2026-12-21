import { useEffect } from 'react'
import type { CSSProperties } from 'react'
import type { LucideIcon } from 'lucide-react'

import { cn } from '@/shared/lib/cn'

/* =============================================================================
 * 操作面板（action-sheet）：底部弹层——拖柄 + 标题 + 一组操作项 + 取消。
 * 形态移植自 ide-assets/components/action-sheet v1.0.6，按本工程约定落地：
 *  - 颜色全部走语义 token（不用素材里的 --action-sheet-* CSS 变量直写色值）；
 *  - 尺寸走本工程的圆角 / 字级 / 最小点击区域（--tap-min）；
 *  - 遮罩与弹层动画用工程的 duration / ease token。
 * 适合「更多操作」与二次确认入口（素材定位原话）。
 * ========================================================================== */

export interface ActionSheetAction {
  /** 稳定标识，回调时回传 */
  key: string
  /** 操作文案 */
  label: string
  /** 可选图标（lucide-react） */
  icon?: LucideIcon
  /** 危险操作（如「删除」），套用错误色 */
  destructive?: boolean
  /** 置灰不可点 */
  disabled?: boolean
}

export interface ActionSheetProps {
  /** 是否展示（受控） */
  open: boolean
  /** 标题，如「更多操作」 */
  title?: string
  /** 操作项，按数组顺序渲染 */
  actions: ActionSheetAction[]
  /** 取消按钮文案 */
  cancelText?: string
  /** 点击操作项回调；点击后不自动关闭，由调用方把 open 置 false */
  onSelect?: (key: string, action: ActionSheetAction) => void
  /** 点击取消 / 遮罩 / 按下 Esc 时回调 */
  onClose?: () => void
  className?: string
  style?: CSSProperties
}

export function ActionSheet({
  open,
  title = '更多操作',
  actions,
  cancelText = '取消',
  onSelect,
  onClose,
  className,
  style,
}: ActionSheetProps) {
  // 打开期间锁页面滚动 + Esc 关闭（移动端没有键盘也要防误滚）。
  // 锁的是 AppShell 的 <main class="scroll-y">——只锁 body 时遮罩上拖动仍能滚走背后页面。
  useEffect(() => {
    if (!open) return
    const scroller = document.querySelector<HTMLElement>('main.scroll-y')
    const previousOverflow = scroller?.style.overflow ?? ''
    if (scroller) scroller.style.overflow = 'hidden'
    const previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      if (scroller) scroller.style.overflow = previousOverflow
      document.body.style.overflow = previousBodyOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div className={cn('fixed inset-0 z-40 flex items-end justify-center', className)} style={style}>
      {/* 遮罩：点它 = 取消 */}
      <div
        aria-hidden
        onClick={onClose}
        className="absolute inset-0 animate-fade-in bg-overlay/45"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          'animate-slide-up relative w-full max-w-[420px] rounded-t-xl bg-surface px-4 pb-safe-bottom',
          'pt-2 shadow-lg',
        )}
      >
        {/* 拖柄：视觉上告诉用户"这是可以划掉的底部面板" */}
        <div aria-hidden className="mx-auto mb-2 h-1 w-8 rounded-full bg-border" />
        <h2 className="pb-1 text-center font-display text-title font-semibold tracking-tight text-surface-foreground">
          {title}
        </h2>
        <ul className="stagger-list flex flex-col">
          {actions.map((action) => {
            const Icon = action.icon
            return (
              <li key={action.key}>
                <button
                  type="button"
                  disabled={action.disabled}
                  onClick={() => onSelect?.(action.key, action)}
                  className={cn(
                    'flex min-h-tap w-full items-center justify-center gap-2 rounded-md',
                    'text-body transition-[transform,background-color] duration-fast active:scale-[0.98]',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    action.disabled
                      ? 'cursor-not-allowed text-disabled-foreground'
                      : cn(
                          'active:bg-accent',
                          action.destructive ? 'text-danger' : 'text-surface-foreground',
                        ),
                  )}
                >
                  {Icon && <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />}
                  {action.label}
                </button>
              </li>
            )
          })}
        </ul>
        {/* 取消：全宽实心钮，与操作项拉开层级（素材的取消是 surface-subtle 底 + 26px 圆角） */}
        <button
          type="button"
          onClick={onClose}
          className={cn(
            'mb-2 flex min-h-[52px] w-full items-center justify-center rounded-[26px]',
            'bg-surface-subtle text-body font-medium text-surface-foreground',
            'transition-[transform,opacity] duration-fast active:scale-[0.98] active:opacity-80',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          )}
        >
          {cancelText}
        </button>
      </div>
    </div>
  )
}
