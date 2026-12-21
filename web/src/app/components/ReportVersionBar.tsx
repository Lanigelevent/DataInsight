import { useState } from 'react'
import { ChevronDown, History, RotateCcw } from 'lucide-react'

import { cn } from '@/shared/lib/cn'
import { formatRelativeTime } from '@/shared/lib/format'
import type { ReportVersion } from '@/shared/hooks/useReportVersions'
import { describeVersionPreference } from '@/shared/hooks/useReportVersions'

/**
 * 报告版本切换条：摆在报告正文上方，只在**存在历史版本**时出现。
 *
 * 为什么要一条而不是一个下拉框：历史版本之间真正的差别是「用什么偏好生成的、多长、
 * 什么时候」——三个都得一眼看见，用户才知道该翻哪一版。塞进下拉框就只剩一个标题。
 *
 * 两个态：
 *  - 看当前版本：一行摘要 + 「切换 (N)」展开入口；
 *  - 看历史版本：换成正提示——「你现在读的不是最新那篇」，给「切换」翻别版
 *    与「回到当前」一键回最新。
 *    历史版本是**只读**的：追问始终针对当前版本（对话 turns 跟着它走）。
 */
export function ReportVersionBar({
  current,
  history,
  viewing,
  onView,
}: {
  /** 当前版本（project.insight）；没有报告时是 undefined，此时整条不渲染 */
  current: ReportVersion | undefined
  history: ReportVersion[]
  /** 正在查看的版本；undefined = 当前版本 */
  viewing: ReportVersion | undefined
  onView: (version: ReportVersion | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  if (history.length === 0 || current === undefined) return null

  // 当前版本恒在第一位。用下标做 key：顺序固定（不排序、不中间插删），
  // 而 savedAt 在两份之间可能相同（同一次写入里连收两版）。
  const rows: ReportVersion[] = [current, ...history]
  // archive 保证历史里不存在与当前正文相同的版本，所以按正文认人是准的。
  // 与 hook 的 activeText（正在展示的正文）同源，这里只用来判哪一行该高亮。
  const activeVersionText = viewing?.text ?? current.text

  return (
    <div className="mb-3 rounded-md bg-muted px-3 py-2.5">
      {viewing !== undefined ? (
        <div className="flex items-start gap-2">
          <History className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-label font-medium text-surface-foreground">
              正在查看历史版本
              <span className="ml-1 font-normal text-muted-foreground">
                {viewing.chars.toLocaleString()} 字 · {describeVersionPreference(viewing)}
              </span>
            </p>
            <p className="mt-0.5 text-caption text-muted-foreground">
              生成于 {formatRelativeTime(new Date(viewing.savedAt).toISOString())}
              ；追问仍针对最新版本
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {/* 看历史版本时也要能直接翻到另一版——否则得先"回到当前"再展开 */}
            <button
              type="button"
              onClick={() => setOpen((value) => !value)}
              className="flex items-center gap-0.5 rounded-md text-caption font-medium text-primary active:opacity-60"
            >
              {open ? '收起' : `切换 (${history.length})`}
              <ChevronDown
                className={cn('size-3.5 transition-transform', open && 'rotate-180')}
                aria-hidden
              />
            </button>
            <button
              type="button"
              onClick={() => onView(undefined)}
              className="flex items-center gap-1 rounded-md text-caption font-medium text-primary active:opacity-60"
            >
              <RotateCcw className="size-3.5" aria-hidden />
              回到当前
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <p className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
            <History className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">
              历史版本：
              {history
                .map((item) => `${item.chars.toLocaleString()} 字 · ${describeVersionPreference(item)}`)
                .join('，')}
            </span>
          </p>
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="flex shrink-0 items-center gap-0.5 rounded-md text-caption font-medium text-primary active:opacity-60"
          >
            {open ? '收起' : `切换 (${history.length})`}
            <ChevronDown
              className={cn('size-3.5 transition-transform', open && 'rotate-180')}
              aria-hidden
            />
          </button>
        </div>
      )}

      {open && (
        <ul className="mt-2 space-y-1 border-t border-border pt-2">
          {rows.map((version, index) => {
            const active = version.text === activeVersionText
            return (
              <li key={index}>
                <button
                  type="button"
                  onClick={() => {
                    onView(version.isCurrent ? undefined : version)
                    setOpen(false)
                  }}
                  className={cn(
                    'w-full rounded-md px-2 py-1.5 text-left active:opacity-60',
                    active ? 'bg-primary-soft' : 'bg-transparent',
                  )}
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span
                      className={cn(
                        'text-label font-medium',
                        active ? 'text-primary' : 'text-surface-foreground',
                      )}
                    >
                      {version.isCurrent ? '当前版本' : '历史版本'}
                    </span>
                    <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                      {version.chars.toLocaleString()} 字 ·{' '}
                      {formatRelativeTime(new Date(version.savedAt).toISOString())}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-caption text-muted-foreground">
                    {describeVersionPreference(version)}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
