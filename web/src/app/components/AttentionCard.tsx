/* =============================================================================
 * 「接下来该看什么」卡：把排序结果摆在项目详情页第一屏
 *
 * 为什么放在最前面：项目详情页有 11 张卡，每张都在说"看我"。用户进页面
 * 第一眼看到的却是数据质量——而真正要紧的可能是第 4 张卡上的重复值。
 * 这张卡的职责就是替他把那个顺序定下来：**先看什么、为什么先看它**。
 *
 * 与 AnomalyScanCard 的分工（不重叠）：
 *   AttentionCard   只有最多 3 条，回答"先看哪个"——排序层
 *   AnomalyScanCard 六项检测的全量结果，回答"都发现了什么"——发现层
 * 所以这张卡不给"查看全部"的完整列表，只给一个"还有 N 条"的指引。
 *
 * 三条呈现纪律：
 *   ① 每条都是**可点的动作**，不是一段描述——点了要么滚动到对应卡片，
 *      要么直接展开归因链（省一次点击）
 *   ② 理由文字原样显示（attention.ts 的 reason 字段）。用户有权知道
 *      为什么这条排第一；说不清依据的推荐只会被当成噪声划过去
 *   ③ 一条都没有时给收尾话，**不留一个空卡**——空卡让人以为自己漏看了
 * ========================================================================== */

import { useMemo } from 'react'
import {
  AlertTriangle,
  ChevronRight,
  Info,
  Lightbulb,
  ListOrdered,
  ShieldCheck,
} from 'lucide-react'

import {
  planAttention,
  type AttentionAction,
  type AttentionItem,
  type AttentionTone,
} from '@/shared/lib/attention'
import { scanAnomalies } from '@/shared/lib/anomaly-scan'
import { pickDefaultColumns, type Dataset } from '@/shared/lib/dataset'
import { cn } from '@/shared/lib/cn'
import { riseIn } from '@/shared/lib/motion'

/** tone → 图标。三通道之一（形状）：颜色之外还能靠形状区分 */
const TONE_ICON: Record<AttentionTone, typeof AlertTriangle> = {
  blocking: AlertTriangle,
  insight: Lightbulb,
  meta: Info,
}

/** tone → 图标颜色。blocking 用警示色，insight 用主色（值得看），meta 中性（只是说明） */
const TONE_COLOR: Record<AttentionTone, string> = {
  blocking: 'text-warning',
  insight: 'text-primary',
  meta: 'text-muted-foreground',
}

export function AttentionCard({
  dataset,
  index,
  onAction,
}: {
  dataset: Dataset
  index: number
  /** 点了某一条要做什么。由页面决定滚动到哪张卡、要不要展开归因链 */
  onAction: (action: AttentionAction, period?: string) => void
}) {
  // 维度必须与 AnomalyScanCard 用同一个（pickDefaultColumns 选的那个）：
  // 同一份数据在两处按不同维度分解，用户会以为看到了两个数据集
  const plan = useMemo(() => {
    const group = pickDefaultColumns(dataset).category
    const scan = scanAnomalies(dataset, group >= 0 ? group : undefined)
    return planAttention(dataset, scan)
  }, [dataset])

  return (
    <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(index)}>
      <div className="card-head flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-surface-foreground">
          <ListOrdered className="size-5 text-primary" aria-hidden />
          接下来该看什么
        </h2>
        {plan.items.length > 0 && (
          <span className="shrink-0 text-label tabular-nums text-muted-foreground">
            {plan.items.length} 条
          </span>
        )}
      </div>
      <div className="card-body">
        {plan.items.length === 0 ? (
          /* 空态不是一个空卡：说清"没有要处理的"，再给下一步动作。
             没有这个按钮的话，用户读完这句话的反应是"那我现在干什么"——
             而这张卡存在的意义就是把下一步指出来。 */
          <div className="flex flex-col gap-2">
            <p className="flex items-start gap-2 text-label text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
              {plan.quiet}
            </p>
            <button
              type="button"
              onClick={() => onAction('report')}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left transition-colors active:bg-accent"
            >
              <span className="text-body font-medium text-surface-foreground">去生成报告</span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          </div>
        ) : (
          <ul className="space-y-1">
            {plan.items.map((item) => (
              <li key={item.id}>
                <AttentionRow item={item} onAction={onAction} />
              </li>
            ))}
          </ul>
        )}

        {/* 排不进来的不悄悄丢：明说还有几条，并指个去处 */}
        {plan.hidden > 0 && (
          <button
            type="button"
            onClick={() => onAction('scan')}
            className="mt-2 flex min-h-[44px] w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left transition-colors active:bg-accent"
          >
            <span className="text-label text-muted-foreground">
              还有 {plan.hidden} 条没排上——异常速览里全都在
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        )}
      </div>
    </div>
  )
}

function AttentionRow({
  item,
  onAction,
}: {
  item: AttentionItem
  onAction: (action: AttentionAction, period?: string) => void
}) {
  const Icon = TONE_ICON[item.tone]
  return (
    <button
      type="button"
      onClick={() => onAction(item.action, item.period)}
      // px-2 py-1：横向 ≥ 纵向。**不能写 px-1 py-2**——内边距是密度杠杆，
      // 纵向大于横向会被门禁 G42 拦（第一版就是这么挂的）；两行文字的高度
      // 由 min-h-[44px] 与文字行高决定，不需要靠 py 撑
      className="flex min-h-[44px] w-full items-start gap-2.5 rounded-md px-2 py-1 text-left transition-colors active:bg-accent"
    >
      <span
        className={cn(
          'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent',
          TONE_COLOR[item.tone],
        )}
      >
        <Icon className="size-3.5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        {/* 动作标题：加粗，用户先读到"该做什么" */}
        <span className="block text-body font-medium text-surface-foreground">{item.title}</span>
        {/* 理由：原样显示 attention.ts 的 reason（含判据），次要色不抢标题 */}
        <span className="mt-0.5 block text-caption leading-relaxed text-muted-foreground">
          {item.reason}
        </span>
      </span>
      <ChevronRight className="mt-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  )
}
