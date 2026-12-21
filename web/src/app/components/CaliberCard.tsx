/* =============================================================================
 * 口径记忆的两块 UI：
 *   ① CaliberHintBar  追问后弹出的候选确认条——「要不要把这句话存为口径？」
 *   ② CaliberCard     口径清单——已存了哪些、来自哪里、能删
 *
 * 为什么①必须是确认而不是自动存：用户在对话里说"这个数据不含上海"可能只是
 * 在描述现象，不是在定口径。替他存了，下次报告就按一个他没认可的前提写，
 * 比不记更糟。所以工程只做**候选抽取**（caliber-memory 的 extractCaliberHint），
 * 入库这一步必须经过用户点头。
 *
 * 为什么②要显示来源与时间：用户得看得见自己的话被存在了哪里、是什么时候
 * 说的，才敢用它；也才可能在口径变了的时候回来删。
 *
 * 为什么用 revision prop 而不是全局状态 / 自定义事件：口径存在 localStorage
 * 里，本模块没有订阅机制。父组件在"存了 / 删了"之后把 revision +1 触发重读，
 * 一处改动可见，且不引入全局 store——为本工程最小的一块状态搭一套
 * 订阅体系不值当。
 * ========================================================================== */

import { useMemo } from 'react'
import { BookmarkPlus, Check, Trash2, X } from 'lucide-react'

import {
  addCaliberNote,
  caliberHintReason,
  listCaliberNotes,
  removeCaliberNote,
} from '@/shared/lib/caliber-memory'
import { riseIn } from '@/shared/lib/motion'
import { Badge } from '@/shared/ui/Badge'
import { Button } from '@/shared/ui/Button'

/**
 * 候选确认条：紧跟在一轮追问之后出现。
 *
 * 放在对话区里而不是 toast：toast 会自己消失，而"要不要存口径"是个需要
 * 用户做决定的事——它消失就等于默认了"不存"，用户再想存得回去翻历史。
 */
export function CaliberHintBar({
  projectId,
  hint,
  onDismiss,
  onSaved,
}: {
  projectId: string
  hint: string
  onDismiss: () => void
  onSaved: () => void
}) {
  const reason = caliberHintReason(hint)
  return (
    <div className="rounded-lg bg-surface p-3 shadow-card">
      <div className="flex items-start gap-2">
        <BookmarkPlus className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-label font-medium text-surface-foreground">要把这句话存为口径吗？</p>
          <p className="mt-1 text-label leading-relaxed text-surface-foreground">{hint}</p>
          <p className="mt-1 text-caption text-muted-foreground">
            存下后，之后每次生成报告都会遵守它
            {reason === undefined ? '' : `（命中判据：${reason}）`}
            。不存则只对本次对话有效。
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => {
                // 存失败（重复 / 超长）时收起提示条，不静默失败也不弹错——
                // 重复意味着它已经在生效，超长意味着这句话不适合当口径，
                // 两种情况下用户都不需要额外操作
                if (addCaliberNote(projectId, hint, 'followup')) onSaved()
                else onDismiss()
              }}
            >
              <Check className="size-4" aria-hidden />
              存为口径
            </Button>
            <Button size="sm" variant="outline" onClick={onDismiss}>
              <X className="size-4" aria-hidden />
              不用了
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 口径清单卡：已存的口径 + 来源 + 删除。空态时整张卡不渲染（不留空壳） */
export function CaliberCard({
  projectId,
  index,
  revision,
  onChange,
}: {
  projectId: string
  index: number
  /** 父组件的 revision：存 / 删之后 +1 触发重读 */
  revision: number
  onChange: () => void
}) {
  const notes = useMemo(() => listCaliberNotes(projectId), [projectId, revision])
  if (notes.length === 0) return null

  return (
    <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(index)}>
      <div className="card-head flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-surface-foreground">
          <BookmarkPlus className="size-5 text-primary" aria-hidden />
          口径修正
        </h2>
        <Badge tone="primary">{notes.length} 条</Badge>
      </div>
      <div className="card-body">
        <p className="text-label text-muted-foreground">
          这些是你在对话里确认过的口径，生成报告时会遵守；与统计描述冲突时以这里为准。
        </p>
        <ul className="mt-2 space-y-2">
          {notes.map((note) => (
            <li key={note.id} className="rounded-md bg-muted p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 flex-1 text-label leading-relaxed text-surface-foreground">
                  {note.text}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    removeCaliberNote(projectId, note.id)
                    // 不管删没删到都重读一次：删到了列表少一条，
                    // 没删到（id 不存在）列表原样——两种结果都由重读呈现，
                    // 不需要在这里分支
                    onChange()
                  }}
                  className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors active:bg-accent"
                  aria-label={`删除口径：${note.text}`}
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </div>
              <p className="mt-1 text-caption text-muted-foreground">
                {note.source === 'followup' ? '来自追问确认' : '手动添加'} ·{' '}
                {new Date(note.savedAt).toLocaleString('zh-CN', { hour12: false })}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
