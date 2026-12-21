/* =============================================================================
 * 数据异常速览卡：把已经算出来的异常摆到用户面前，**不等他生成报告**
 *
 * 为什么单独一张卡：异常扫描（anomaly-scan.ts）此前只进 brief——也就是只有
 * 生成报告时模型才看得见。用户进项目第一眼看到的仍是"数据质量 / 异常检测"
 * 两张只讲单点离群的卡，而那两层答不了「这个月为什么突然变差」。
 * Tableau Pulse 的做法是主动把异常推到用户眼前，这张卡就是那一推。
 *
 * 与 OutlierCard 的分工（不重叠、不替换）：
 *   OutlierCard     单点离群——哪一行 / 哪个值超出箱须
 *   AnomalyScanCard  时序与结构——哪一期变了、变了多少、谁贡献的
 * 后者覆盖前者看不到的整层，所以两张都留着。
 *
 * 设计口径（与 analysis-cards 的其它卡一致，形态参考评分卡素材）：
 *   - 严重程度走**三通道**：图标 + 文字 + 颜色（状态不能只靠颜色区分）
 *   - 高危默认展开、中危折叠——一屏读不下 12 条，而高危是这张卡存在的理由
 *   - detail 直接复用 anomaly-scan 的文本，里面已带算式（可复核）
 * ========================================================================== */

