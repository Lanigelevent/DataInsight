/* =============================================================================
 * 接下来该看什么：把散在各处的结论收敛成**有优先级的动作**
 *
 * 为什么需要：这个工程此前已经能发现很多东西——数据质量、六类异常、
 * 归因链、口径候选。但它们**平铺**在项目详情页里：11 张卡片按固定顺序
 * 排下来，每张都在说"看我"。用户的处境不是"看不到"，而是"不知道先看哪个"
 * ——于是大多数人只看前两张，剩下的结论（可能正是最要紧的那个）
 * 永远等不到注意力。
 *
 * 这正是行业里 Tableau Pulse 的「按重要性排序的洞察流」与 FineBI Next
 * 的「主动推送」在做的事：不是把分析结果堆给用户，而是替他决定
 * **这一次该关注什么**。本模块补的是工程里缺的那一层排序。
 *
 * 三条设计纪律：
 *
 *   a) **只排序，不重算**。输入是已经算好的 AnomalyScan 与 QualityReport，
 *      本模块不做任何新的统计。重算一遍有两个坏处：口径可能与原模块
 *      漂移（同一份数据两处算出不同的"重复行数"），以及每次改动要同步
 *      两个地方。排序层的职责是"怎么排"，不是"算什么"。
 *
 *   b) **判据必须可解释**。每条 item 的 reason 字段写清"为什么排这个位置"，
 *      并且这个理由会原样显示给用户。用户有权知道为什么第一条是它——
 *      一个说不清排序依据的"智能推荐"，用户只会当作噪声划过去。
 *
 *   c) **上限 3 条**。手机上超过 3 条就回到平铺，用户不会逐条读。
 *      排不进来的记进 hidden 计数，UI 明说"还有 N 条"——宁可让他知道
 *      有但没排上，也不要悄悄丢掉。
 * ========================================================================== */

import type { AnomalyFinding, AnomalyKind, AnomalyScan } from './anomaly-scan'
import { analyzeQuality, type Dataset, type QualityReport } from './dataset'

/** 一档的紧迫程度。UI 用它决定颜色与图标，不改内容 */
export type AttentionTone = 'blocking' | 'insight' | 'meta'

/** 点了这一条要做什么。UI 据此决定滚动到哪张卡、要不要展开归因链 */
export type AttentionAction =
  /** 跳到异常卡并展开该期的归因链（量价分解） */
  | 'chain'
  /** 跳到异常卡，让用户自己看那条 finding */
  | 'scan'
  /** 跳到数据质量卡 */
  | 'quality'
  /** 没有要处理的事：去生成报告 */
  | 'report'

export interface AttentionItem {
  /** 稳定 id：同一份数据两次调用相同（React key 用） */
  id: string
  tone: AttentionTone
  /** 一句话动作。动词开头——它是"该做什么"，不是"有什么" */
  title: string
  /** 为什么排这个位置（判据可解释，见文件头 b） */
  reason: string
  action: AttentionAction
  /** action === 'chain' 时要展开的那一期 */
  period?: string
}

export interface AttentionPlan {
  items: AttentionItem[]
  /** 一条都没有时的收尾话。undefined = 连话都不必说（不会发生：至少有 meta 或 report） */
  quiet: string | undefined
  /** 排在上限之外还有几条（UI 明说"还有 N 条"，见文件头 c） */
  hidden: number
}

/** 一次最多给几条。见文件头 c */
const ATTENTION_MAX = 3

/** 空值率高到这个程度才值得占一个名额。
 *  为什么是 5%：低于它时间均值的影响小到看不出来（1/20 的偏差），
 *  而质量卡本身已经把每列的空值率列全了——这里只挑"会影响结论"的。 */
const EMPTY_RATE_FLOOR = 0.05

/**
 * blocking 档内部的顺序。
 *
 * 判据是**污染面**，不是数值大小：
 *   - 重复行    同时抬高合计、计数、均值与占比——唯一一种让**所有**
 *               结论一起错的错误，所以排第一
 *   - 时间缺口  让跨过它的环比静默失真（3 月的"环比"实际对比 1 月），
 *               而且不报错——数字照样算得出来
 *   - 序列塌陷  暗示数据源停更，那之后每一期都不是"业务变化"
 *   - 负值      可能是有意义的退货（那它就该在合计里），需用户确认
 *
 * 把负值排在最后：它是四类里最可能"本来就该是这样"的，
 * 一上来就让人处理会训练用户忽略这张卡。
 */
