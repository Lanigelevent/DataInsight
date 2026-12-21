import { useMemo, useState } from 'react'
import { List } from 'lucide-react'
import { headingAnchor } from './Markdown'

/* =============================================================================
 * 长报告目录。
 *
 * 为什么必须有：分章把报告撑到几十章、几万字（32 章 × 平均 4,000 字）。
 * 手机上滑 6 万字找某一章等于没有目录——用户拿到报告第一件事是翻结构，
 * 翻不到就只能从头读，那这份报告的可用性就只剩篇幅了。
 *
 * 三条约束：
 *  ① **章少时不出现**。短报告（一屏读完的量级）加目录是噪音，
 *     阈值取 6 章：标准报告的固定章就有 9 个，6 是"明显长起来了"的下限。
 *  ② **默认收起**。展开态会占掉一屏多，而多数用户是先看正文再翻目录。
 *  ③ **滚动用 scrollIntoView，不用 location.hash**。hash 会改地址、
 *     HashRouter 下还会触发路由解析（这个 App 用的正是 HashRouter）。
 * ========================================================================== */

/** 章数达到这个数才显示目录 */
const TOC_THRESHOLD = 6

interface TocItem {
  title: string
  anchor: string
}

/** 从报告正文提 `## ` 章标题。与 Markdown 的锚点算法保持一致（同一套去重次序） */
export function reportTocItems(report: string): TocItem[] {
  const used = new Set<string>()
  const items: TocItem[] = []
  // 逐行扫 `## `——与 Markdown 的 heading 分支同序、同判据（trimEnd 后匹配、
  // 标题 trim 后再算锚点），否则两处算出的 id 会不一致，目录就跳不到位。
  for (const line of report.split(/\r\n|\r|\n/)) {
    const heading = /^##\s+(.+)$/.exec(line.trimEnd())
    if (heading === null) continue
    const title = heading[1].trim()
    if (title === '') continue
    items.push({ title, anchor: headingAnchor(title, used) })
  }
  return items
}

export function ReportToc({ report }: { report: string }) {
  const items = useMemo(() => reportTocItems(report), [report])
  const [open, setOpen] = useState(false)
  if (items.length < TOC_THRESHOLD) return null

  const jump = (anchor: string) => {
    const target = document.getElementById(anchor)
    if (target === null) return
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setOpen(false)
  }

  return (
    <div className="rounded-lg border border-border bg-muted-surface">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
      >
        <List size={16} className="shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex-1 text-label font-medium text-surface-foreground">
          目录（{items.length} 章）
        </span>
        <span className="text-caption text-muted-foreground">{open ? '收起' : '展开'}</span>
      </button>
      {open && (
        <ol className="border-t border-border px-3 py-2">
          {items.map((item, index) => (
            <li key={item.anchor}>
              <button
                type="button"
                onClick={() => jump(item.anchor)}
                className="w-full py-1.5 text-left text-label leading-snug text-muted-foreground"
              >
                <span className="mr-1.5 tabular-nums text-caption">{index + 1}.</span>
                {item.title}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