import { useEffect, useMemo, useState, type Ref } from 'react'
import {
  AlertTriangle,
  CalendarX2,
  Copy,
  ChevronDown,
  Activity,
  Layers,
  MinusCircle,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'

import { scanAnomalies, type AnomalyFinding, type AnomalyKind } from '@/shared/lib/anomaly-scan'
import { buildAttributionChain } from '@/shared/lib/attribution-chain'
import { pickDefaultColumns, type Dataset } from '@/shared/lib/dataset'
import { cn } from '@/shared/lib/cn'
import { riseIn } from '@/shared/lib/motion'
import { Badge, type BadgeTone } from '@/shared/ui/Badge'

/** 异常类型 → 徽标文案。用类型名而不是 severity 词：用户先想知道"这是什么异常" */
const KIND_LABEL: Record<AnomalyKind, string> = {
  shift: '时序突变',
  mix: '结构突变',
  gap: '时间缺口',
  duplicate: '主键重复',
  negative: '负值',
  flatline: '序列塌陷',
}

/** 异常类型 → 图标。每类一个形状，配合颜色与文字形成第三重区分 */
const KIND_ICON: Record<AnomalyKind, typeof AlertTriangle> = {
  shift: Activity,
  mix: Layers,
  gap: CalendarX2,
  duplicate: Copy,
  negative: MinusCircle,
  flatline: TrendingDown,
}

const SEVERITY_TONE: Record<AnomalyFinding['severity'], BadgeTone> = {
  high: 'danger',
  medium: 'warning',
  low: 'neutral',
}

/** 归因链四环的标签 */
const LINK_LABEL: Record<'metric' | 'dimension' | 'subdimension' | 'decompose', string> = {
  metric: '① 指标',
  dimension: '② 维度',
  subdimension: '③ 子维度',
  decompose: '④ 量价',
}

const SEVERITY_LABEL: Record<AnomalyFinding['severity'], string> = {
  high: '高危',
  medium: '中危',
  low: '低危',
}

/** 变化幅度的文字：时序突变是百分比，结构突变是百分点 */
function changeText(finding: AnomalyFinding): string {
  if (finding.kind === 'mix') {
    const points = finding.change * 100
    return `${points > 0 ? '+' : points < 0 ? '−' : ''}${Math.abs(points).toFixed(1)} 个百分点`
  }
  if (finding.kind === 'gap') return `缺 ${finding.change.toFixed(0)} 个月`
  if (finding.kind === 'flatline') return '连续同值'
  if (finding.kind === 'duplicate') return `${(finding.change * 100).toFixed(0)}% 重复`
  if (finding.kind === 'negative') return '出现负值'
  const percent = finding.change * 100
  return `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${Math.abs(percent).toFixed(1)}%`
}

export function AnomalyScanCard({
  dataset,
  index,
  cardRef,
  openChainPeriod,
  onOpenChain,
}: {
  dataset: Dataset
  index: number
  /** 「接下来该看什么」卡点突变条目时，要把这张卡滚进视野 */
  cardRef?: Ref<HTMLDivElement>
  /** 由外部指定的"该展开哪一期的归因链"（undefined = 不让外部管） */
  openChainPeriod?: string
  /** 用户在卡内自己展开 / 收起某一期时回告，让外部状态跟上 */
  onOpenChain?: (period: string | undefined) => void
}) {
  // 维度必须与 brief 用同一个（pickDefaultColumns 选的那个）：同一份数据在
  // 报告里按 Segment 讲、在卡上按 Ship Mode 讲，用户会以为看到了两个数据集
  const scan = useMemo(() => {
    const group = pickDefaultColumns(dataset).category
    return scanAnomalies(dataset, group >= 0 ? group : undefined)
  }, [dataset])

  const [showMedium, setShowMedium] = useState(false)
  const high = scan.findings.filter((item) => item.severity === 'high')
  const medium = scan.findings.filter((item) => item.severity === 'medium')
  const low = scan.findings.filter((item) => item.severity === 'low')

  // 外部（「接下来该看什么」卡）点名要看的那一期，可能落在折叠区里。
  // 不自动展开的话：用户点了那一行、页面滚下来了，却什么也没发生——
  // 他会以为这张卡是坏的。**这是受控展开唯一必须配的动作**。
  useEffect(() => {
    if (openChainPeriod === undefined) return
    const target = scan.findings.find((item) => item.period === openChainPeriod)
    if (target !== undefined && target.severity !== 'high') setShowMedium(true)
  }, [openChainPeriod, scan.findings])

  // 顶部一行结论：最严重的那条。主动洞察的第一句话就该是结论，
  // 不是"发现 N 项异常"这种还要用户自己去数的废话
  const headline = scan.findings[0]
  const clean = scan.findings.length === 0

  return (
    <div ref={cardRef} className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(index)}>
      <div className="card-head flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-surface-foreground">
          {clean ? (
            <ShieldCheck className="size-5 text-success" aria-hidden />
          ) : (
            <AlertTriangle className="size-5 text-danger" aria-hidden />
          )}
          异常速览
        </h2>
        <div className="flex shrink-0 items-center gap-1.5">
          {scan.summary.high > 0 && <Badge tone="danger">{scan.summary.high} 高危</Badge>}
          {scan.summary.medium > 0 && <Badge tone="warning">{scan.summary.medium} 中危</Badge>}
          {/* 稀疏时**不能给"未发现"**：正文说的是"没检测"，徽标说"未发现"
              是自相矛盾——用户会以为数据很干净（实测第一版就是这么错的） */}
          {scan.coverage.sparse ? (
            <Badge tone="warning">样本不足</Badge>
          ) : clean ? (
            <Badge tone="success">未发现</Badge>
          ) : null}
        </div>
      </div>
      <div className="card-body">
        {/* 三种"没有高危"的原因必须分开说：说混了会让用户把"没检测"当成"检测通过" */}
        {scan.coverage.sparse ? (
          <p className="text-label text-muted-foreground">
            有 {scan.coverage.months} 个月度点，但每月样本量太少（中位数低于 20 行），
            环比与占比都是抽样抖动——时序与结构类异常不检测。这类数据更适合看总量与分布，
            不要基于月度变化下结论。
          </p>
        ) : !scan.coverage.monthly ? (
          <p className="text-label text-muted-foreground">
            没有可识别的日期列与数值列组合，时序突变 / 结构突变 / 时间缺口 / 序列塌陷
            四项不检测。已检测的项见下方。
          </p>
        ) : clean ? (
          <p className="text-label text-muted-foreground">
            六项检测（时序突变 / 结构突变 / 时间缺口 / 主键重复 / 负值 / 序列塌陷）均未触发。
          </p>
        ) : (
          headline && (
            <p className="text-label text-surface-foreground">
              <span className="font-medium">最严重：</span>
              {headline.detail}
            </p>
          )
        )}

        {high.length > 0 && (
          <ul className="mt-3 space-y-2.5">
            {high.map((finding, position) => (
              <FindingRow
                  key={`${finding.kind}-${finding.period ?? position}`}
                  finding={finding}
                  dataset={dataset}
                  openPeriod={openChainPeriod}
                  onOpenPeriod={onOpenChain}
                />
            ))}
          </ul>
        )}

        {(medium.length > 0 || low.length > 0) && (
          <div className="mt-2">
            <button
              type="button"
              onClick={() => setShowMedium((value) => !value)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-md px-1 text-left transition-colors active:bg-accent"
              aria-expanded={showMedium}
            >
              <span className="text-label text-muted-foreground">
                {showMedium ? '收起' : '展开'}其余 {medium.length + low.length} 项
                （{medium.length} 中危 / {low.length} 低危）
              </span>
              <ChevronDown
                className={cn('size-4 shrink-0 text-muted-foreground transition-transform', showMedium && 'rotate-180')}
                aria-hidden
              />
            </button>
            {showMedium && (
              <ul className="mt-1 space-y-2.5">
                {[...medium, ...low].map((finding, position) => (
                  <FindingRow
                  key={`${finding.kind}-${finding.period ?? position}`}
                  finding={finding}
                  dataset={dataset}
                  openPeriod={openChainPeriod}
                  onOpenPeriod={onOpenChain}
                />
                ))}
              </ul>
            )}
          </div>
        )}

        {/* 口径声明：这张卡的数字是确定性算出来的，不是模型猜的——
            写清楚用户才知道它能被信任（也才知道该去哪里核对） */}
        {!clean && (
          <p className="mt-3 text-caption text-muted-foreground">
            以上由本地确定性计算得出（不调用模型），同一份数据每次结果相同；
            幅度阈值为环比序列的离散尺度自适应，「证据行」可回到原始数据核对。
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * 单条异常：类型徽标 + 严重度 + detail + 贡献度归因 + 证据行。
 *
 * 时序突变（shift）额外给一条**归因链**入口：anomaly-scan 只说到
 * "主要来自华东（占 91%）"，而用户接下来一定想问"华东内部是哪个品类拖的？
 * 是卖得少了还是卖便宜了？"——这两个问题的答案指向完全不同的动作
 * （前者查订单量，后者查折扣），此前的两层归因答不了。
 * 链条由 attribution-chain 算，纯函数、每环带算式。
 */
function FindingRow({
  finding,
  dataset,
  openPeriod,
  onOpenPeriod,
}: {
  finding: AnomalyFinding
  dataset?: Dataset
  /** 外部点名要展开的那一期（「接下来该看什么」卡点过来的） */
  openPeriod?: string
  onOpenPeriod?: (period: string | undefined) => void
}) {
  const Icon = KIND_ICON[finding.kind]
  // 受控与本地并存：外部传了 openPeriod 以它为准，没传（用户自己在卡内点）
  // 用本地状态。**两个 state 不能各管一半**——那会出现在卡内收起不了、
  // 或外部展开了本地还显示收起的两种不一致。
  const [localPeriod, setLocalPeriod] = useState<string | undefined>()
  const activePeriod = openPeriod !== undefined ? openPeriod : localPeriod
  const chainOpen = activePeriod === finding.period
  const toggleChain = () => {
    const next = chainOpen ? undefined : finding.period
    setLocalPeriod(next)
    onOpenPeriod?.(next)
  }
  // 只有时序突变能建链（链的起点就是"哪一期变了"）；没有数据集也算不了
  const chain = useMemo(
    () =>
      finding.kind === 'shift' && finding.period !== undefined && dataset
        ? buildAttributionChain(dataset, finding.period)
        : undefined,
    [finding.kind, finding.period, dataset],
  )
  // **链条至少要有第二环才值得给入口**：只有指标环时点开看到的
  // 就是 detail 里已经写过的那两句（"合计 X、相对前一月 Y"），
  // 那是浪费用户一次点击。判据用 links 长度而不是 chain !== undefined——
  // 没有分组维度时链条仍建得出（含指标环），但那不是"能追"。
  const chainWorthOpening = chain !== undefined && chain.links.length >= 2

  return (
    <li className="rounded-md bg-muted p-3">
      <div className="flex items-center gap-2">
        <Icon
          className={cn(
            'size-4 shrink-0',
            finding.severity === 'high'
              ? 'text-danger'
              : finding.severity === 'medium'
                ? 'text-warning'
                : 'text-muted-foreground',
          )}
          aria-hidden
        />
        <span className="shrink-0 text-label font-medium text-surface-foreground">
          {KIND_LABEL[finding.kind]}
        </span>
        <Badge tone={SEVERITY_TONE[finding.severity]} className="shrink-0">
          {SEVERITY_LABEL[finding.severity]}
        </Badge>
        <span className="ml-auto flex shrink-0 items-center gap-1 text-label tabular-nums text-surface-foreground">
          {finding.change > 0 ? (
            <TrendingUp className="size-3.5 text-danger" aria-hidden />
          ) : finding.change < 0 ? (
            <TrendingDown className="size-3.5 text-success" aria-hidden />
          ) : null}
          {changeText(finding)}
        </span>
      </div>

      <p className="mt-1.5 text-label leading-relaxed text-surface-foreground">{finding.detail}</p>

      {finding.contributors.length > 0 && (
        <p className="mt-1 text-caption text-muted-foreground">
          贡献度：
          {finding.contributors
            .map((item) => `${item.label} ${item.delta > 0 ? '+' : '−'}${Math.abs(item.delta).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}（${(item.share * 100).toFixed(0)}%）`)
            .join('、')}
        </p>
      )}

      {chainWorthOpening && chain !== undefined && (
        <div className="mt-1.5">
          <button
            type="button"
            onClick={toggleChain}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-md px-1 text-left transition-colors active:bg-accent"
            aria-expanded={chainOpen}
          >
            <span className="text-label text-muted-foreground">
              {chainOpen ? '收起归因链' : '看归因链'}
              （追到{chain.verdict === 'volume' ? '笔数' : chain.verdict === 'price' ? '笔均' : chain.verdict === 'both' ? '量价两项' : '数据边界'}）
            </span>
            <ChevronDown
              className={cn('size-4 shrink-0 text-muted-foreground transition-transform', chainOpen && 'rotate-180')}
              aria-hidden
            />
          </button>
          {chainOpen && (
            <ol className="mt-1 space-y-2 border-l border-border pl-3">
              {chain.links.map((link, index) => (
                <li key={`${link.kind}-${index}`}>
                  <p className="text-caption font-medium text-surface-foreground">
                    {LINK_LABEL[link.kind]}：{link.label}
                  </p>
                  <p className="text-caption leading-relaxed text-muted-foreground">{link.detail}</p>
                </li>
              ))}
              <li>
                <p className="text-caption font-medium text-surface-foreground">结论</p>
                <p className="text-caption leading-relaxed text-muted-foreground">{chain.verdictText}</p>
              </li>
            </ol>
          )}
        </div>
      )}

      {finding.evidenceRows.length > 0 && (
        <p className="mt-1 text-caption text-muted-foreground">
          证据行：第 {finding.evidenceRows.slice(0, 3).join('、')} 行起
        </p>
      )}
    </li>
  )
}