const BLOCKING_ORDER: AnomalyKind[] = ['duplicate', 'gap', 'flatline', 'negative']

/** 变化幅度的措辞：+35% / −18.7% / 12 个百分点 */
function changeText(finding: AnomalyFinding): string {
  if (finding.kind === 'mix') return `${(Math.abs(finding.change) * 100).toFixed(1)} 个百分点`
  const sign = finding.change > 0 ? '+' : finding.change < 0 ? '−' : ''
  return `${sign}${(Math.abs(finding.change) * 100).toFixed(1)}%`
}

function ofKind(scan: AnomalyScan, kind: AnomalyKind): AnomalyFinding[] {
  return scan.findings.filter((finding) => finding.kind === kind)
}

/* -------------------------------------------------------------------------- */
/* 三档各自的构造                                                              */
/* -------------------------------------------------------------------------- */

/** 第一档：数据本身有问题——它会污染下游每一个结论 */
function blockingItems(scan: AnomalyScan, quality: QualityReport): AttentionItem[] {
  const items: AttentionItem[] = []

  const duplicate = ofKind(scan, 'duplicate')[0]
  if (duplicate !== undefined) {
    items.push({
      id: 'blocking-duplicate',
      tone: 'blocking',
      title: `先确认「${duplicate.metric}」的重复值`,
      reason:
        `${duplicate.detail}。重复行会同时抬高合计、计数、均值与占比，` +
        `是唯一一种让上面每个结论一起错的错误——不先处理它，别的发现都不可信。`,
      action: 'scan',
    })
  }

  const gap = ofKind(scan, 'gap')[0]
  if (gap !== undefined) {
    items.push({
      id: 'blocking-gap',
      tone: 'blocking',
      title: '补上缺失的月份，或别做跨缺月的对比',
      reason:
        `${gap.detail}。它不报错——数字照样算得出来，` +
        `于是"下降"这种结论会被当成环比写进报告，而它比的是两个月前。`,
      action: 'scan',
    })
  }

  const flatline = ofKind(scan, 'flatline')[0]
  if (flatline !== undefined) {
    items.push({
      id: 'blocking-flatline',
      tone: 'blocking',
      title: `确认「${flatline.metric}」是否已停止更新`,
      reason:
        `${flatline.detail}。完全相同不是业务常态：` +
        `若数据源确实停更，那之后每一期的"变化"都不是业务变化。`,
      action: 'scan',
    })
  }

  const negative = ofKind(scan, 'negative')[0]
  if (negative !== undefined) {
    items.push({
      id: 'blocking-negative',
      tone: 'blocking',
      title: `确认「${negative.metric}」的负值要不要计入合计`,
      reason:
        `${negative.detail}。它可能是有意义的退货（那就该在合计里），` +
        `也可能是录入错误——定不下来之前，任何总数都要打问号。`,
      action: 'scan',
    })
  }

  // 空值：质量卡的维度，但它和上面几类一样会让结论失真，
  // 所以也进 blocking。**只在没有异常发现重复行时用 quality 的空值率**——
  // 否则两份来源说同一件事（重复行同时抬高空值率以外的所有统计）。
  if (duplicate === undefined && quality.emptyRate >= EMPTY_RATE_FLOOR) {
    const worst = quality.worstColumns[0]
    items.push({
      id: 'blocking-empty',
      tone: 'blocking',
      title: worst === undefined ? '先处理空值再下结论' : `先看「${worst.column}」的空值怎么补`,
      reason:
        `全表空值占 ${(quality.emptyRate * 100).toFixed(1)}%` +
        `${worst === undefined ? '' : `，最高的是「${worst.column}」（${(worst.emptyRate * 100).toFixed(1)}%）`}。` +
        `空值会被均值与占比静默跳过——分母变了，比例却没告诉你。`,
      action: 'quality',
    })
  }

  return items
}

