import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/shared/lib/cn'

export interface DialogProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  className?: string
}

/**
 * 应用内弹层：手机上从底部升起（bottom sheet），≥768px 居中显示。
 *
 * 什么时候用它而不是原生 showModal：
 *  - 需要自定义内容（表单、多选、富文本）时用本组件；
 *  - 只是「确认 / 取消」这类标准弹窗，App UI 里优先用原生 showModal（体验更贴近系统）。
 */
export function Dialog({ open, onClose, title, description, children, footer, className }: DialogProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    // 锁的是应用真正的滚动容器（AppShell 里的 <main class="scroll-y">），不是 body：
    // 只锁 body 时手指在遮罩上拖动仍会把背后页面滚走（移动端很典型的"背景跟着动"）。
    // 同时记住打开前的焦点，关闭时还回去——否则键盘/读屏用户会掉回 body。
    const scroller = document.querySelector<HTMLElement>('main.scroll-y')
    const previousOverflow = scroller?.style.overflow ?? ''
    if (scroller) scroller.style.overflow = 'hidden'
    const previousOverflowBody = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (scroller) scroller.style.overflow = previousOverflow
      document.body.style.overflow = previousOverflowBody
      opener?.focus?.()
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-overlay/50 md:items-center"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className={cn(
          // 统一限高：内容再长也只在弹层内部滚动，不会把标题或底部按钮顶出屏幕
          'flex max-h-[85dvh] w-full flex-col animate-dialog-in bg-surface text-surface-foreground shadow-lg',
          'rounded-t-xl pb-safe-bottom',
          'md:w-[min(92vw,520px)] md:rounded-xl md:pb-0',
          className,
        )}
      >
        {/* 标题区：底部一条内缩发丝线，把标题 / 说明与内容明确分开（与卡片的 card-head 同一套） */}
        <div className="card-head flex shrink-0 items-start justify-between gap-3">
          <div>
            {title && <h2 className="font-display text-title font-semibold tracking-tight">{title}</h2>}
            {/* 弹层是聚焦阅读场景：说明文字用 label（13px）而不是 caption——11px 在这里偏小 */}
            {description && <p className="mt-1 text-label leading-relaxed text-muted-foreground">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="-mr-1 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-fast hover:bg-accent active:scale-90"
          >
            <X className="size-5" />
          </button>
        </div>
        {children && (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        )}
        {footer && (
          <div className="flex shrink-0 justify-end gap-2 border-t border-border px-4 py-3">{footer}</div>
        )}
      </div>
    </div>
  )
}