/** 第二档：数据可信时，这些是真正值得看的变化 */
function insightItems(scan: AnomalyScan): AttentionItem[] {
  const items: AttentionItem[] = []

  for (const finding of ofKind(scan, 'shift')) {
    items.push({
      id: `insight-shift-${finding.period ?? 'x'}`,
      tone: 'insight',
      title: `看 ${finding.period ?? '这一期'} 的 ${changeText(finding)} 变化来自哪里`,
      reason:
        `${finding.detail}。数据本身没问题，所以这是真变化。` +
        `点进去会一路追到是哪个维度、再追到是量变了还是价变了。`,
      action: 'chain',
      period: finding.period,
    })
  }

  for (const finding of ofKind(scan, 'mix')) {
    items.push({
      id: `insight-mix-${finding.dimension ?? finding.metric}`,
      tone: 'insight',
      title: `看「${finding.dimension ?? finding.metric}」的占比为什么变了`,
      reason:
        `${finding.detail}。总量可能一点没变——变的是结构，` +
        `而结构变化最能说明业务在哪一侧使劲。`,
      action: 'scan',
    })
  }

  return items
}

/** 第三档：不产生新数字，但改变你对上面结论的信心 */
function metaItems(scan: AnomalyScan): AttentionItem[] {
  const items: AttentionItem[] = []

  if (scan.coverage.sparse) {
    items.push({
      id: 'meta-sparse',
      tone: 'meta',
      title: '按月的结论只能当参考',
      reason:
        `有 ${scan.coverage.months} 个月度点，但每月行数的中位数低于 20——` +
        `这种密度上的环比更像抽样抖动，而抖动最会装成"大幅突变"。` +
        `不是不能看，是别把幅度当真。`,
      action: 'scan',
    })
  }

  if (!scan.coverage.monthly && !scan.coverage.sparse) {
    items.push({
      id: 'meta-no-time',
      tone: 'meta',
      title: '这份数据做不了时序分析',
      reason:
        `没有可识别的月份列（${scan.coverage.months} 个月度点）。` +
        `趋势、环比、缺口这几类发现都需要它——其余结论与时间无关，仍然有效。`,
      action: 'scan',
    })
  }

  return items
}

/* -------------------------------------------------------------------------- */
/* 排序                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * blocking 档内部的排序权重。
 *
 * **常量必须真的驱动排序**，不能只当文档：第一版把 sort 删了、留着常量
 * 当注释，结果改常量顺序测试全绿——顺序成了 push 语句的副产物，
 * 而"为什么这个顺序"的理由与代码脱了钩（双向验证实测：撤销排序判据
 * 一条测试都不红）。所以这里按 id 反查 BLOCKING_ORDER 的下标。
 *
 * id 命名与 kind 一一对应（`blocking-${kind}`），空值那条不在表里 →
 * 下标越界，排在四类之后（符合设计：它只在没有重复行时出现，且最轻）。
 */
function blockingRank(id: string): number {
  const index = BLOCKING_ORDER.findIndex((kind) => `blocking-${kind}` === id)
  return index < 0 ? BLOCKING_ORDER.length : index
}

/**
 * 排"接下来该看什么"。
 *
 * 顺序：blocking → insight → meta。判据见 BLOCKING_ORDER 与三档各自的注释。
 *
 * **为什么 blocking 永远在 insight 之前**：一份有 12 行重复的数据上，
 * "3 月销售额 +650%" 完全可能是那 12 行造成的。先看业务变化很吸引人，
 * 但它建立在一个可能错的分母上——用户会拿着它去做决策。
 *
 * 空态（一条都没有）：给一句收尾话。这句话要说清"没有要处理的事"，
 * 否则用户会以为是自己漏看了什么，回去逐张卡再翻一遍。
 */
export function planAttention(dataset: Dataset, scan: AnomalyScan): AttentionPlan {
  const quality = analyzeQuality(dataset)

  const blocking = blockingItems(scan, quality).sort((a, b) => blockingRank(a.id) - blockingRank(b.id))
  // insight 内部：findings 已按 severity → |change| 排过，直接沿用
  // （不重算，见文件头 a）
  const insight = insightItems(scan)
  const meta = metaItems(scan)

  const all = [...blocking, ...insight, ...meta]
  const items = all.slice(0, ATTENTION_MAX)

  let quiet: string | undefined
  if (items.length === 0) {
    quiet =
      `没有发现需要优先处理的问题：没有重复值、没有异常波动，` +
      `${scan.coverage.monthly ? '月度序列也连续' : '覆盖情况正常'}。可以直接生成报告。`
  }

  return { items, quiet, hidden: Math.max(0, all.length - items.length) }
}
