import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  BarChart3,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  Globe,
  Loader2,
  MessageCircleQuestion,
  MessageSquare,
  MoreHorizontal,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
  Table2,
} from 'lucide-react'

import { invokeNative } from '@/shared/bridge'
import {
  aggregateBy,
  buildSeries,
  formatImportTime,
  distortedStatsHint,
  loadDatasetById,
  pickDefaultColumns,
  summarize,
  type Dataset,
} from '@/shared/lib/dataset'
import { buildDatasetBrief, type ChapterProgress, type InsightStage } from '@/shared/lib/ai-insight'
import { useInsightFlow } from '@/shared/hooks/useInsightFlow'
import { describeVersionPreference, useReportVersions } from '@/shared/hooks/useReportVersions'
import { getAccessStatus, setProviderId } from '@/shared/lib/stepfun'
import { INDUSTRIES, getIndustry, setIndustry } from '@/shared/lib/industries'
import { recommendIndustry } from '@/shared/lib/industry-match'
import { getReportStyle } from '@/shared/lib/report-styles'
import { getReportType } from '@/shared/lib/report-types'
import { buildExportReport } from '@/shared/lib/report-export'
import { toShareText } from '@/shared/lib/share-text'
import { yearOverYear } from '@/shared/lib/yoy'
import { findMonthIndex, groupYearOverYear } from '@/shared/lib/group-yoy'
import { pickSecondDimension, crossTabulateWithYield } from '@/shared/lib/cross-tab'
import { groupTrend } from '@/shared/lib/group-trend'
import { YoYBlock } from '@/app/components/YoYBlock'
import { GroupYoYBlock } from '@/app/components/GroupYoYBlock'
import { ExtraSheetsBlock } from '@/app/components/ExtraSheetsBlock'
import { CrossTabBlock } from '@/app/components/CrossTabBlock'
import { GroupTrendBlock } from '@/app/components/GroupTrendBlock'
import { TrendExtremes } from '@/app/components/TrendExtremes'
import { maskNumber, maskToken } from '@/shared/lib/report-sanitize'
import {
  countHardIssues,
  describeVerification,
  verifyReport,
  type VerificationResult,
} from '@/shared/lib/report-verify'
import { loadProject, saveProject, type AnalysisProject, type ProjectTurn } from '@/shared/lib/project'
import { cn } from '@/shared/lib/cn'
import { riseIn } from '@/shared/lib/motion'
import { Badge } from '@/shared/ui/Badge'
import { Button } from '@/shared/ui/Button'
import { Dialog } from '@/shared/ui/Dialog'
import { EmptyState } from '@/shared/ui/Feedback'
import { Switch, Textarea } from '@/shared/ui/Input'
import { ActionSheet } from '@/shared/ui/ActionSheet'
import { useToast } from '@/shared/ui/Toast'
import { BarChart } from '@/shared/ui/charts/BarChart'
import { LineChart } from '@/shared/ui/charts/LineChart'
import { Sparkline, trendDirection, type TrendDirection } from '@/shared/ui/charts/Sparkline'
import { Markdown } from '@/shared/ui/Markdown'
import { ReportToc } from '@/shared/ui/ReportToc'
import { DashboardHero, HeroMetric } from '@/app/components/DashboardHero'
import { ReportVersionBar } from '@/app/components/ReportVersionBar'
import type { AttentionAction } from '@/shared/lib/attention'
import { AnomalyScanCard } from '@/app/components/anomaly-scan-card'
import { AttentionCard } from '@/app/components/AttentionCard'
import { DrillDownDialog } from '@/app/components/DrillDownDialog'
import { CaliberCard, CaliberHintBar } from '@/app/components/CaliberCard'
import {
  ColumnPicker,
  CorrelationCard,
  formatCompact,
  OutlierCard,
  QualityCard,
  Segmented,
  sourceHost,
} from '@/app/components/analysis-cards'
import { usePageTitle } from '../layout/PageTitle'
import emptyDataIllustration from '@/assets/empty-data.svg'

/** 行业 id → 中文名（从 INDUSTRIES 派生，避免两份名单不同步） */
const INDUSTRY_LABEL: Record<string, string> = Object.fromEntries(
  INDUSTRIES.map((item) => [item.id, item.label]),
)

const MAX_SERIES_POINTS = 120


/** 联网流水线的阶段提示 */
const STAGE_TEXT: Record<InsightStage, string> = {
  planning: '正在生成检索词…',
  // 自主规划：模型自己决定讲什么、按什么顺序、每章多少字（见 planChaptersByModel）
  structuring: '正在规划报告结构…',
  searching: '正在联网检索资料…',
  analyzing: '正在结合数据与资料生成报告…',
  chapter: '正在分章撰写…',
}

/** 阶段文案：分章时把「第几章 / 共几章 / 本章标题」拼进去 */
function stageText(stage: InsightStage | undefined, progress?: ChapterProgress): string {
  if (stage === 'chapter' && progress && progress.total > 0) {
    const title = progress.title === '' ? '' : `：${progress.title}`
    return `正在分章撰写（第 ${Math.min(progress.done + 1, progress.total)} / ${progress.total} 章${title}）…`
  }
  return stage === undefined ? '' : STAGE_TEXT[stage]
}

/**
 * 项目工作区（二级页）：一个数据分析项目的全部内容——
 * 数据集摘要 → 统计与图表 → AI 洞察报告 → 对话式追问。
 *
 * 与项目列表（AnalysisPage）的分工：列表管"有哪些项目、建/删/改"，
 * 本页管"这个项目里发生了什么"。对话历史按项目持久化（project.turns），
 * 换设备 / 刷新后回到这个项目还能看到此前的问答。
 */
export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const navigate = useNavigate()
  const { toast } = useToast()

  // 项目与数据集都是「读时加载」：本页的任何写操作后统一 refresh
  const [project, setProject] = useState<AnalysisProject | undefined>(() =>
    projectId ? loadProject(projectId) : undefined,
  )
  // 顶栏显示项目名而不是笼统的「项目」：返回列表时也更容易确认自己在哪一份分析里
  usePageTitle(project?.name ?? '项目')
  // 依赖必须是 **datasetId** 而不是整个 project：patchProject 每次都会生成新的
  // project 对象（写报告 / 追问 / 清空对话都算），而 loadDatasetById 每次都 JSON.parse
  // 出新的 dataset 引用——按 project 做依赖会让下面的"重置列选择"每写一次就跑一次，
  // 用户刚选好的分类列、数值列、求和/平均会被 AI 操作悄悄重置回默认值。
  // 顺带也省掉每次 AI 写入都重新解析最多 1 万行 JSON 的开销。
  const datasetId = project?.datasetId
  // **本体在 IndexedDB，读取是异步的**（localStorage 装不下一个 10000 行的表，
  // 见 idb.ts）。所以这里用 state + effect，不是 useMemo——数据集没回来之前
  // dataset 是 undefined，页面按"加载中"渲染，**不能**按"数据不存在"渲染：
  // 后者会让用户在慢盘上看到"数据集已删除"的假象。
  const [dataset, setDataset] = useState<Dataset | undefined>()
  // 项目本体同步可读、数据集在 IndexedDB 异步读：有项目时首帧即进入加载态，避免先闪一下「项目不在了」。
  const [datasetLoading, setDatasetLoading] = useState(() => projectId !== undefined)
  useEffect(() => {
    if (datasetId === undefined) {
      setDataset(undefined)
      setDatasetLoading(false)
      return
    }
    let alive = true
    setDatasetLoading(true)
    void loadDatasetById(datasetId).then((loaded) => {
      if (!alive) return
      setDataset(loaded)
      setDatasetLoading(false)
    })
    // 竞态防护：快速切换项目时，先发的请求后回来会把旧数据写进新项目
    return () => { alive = false }
  }, [datasetId])

  // 行业推荐：从这份数据的列名推断它属于哪个行业，和当前选中的行业对不上就提示。
  // 依赖里放 industryRevision 而不是 getIndustry()——行业是读时计算的，切换后要靠一次
  // state 变化才会重算，否则推荐条会在切换后残留（和设置页 AMOO 切回是同一个坑）
  const [industryRevision, setIndustryRevision] = useState(0)
  const suggestion = useMemo(() => {
    if (!dataset) return undefined
    const rec = recommendIndustry(dataset.columns)
    const current = getIndustry()
    if (rec.industryId === current.id || rec.industryId === 'general') return undefined
    return rec
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset, industryRevision])

  const [categoryIndex, setCategoryIndex] = useState(0)
  const [valueIndex, setValueIndex] = useState(0)
  const [xIndex, setXIndex] = useState(0)
  const [aggMode, setAggMode] = useState<'sum' | 'avg'>('sum')
  const [picker, setPicker] = useState<'category' | 'value' | 'x'>()

  const [access, setAccess] = useState(() => getAccessStatus())
  const [useWeb, setUseWeb] = useState(false)
  // 生成 / 追问 / 清空对话的状态与副作用都在 useInsightFlow 里
  // （stage / chapterProgress / insightLoading / webFailed / followup* 共 8 个），
  // 页面只消费它返回的值。原来它们和渲染缠在一起，这里曾有一整块 state。
  const [reportMoreOpen, setReportMoreOpen] = useState(false)
  const [followupDraft, setFollowupDraft] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  // 报告里有未通过核对的数字时，默认打码；用户可主动查看原文
  const [showRawInsight, setShowRawInsight] = useState(false)
  /** 下钻打开的分类值；undefined = 弹层关闭 */
  const [drillGroup, setDrillGroup] = useState<string>()
  /** 口径记忆的 revision：存 / 删之后 +1，让 CaliberCard 重读存储 */
  const [caliberRevision, setCaliberRevision] = useState(0)
  // 「接下来该看什么」卡点某一条时：要把对应的期展开归因链，并把目标卡
  // 滚进视野。三个 ref 就是那三张目标卡（异常 / 质量 / 生成报告）。
  const [chainPeriod, setChainPeriod] = useState<string | undefined>()
  const scanCardRef = useRef<HTMLDivElement>(null)
  const qualityCardRef = useRef<HTMLDivElement>(null)
  const reportCardRef = useRef<HTMLDivElement>(null)

  /**
   * 「接下来该看什么」的点击分发。
   *
   * 为什么滚动是必要的：这张卡在第一屏，而它点的目标可能在第 4、第 5 张卡
   * （页面有 11 张）。不滚动的话用户点了却看不到变化，会以为卡是坏的。
   *
   * `block: 'start'` 而不是 `'center'`：目标卡滚到视口顶端，用户从卡头开始
   * 读；居中会把卡头顶出视野，先看到的是半截正文。
   */
  const handleAttention = (action: AttentionAction, period?: string) => {
    if (action === 'chain' && period !== undefined) setChainPeriod(period)
    const target =
      action === 'quality'
        ? qualityCardRef
        : action === 'report'
          ? reportCardRef
          : scanCardRef
    target.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // 数据集变化（换项目）时重置选择：默认列交给 pickDefaultColumns——
  // 它跳过 ID / 索引列与全唯一列，第一眼看到的图才有业务意义
  // （真实导出的数据第一列往往是行号，拿它画趋势等于画噪声）
  useEffect(() => {
    if (!dataset) return
    const defaults = pickDefaultColumns(dataset)
    setCategoryIndex(defaults.category)
    setValueIndex(defaults.value)
    setXIndex(defaults.x)
    setAggMode('sum')
  }, [dataset])

  // 从设置页返回时重读接入方式
  useEffect(() => {
    const onFocus = () => setAccess(getAccessStatus())
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const stats = useMemo(() => (dataset ? summarize(dataset) : []), [dataset])
  const numericCount = stats.filter((stat) => stat.type === 'number').length
  const textCount = stats.length - numericCount

  const barData = useMemo(() => {
    // categoryIndex = -1 表示这份数据没有合适的分组维度（pickDefaultColumns 的兜底），
    // 这时不出条形图——硬按第一列分组只会得到一堆无意义的组
    if (!dataset || valueIndex < 0 || categoryIndex < 0 || dataset.columns.length === 0) return []
    return aggregateBy(
      dataset,
      Math.min(categoryIndex, dataset.columns.length - 1),
      Math.min(valueIndex, dataset.columns.length - 1),
      aggMode,
    )
  }, [dataset, categoryIndex, valueIndex, aggMode])

  // 同比：**只在趋势卡显示，不进折线**（折线画的是当期序列，叠加去年同期会变成
  // 两条线，而手机上读两条 48 点的线是折磨）。所以它是折线下面的一段文字。
  // 只取最近两个可比的月份——12 个月全列就回到了平铺。
  const yoyReport = useMemo(() => (dataset ? yearOverYear(dataset) : undefined), [dataset])

  // 分组同比：**跟着用户选的分组列与数值列走**（与下面的分组对比卡同一对列），
  // 这样他切维度时两块一起变，看到的是同一口径的「总量」与「分组」。
  // 日期列用 findMonthIndex——与 yearOverYear 同一个函数，两块报告的
  // 「最近一期」必然是同一个月份，数字才对得上。
  // 日期列只算一次：分组同比与极值定位共用。**必须是同一个列**——
  // 两块报告各自找日期列的话，「2018-12」在同比块与极值定位里可能不是同一个月
  const monthIndex = useMemo(() => (dataset ? findMonthIndex(dataset) : -1), [dataset])

  // 维度交叉：第二维度由 cross-tab 自己挑（基数合适的第一个文本列），
  // 用户选的分组列当第一维度——这样"哪个区域大"（BarChart）与
  // "哪个区域既大又划算"（CrossTabBlock）说的是同一批对象
  const crossTab = useMemo(() => {
    if (!dataset || categoryIndex < 0 || valueIndex < 0) return undefined
    const second = pickSecondDimension(dataset, Math.min(categoryIndex, dataset.columns.length - 1))
    if (second < 0) return undefined
    return crossTabulateWithYield(
      dataset,
      Math.min(categoryIndex, dataset.columns.length - 1),
      second,
      Math.min(valueIndex, dataset.columns.length - 1),
    )
  }, [dataset, categoryIndex, valueIndex])

  // 分组走势：**跟着用户选的分组列走**（与分组同比、维度交叉同一列），
  // 这样三块说的是同一批对象。日期列用 monthIndex——与同比、极值定位同一个。
  // 它答的是分组同比答不了的那一问：这个组是长期如此，还是某一段时间变差。
  const groupTrendReport = useMemo(() => {
    if (!dataset || categoryIndex < 0 || valueIndex < 0 || monthIndex < 0) return undefined
    return groupTrend(
      dataset,
      Math.min(categoryIndex, dataset.columns.length - 1),
      Math.min(valueIndex, dataset.columns.length - 1),
      monthIndex,
    )
  }, [dataset, categoryIndex, valueIndex, monthIndex])

  const groupYoY = useMemo(() => {
    if (!dataset || categoryIndex < 0 || valueIndex < 0 || monthIndex < 0) return undefined
    return groupYearOverYear(
      dataset,
      Math.min(categoryIndex, dataset.columns.length - 1),
      Math.min(valueIndex, dataset.columns.length - 1),
      monthIndex,
    )
  }, [dataset, categoryIndex, valueIndex, monthIndex])

  const lineData = useMemo(() => {
    if (!dataset || valueIndex < 0 || xIndex < 0) return []
    return buildSeries(dataset, Math.min(xIndex, dataset.columns.length - 1), valueIndex)
  }, [dataset, xIndex, valueIndex])

  /**
   * 头图迷你趋势线：当前数值列按行序取值（最多 60 点）。
   *
   * 两处必须过滤：① 空串——`Number('') === 0` 且 `Number.isFinite(0)` 为真，
   * 缺失值会被画成 0，把趋势和"最小值"全部带偏；② 非数值列——
   * pickDefaultColumns 在全是文本列时会把 value 回落到第 0 列，
   * 那样会冒出一条恒为 0 的假趋势。
   */
  const sparkData = useMemo(() => {
    if (!dataset || valueIndex < 0) return []
    const column = Math.min(valueIndex, dataset.columns.length - 1)
    if (dataset.columnTypes[column] !== 'number') return []
    const values: number[] = []
    for (const row of dataset.rows) {
      const raw = (row[column] ?? '').trim().replace(/%$/, '').replace(/\s/g, '')
      if (raw === '') continue
      const value = Number(raw)
      if (Number.isFinite(value)) values.push(value)
    }
    return values.slice(-60)
  }, [dataset, valueIndex])

  const sparkTrend: TrendDirection = useMemo(() => trendDirection(sparkData), [sparkData])

  /**
   * 首末变化率。分母用 |首值|（首值为负时方向才不会反），且**首值为 0 时返回 undefined**：
   * 旧实现用 `first || 1` 兜底，把「0 → 100」算成 +10000%，比不显示更糟。
   * 这种情况下只显示箭头，不编一个数字。
   */
  const sparkChange = useMemo(() => {
    if (sparkData.length < 2) return undefined
    const first = sparkData[0]
    if (!Number.isFinite(first) || first === 0) return undefined
    return ((sparkData[sparkData.length - 1] - first) / Math.abs(first)) * 100
  }, [sparkData])

  /**
   * 最新 project 的镜像。异步回调（追问返回、清空确认）里读 state 拿到的是**发起时**
   * 的闭包快照：追问期间用户又改了别的字段，回来一写就被覆盖回去。
   * patchProject 一律以 ref 为基准合并，同一轮里的多次写不会互相吃掉。
   */
  const projectRef = useRef<AnalysisProject | undefined>(project)
  useEffect(() => {
    projectRef.current = project
  }, [project])

  /** 项目状态写回（报告 / 来源 / 对话都在 project 上） */
  const patchProject = (patch: Partial<AnalysisProject>) => {
    const current = projectRef.current
    if (!current) return
    const next: AnalysisProject = { ...current, ...patch, updatedAt: Date.now() }
    projectRef.current = next
    setProject(next)
    // 长报告（几十章、几万字）可能顶爆本机存储上限。注意配额按 **UTF-16 长度**
    // 算，中文 1 字 = 1 单位：实测 6 万字占 59KB，不是按 UTF-8 字节算的 190KB。
    // 拿字节数推预算会推大三倍——SAVED_REPORTS_BUDGET 当初就是这么设保守的。
    // 写不进去必须说——静默失败会让用户以为报告已存下，刷新后没了却查不到原因。
    if (!saveProject(next)) {
      toast({ title: '本机存储空间不足，这份报告刷新后需要重新生成', tone: 'warning' })
    }
  }


  // 生成 / 追问 / 清空对话的有状态部分抽到 useInsightFlow（这一坨原本 126 行，
  // 和渲染缠在一起）。页面只拿 loading / error / stage 与三个回调去渲染。
  const {
    insightLoading,
    insightError,
    stage,
    chapterProgress,
    webFailed,
    followupLoading,
    followupError,
    caliberHint,
    dismissCaliberHint,
    onGenerateInsight,
    onSendFollowup,
    onClearConversation,
  } = useInsightFlow({
    dataset,
    project,
    access,
    onPatch: patchProject,
    onAccessChange: () => setAccess(getAccessStatus()),
    // 追问发出后才清空输入框——hook 不管输入框，清空的时机由它回调通知
    onQuestionSent: () => setFollowupDraft(''),
  })



  const onExport = async () => {
    if (!project || reportMarkdown === undefined) return
    try {
      await invokeNative('shareText', {
        text: reportMarkdown,
        // 导出哪一版要说清：标题不标的话，用户会以为导出了最新那篇
        title: `数读 · ${project.name}${viewingVersion === undefined ? '' : '（历史版本）'}`,
      })
    } catch (error) {
      toast({
        title: '导出失败',
        description: error instanceof Error ? error.message : '当前环境不支持分享，请到真机使用',
        tone: 'danger',
      })
    }
  }

  /**
   * 分享**纯文本版**。
   *
   * 为什么要有这一份：`shareText` 此前直接发 Markdown 源码，而微信 / 短信 /
   * 邮件都不渲染 Markdown——接收方看到的是一屏 `## 数据质量`、`| 列 | 类型 |`，
   * 第一反应是"这是什么"，第二反应是关掉。报告做得再好，最后这一步全废了。
   * Markdown 版保留给「存进笔记应用」那条路（见 onExport）。
   */
  const onSharePlain = async () => {
    if (!project || reportMarkdown === undefined) return
    try {
      await invokeNative('shareText', {
        text: toShareText(reportMarkdown),
        title: `数读 · ${project.name}${viewingVersion === undefined ? '' : '（历史版本）'}`,
      })
    } catch (error) {
      toast({
        title: '分享失败',
        description: error instanceof Error ? error.message : '当前环境不支持分享，请到真机使用',
        tone: 'danger',
      })
    }
  }

  const onCopyInsight = async () => {
    if (!project?.insight) return
    try {
      await invokeNative('setClipboardData', { data: sanitizedInsight })
      toast({ title: '报告已复制到剪贴板', tone: 'success' })
    } catch {
      toast({ title: '当前环境不支持复制，请到真机使用', tone: 'danger' })
    }
  }

  /** 复制**纯文本版**：剪贴板最常落的点是聊天窗口与邮件正文，那里同样不渲染 Markdown */
  const onCopyPlain = async () => {
    if (reportMarkdown === undefined) return
    try {
      await invokeNative('setClipboardData', { data: toShareText(reportMarkdown) })
      toast({ title: '纯文本报告已复制，可直接粘到聊天或邮件', tone: 'success' })
    } catch {
      toast({ title: '当前环境不支持复制，请到真机使用', tone: 'danger' })
    }
  }

  /* ---------- 项目或数据集不存在的兜底 ---------- */
  // **加载中先显示加载态，不显示"项目不在了"**：本体在 IndexedDB，
  // 读取是异步的。慢盘上把"还在读"渲染成"已删除"是骗用户
  // （实测就是这么错的：第一版直接把 useMemo 换成 state，
  //  首屏必然闪一下空态）。
  if (datasetLoading && dataset === undefined && project !== undefined) {
    return (
      <div className="page">
        <EmptyState
          illustration={<img src={emptyDataIllustration} alt="" className="h-24" />}
          title="正在读取数据…"
          description="数据集存在本机，大文件可能要一两秒"
        />
      </div>
    )
  }
  if (!project || !dataset) {
    return (
      <div className="page">
        <EmptyState
          illustration={<img src={emptyDataIllustration} alt="" className="h-24" />}
          title="项目不在了"
          description="项目可能已删除，或它绑定的数据集已被清除"
          action={
            <Button onClick={() => navigate('/analysis')}>
              <BarChart3 className="size-4" aria-hidden />
              回到项目列表
            </Button>
          }
        />
      </div>
    )
  }

  // 只展示首轮报告之后的问答（首轮报告本体已在上面渲染过）
  const conversation = project.turns.length > 1 ? project.turns.slice(1) : []

  // 报告的历史版本（换风格重新生成时收起来的旧版）。正在查看历史版本时，
  // 下面所有派生——数字溯源、打码、目录——都跟着 activeText 走，
   // 否则用户翻到旧版，看到的还是新版的核对结果。
  const { history: reportHistory, current: currentVersion, viewing: viewingVersion, activeText, onView } =
    useReportVersions(project)

  /**
   * 报告数字溯源：生成完后把报告里的每个数字与数据摘要核对一遍。
   * 这是**机制性**的防幻觉——prompt 里的纪律靠模型自觉，而幻觉的定义就是它不自觉。
   * 不落盘：verifyReport 是纯函数、实测 2ms，刷新后重算即可，省一次存储写入。
   */
  const verification = useMemo(
    () => (activeText ? verifyReport(activeText, buildDatasetBrief(dataset)) : undefined),
    [activeText, dataset],
  )

  /**
   * 净化后的报告正文：把**未通过核对的数字与字段名**替换成 █。
   *
   * 为什么不是只在旁边提示：提示管不住"顺手读一眼就信了"——用户看到的是完整通顺的报告，
   * 未验证的数字混在里面根本无法分辨。打码让它在视觉上就不可能被忽略：
   * 「West 区销售额是 South 区的 █ 倍」读起来就是断的，用户必然回头核对。
   * 想看原文可以主动开开关——把判断权交给用户，但不让问题默认混在正文里。
   *
   * 只打码两类：unsourced（摘要里查不到且无算式）与 fields（数据里没有的字段名）。
   * 算式算错 / 关系算错的数字本身有依据，保留原文，在上方警告里逐条说明。
   */
  /** 兜底的空校验结果：没生成过报告时 verification 是 undefined，
   *  但警告块同时要展示语义问题，不能因此整块不渲染 */
  const emptyVerification: VerificationResult = {
    checked: 0,
    unsourced: [],
    formula: [],
    arithmetic: [],
    relations: [],
    fields: [],
    briefNumbers: 0,
  }
  const reportCheck = verification ?? emptyVerification

  const sanitizedInsight = useMemo(() => {
    if (!activeText || !verification) return activeText
    if (showRawInsight) return activeText
    let text = activeText
    // 语义审查的片段优先打码：归属 / 口径 / 因果错误比"没写算式"更严重
    for (const issue of project.semantic ?? []) {
      text = text.split(issue.quote).join('█'.repeat(Math.max(issue.quote.length, 2)))
    }
    for (const issue of reportCheck.fields) {
      text = maskToken(text, issue.field)
    }
    for (const issue of reportCheck.unsourced) {
      if (issue.value === '') continue
      // 数字必须按完整 token 打码：直接 split/join 会把 '18' 换成 '██'，
      // 连带毁掉 '2018'、'3.18'、'1,180'——那些是**有依据**的数字，
      // 被误打码比不打码更糟（用户会以为整段都不可信）。
      text = maskNumber(text, issue.value)
    }
    return text
  }, [activeText, project.semantic, reportCheck, showRawInsight])

  /**
   * 报告 Markdown 文本。**四个导出 / 复制动作共用这一份构造**——
   * 各写一份的后果是参数悄悄漂移（比如只给一个动作传了 conversation），
   * 用户对比两次导出的内容会发现少了一截追问记录。
   */
  const reportMarkdown = useMemo(() => {
    if (!dataset || !project) return undefined
    // 用净化版：否则导出 / 复制就成了打码的绕过路径，未核对内容直接流出 App
    return buildExportReport({
      dataset,
      insight: sanitizedInsight,
      sources: project.sources,
      projectName: project.name,
      // 追问历史是**跟着当前版本**攒的，导出历史版本时带上会变成两篇报告混排
      conversation: viewingVersion === undefined ? project.turns.slice(1) : [],
      // 头部「分析口径」默认读当前偏好——导出旧版时不传就会写成用户现在的选择
      preferenceNote: viewingVersion === undefined ? undefined : describeVersionPreference(viewingVersion),
    })
  }, [dataset, project, sanitizedInsight, viewingVersion])

  return (
    <div className="page space-y-4">
      {/* 仪表盘头图：项目名 + 数据集摘要 + 指标带 + 迷你趋势 */}
      <DashboardHero
        className="animate-rise-in"
        title={project.name}
        badge="分析项目"
        caption={`${dataset.rows.length} 行 × ${dataset.columns.length} 列 · ${dataset.name} · 导入于 ${formatImportTime(dataset.importedAt)}`}
        hint={distortedStatsHint(dataset)}
      >
        <div className="mt-4 flex gap-6">
          <HeroMetric label="数值列" value={String(numericCount)} />
          <HeroMetric label="文本列" value={String(textCount)} />
        </div>
        {/* 分析时想核原始值：hero 里给一个预览入口 */}
        <div className="mt-3">
          <Button variant="hero-outline" size="sm" onClick={() => setPreviewOpen(true)}>
            <Table2 className="size-4" aria-hidden />
            预览原始数据
          </Button>
        </div>
        {sparkData.length >= 2 && (
          <div className="mt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-label text-hero-muted">
                {/* 数据没有时间列时，"趋势"是按行序排的——写明，免得被当成时间序列读 */}
                {dataset.columns[Math.min(valueIndex, dataset.columns.length - 1)]}（按行序）
              </span>
              <span className="flex items-baseline gap-2">
                <span
                  className={cn(
                    'text-label font-semibold tabular-nums',
                    sparkTrend === 'up'
                      ? 'text-success'
                      : sparkTrend === 'down'
                        ? 'text-danger'
                        : 'text-hero-muted',
                  )}
                >
                  {sparkTrend === 'up' ? '↑' : sparkTrend === 'down' ? '↓' : '→'}
                  {sparkChange !== undefined ? ` ${Math.abs(sparkChange).toFixed(0)}%` : ''}
                </span>
                <span className="text-label tabular-nums text-hero-muted">
                  {formatCompact(Math.min(...sparkData))} ~ {formatCompact(Math.max(...sparkData))}
                </span>
              </span>
            </div>
            <Sparkline data={sparkData} className="mt-1.5" />
          </div>
        )}
      </DashboardHero>

      <AttentionCard dataset={dataset} index={1} onAction={handleAttention} />

      <QualityCard dataset={dataset} index={2} cardRef={qualityCardRef} />
      {/* 分组列与日期列显式传进去：极值定位要知道"哪个对象、哪一期"。
          不传的话定位只剩行号，而本轮补的正是这个 */}
      <OutlierCard dataset={dataset} index={3} groupIndex={categoryIndex} dateIndex={monthIndex} />
      <AnomalyScanCard
        dataset={dataset}
        index={4}
        cardRef={scanCardRef}
        openChainPeriod={chainPeriod}
        onOpenChain={setChainPeriod}
      />
      <CaliberCard
        projectId={project.id}
        index={5}
        revision={caliberRevision}
        onChange={() => setCaliberRevision((value) => value + 1)}
      />

      {/* 列统计 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(6)}>
        <div className="card-head">
          <h2 className="font-display text-title font-semibold tracking-tight text-surface-foreground">列统计</h2>
        </div>
        <div className="card-body">
          <ul>
            {stats.map((stat) => (
              <li key={stat.name} className="list-row items-center gap-2 py-2.5">
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="truncate text-body text-surface-foreground">{stat.name}</span>
                  {stat.type === 'number' && (
                    <Badge tone="primary" className="shrink-0">
                      数值
                    </Badge>
                  )}
                </span>
                <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                  {stat.type === 'number'
                    ? `中位 ${formatCompact(stat.median ?? 0)} · 四分位 ${formatCompact(stat.p25 ?? 0)}~${formatCompact(stat.p75 ?? 0)}`
                    : `${
                        stat.count - (stat.topValues?.[0]?.count ?? 0) === stat.count
                          ? '无高频值'
                          : `最高频 ${stat.topValues?.[0]?.value ?? '—'}（${stat.topValues?.[0]?.count ?? 0} 次）`
                      }`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* 分类对比 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(7)}>
        <div className="card-head flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-title font-semibold tracking-tight text-surface-foreground">分类对比</h2>
          <Segmented
            value={aggMode}
            onChange={setAggMode}
            options={[
              { value: 'sum', label: '求和' },
              { value: 'avg', label: '平均' },
            ]}
          />
        </div>
        <div className="card-body">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPicker('category')}>
              {/* 没有分组维度时给一个可点的占位（categoryIndex = -1），
                  不然按钮是空的，用户不知道点它能选什么 */}
              {categoryIndex < 0 ? '选择分组列' : dataset.columns[Math.min(categoryIndex, dataset.columns.length - 1)]}
            </Button>
            <span className="text-caption text-muted-foreground">按</span>
            <Button variant="outline" size="sm" onClick={() => setPicker('value')}>
              {dataset.columns[Math.min(valueIndex, dataset.columns.length - 1)]}
            </Button>
          </div>
          <div className="mt-3">
            {numericCount === 0 ? (
              <p className="py-6 text-center text-caption text-muted-foreground">
                这份数据没有数值列，无法绘制对比图
              </p>
            ) : categoryIndex < 0 ? (
              <p className="py-6 text-center text-caption text-muted-foreground">
                这份数据没有合适的分组列，点上面的按钮选一列就能对比
              </p>
            ) : barData.length === 0 ? (
              <p className="py-6 text-center text-caption text-muted-foreground">没有可绘制的数据</p>
            ) : (
              <BarChart
                data={barData}
                format={formatCompact}
                onBarClick={(item) => setDrillGroup(item.label)}
              />
            )}

            {/* 分组同比：上面那张图答「哪个组大」，这块答「哪个组最近在跌」。
                两问的答案拼起来才指向动作——superstore 2018-12 整体同比 −13.6%，
                实际是 Corporate −42.3% 拖的，Consumer 与 Home Office 都在涨。 */}
            <GroupYoYBlock report={groupYoY} onDrill={setDrillGroup} />

            {/* 维度交叉：上面那块答"哪个组最近在跌"，这块答"哪个格子既大又划算"。
                两个"最"（行数最多 / 行均最高）不是同一个时必须说出来——
                那正是"薄利多销"与"少量大单"的分界 */}
            <CrossTabBlock report={crossTab} onDrill={setDrillGroup} />

            {/* 分组走势：上面两块各答一个点（最近一期 vs 去年同期、哪个格子划算），
                这块答一条线——哪一组在哪一段时间整体偏离了它自己的常态。
                我报告第 9 章把「Furniture 是长期如此还是某段时间变差」列进
                "答不了的问题"，实测滚动 12 期基线答得了。 */}
            <GroupTrendBlock report={groupTrendReport} onDrill={setDrillGroup} />
          </div>
        </div>
      </div>

      {/* 趋势 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(8)}>
        <div className="card-head">
          <h2 className="font-display text-title font-semibold tracking-tight text-surface-foreground">趋势</h2>
        </div>
        <div className="card-body">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPicker('x')}>
              {dataset.columns[Math.min(xIndex, dataset.columns.length - 1)]}
            </Button>
            <span className="text-caption text-muted-foreground">→</span>
            <Button variant="outline" size="sm" onClick={() => setPicker('value')}>
              {dataset.columns[Math.min(valueIndex, dataset.columns.length - 1)]}
            </Button>
          </div>
          <div className="mt-3">
            {numericCount === 0 || lineData.length === 0 ? (
              <p className="py-6 text-center text-caption text-muted-foreground">
                选择一列数值列即可绘制趋势
              </p>
            ) : (
              <>
                <LineChart data={lineData.slice(0, MAX_SERIES_POINTS)} format={formatCompact} />
                {lineData.length > MAX_SERIES_POINTS && (
                  <p className="mt-1 text-label text-muted-foreground">
                    共 {lineData.length} 个数据点，图中显示前 {MAX_SERIES_POINTS} 个
                  </p>
                )}
              </>
            )}

            {/* 峰谷指出来：折线上肉眼找峰值，48 个点在手机上分不出前两名。
                **从 lineData 算，不从 brief 的月度序列算**——折线是
                buildSeries(xIndex, valueIndex) 的产物，两者口径不同时
                报出来的峰谷会和用户眼前那条线对不上。 */}
            <TrendExtremes
              data={lineData}
              metric={dataset.columns[Math.min(valueIndex, dataset.columns.length - 1)] ?? ''}
            />

            <YoYBlock report={yoyReport} />
          </div>
        </div>
      </div>

      {/* 同一份文件里的其它工作表。放在主表全部分析之后：用户看完了主表，
          才知道"原来这份文件有 21 张、我只看了 1 张"。
          （导入时就算好了概要，此前只有生成报告时模型看得见。） */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(9)}>
        <div className="card-head">
          <h2 className="font-display text-title font-semibold tracking-tight text-surface-foreground">
            其它工作表
          </h2>
        </div>
        <div className="card-body">
          <ExtraSheetsBlock dataset={dataset} />
        </div>
      </div>

      <CorrelationCard dataset={dataset} index={10} />

      {/* AI 洞察 */}
      <div ref={reportCardRef} className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(11)}>
        <div className="flex items-center justify-between gap-2 rounded-t-lg bg-primary-soft px-4 py-3">
          <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-primary">
            <Sparkles className="size-5" aria-hidden />
            AI 洞察
          </h2>
          {/* 行业 × 风格跟着报告走，设置已挪到「分析」页——这里做成入口，改偏好不用翻设置 */}
          <button
            type="button"
            onClick={() => navigate('/analysis')}
            className="flex shrink-0 items-center gap-0.5 rounded-md text-caption text-primary active:opacity-60"
          >
            {getIndustry().label} · {getReportType().label} · {getReportStyle().label}
            <ChevronRight className="size-3.5" aria-hidden />
          </button>
        </div>
        <div className="card-body">
          {/* 行业推荐：数据的列名看起来属于另一个行业时给一键切换——
              选错行业的话，提示词会要求分析数据里根本不存在的指标 */}
          {suggestion && (
            <div className="mb-3 flex items-center gap-2 rounded-md bg-muted px-3 py-2">
              <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
              <p className="min-w-0 flex-1 text-label text-surface-foreground">
                这份数据看起来属于「{INDUSTRY_LABEL[suggestion.industryId]}」
                <span className="text-muted-foreground">（{suggestion.reason}）</span>
              </p>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => {
                  setIndustry(suggestion.industryId)
                  setIndustryRevision((value) => value + 1)
                  toast({ title: `已切换到「${INDUSTRY_LABEL[suggestion.industryId]}」行业`, tone: 'success' })
                }}
              >
                切换
              </Button>
            </div>
          )}
          {/* 已生成过的报告是历史产物：即使现在没配 Key 也照常显示（只是不能追问 / 重生成） */}
          {project.insight !== undefined ? (
            <>
              {/* 长报告（几十章）先在正文前给目录，否则用户在几万字里找不到北 */}
              <div className="mb-3">
                <ReportToc report={activeText} />
              </div>
              {/* 版本切换：换风格重新生成过的项目才看得到 */}
              <ReportVersionBar
                current={currentVersion}
                history={reportHistory}
                viewing={viewingVersion}
                onView={(version) => {
                  onView(version)
                  // 打码开关是**针对某一篇**的：翻到旧版时沿用新版的开关，
                  // 可能正打着码却显示"仍要查看原文"
                  setShowRawInsight(false)
                }}
              />
              {/* 说清这份报告的路径是谁定的：自主规划失败会静默回落到程序骨架，
                  用户看到"自主规划"四个字才知道模型确实自己决定了讲什么 */}
              {project.autonomous === true && (
                <p className="mb-2 text-caption text-muted-foreground">
                  本章节结构由模型根据这份数据自主规划
                </p>
              )}
              <Markdown text={sanitizedInsight} />
              {/* 数字溯源：宁可让用户知道"这些数我没法验证"，也不要让他以为全文都核对过 */}
              {((verification && countHardIssues(reportCheck) > 0) ||
                (project.semantic?.length ?? 0) > 0) && (
                <div className="mt-3 rounded-lg bg-warning-surface px-3 py-2.5">
                  <p className="text-label font-medium text-warning">
                    {(project.semantic?.length ?? 0) > 0
                      ? `语义审查发现 ${project.semantic!.length} 处归属 / 口径 / 因果问题`
                      : describeVerification(reportCheck)}
                  </p>
                  <p className="mt-1 text-caption text-muted-foreground">
                    {reportCheck.unsourced.length +
                      reportCheck.fields.length +
                      (project.semantic?.length ?? 0) >
                      0
                      ? '正文中对应的数字与片段已打码（█），避免未核对内容被直接引用。'
                      : '以下条目由程序逐条核对数据摘要得出。'}
                  </p>
                  {reportCheck.unsourced.length +
                      reportCheck.fields.length +
                      (project.semantic?.length ?? 0) >
                      0 && (
                    <button
                      type="button"
                      onClick={() => setShowRawInsight((value) => !value)}
                      className="mt-1 text-caption font-medium text-warning underline"
                    >
                      {showRawInsight ? '恢复打码显示' : '仍要查看原文'}
                    </button>
                  )}
                  <ul className="mt-1.5 space-y-1">
                    {[
                      ...(project.semantic ?? []).map((issue) => ({
                        key: `s-${issue.quote.slice(0, 12)}`,
                        node: (
                          <>
                            <span className="font-medium text-warning">{issue.kind}</span>：{issue.why} —{' '}
                            <span className="tabular-nums">{issue.quote}</span>
                          </>
                        ),
                      })),
                      ...reportCheck.arithmetic.map((item) => ({
                        key: `a-${item.claimed}-${item.context.slice(0, 12)}`,
                        node: (
                          <>
                            算式写 {item.claimed}，实际应为 {item.expected}：
                            <span className="tabular-nums">{item.context}</span>
                          </>
                        ),
                      })),
                      ...reportCheck.relations.map((item) => ({
                        key: `r-${item.pair}`,
                        node: (
                          <>
                            称「{item.claimed}」，按 {item.pair} 实算应为 {item.expected}：
                            <span className="tabular-nums">{item.context}</span>
                          </>
                        ),
                      })),
                      ...reportCheck.fields.map((item) => ({
                        key: `f-${item.field}`,
                        node: (
                          <>
                            数据里没有「<span className="font-medium text-surface-foreground">{item.field}</span>」这个字段
                          </>
                        ),
                      })),
                      ...reportCheck.unsourced.map((item) => ({
                        key: `u-${item.value}-${item.context.slice(0, 12)}`,
                        node: (
                          <>
                            <span className="font-medium text-surface-foreground">{item.value}</span>
                            {' 未能在数据摘要里验证 — '}
                            {item.context}
                          </>
                        ),
                      })),
                    ]
                      .slice(0, 3)
                      .map((entry) => (
                        <li key={entry.key} className="text-caption text-muted-foreground">
                          {entry.node}
                        </li>
                      ))}
                  </ul>
                  {countHardIssues(reportCheck) + (project.semantic?.length ?? 0) > 3 && (
                    <p className="mt-1 text-caption text-muted-foreground">
                      等共 {countHardIssues(reportCheck) + (project.semantic?.length ?? 0)} 处
                    </p>
                  )}
                </div>
              )}
              {project.sources && project.sources.length > 0 && (
                <div className="mt-3">
                  <p className="text-caption font-medium text-muted-foreground">参考来源</p>
                  <ul className="mt-1.5 space-y-0.5">
                    {project.sources.map((item) => (
                      <li key={item.url}>
                        <button
                          type="button"
                          onClick={() => void invokeNative('openUrl', { url: item.url })}
                          className="flex min-h-tap w-full items-center gap-3 rounded-md text-left active:bg-accent"
                        >
                          <span
                            aria-hidden
                            className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted font-display text-title font-semibold text-muted-foreground"
                          >
                            {sourceHost(item.url)[0] ?? '·'}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-2 text-body text-surface-foreground">
                              {item.title || item.url}
                            </span>
                            <span className="mt-0.5 block truncate text-caption text-muted-foreground">
                              {sourceHost(item.url)}
                            </span>
                          </span>
                          <ExternalLink className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-hairline border-border pt-3">
                <p className="text-caption text-muted-foreground">由开放平台账户扣费</p>
                <Button variant="ghost" size="sm" onClick={() => setReportMoreOpen(true)}>
                  <MoreHorizontal className="size-4" aria-hidden />
                  更多
                </Button>
              </div>
            </>
          ) : !access.ready ? (
            <div>
              <p className="text-label text-muted-foreground">
                {access.needsKey
                  ? '配置 Step API Key 后，即可生成本数据的分析报告'
                  : (access.reason ?? '当前接入方式暂不可用')}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {access.needsKey ? (
                  <Button variant="outline" onClick={() => navigate('/settings')}>
                    去设置 Key
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setProviderId('step-plan')
                      setAccess(getAccessStatus())
                      toast({ title: '已切回开放平台 API', tone: 'success' })
                    }}
                  >
                    切回开放平台 API
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-body text-surface-foreground">联网搜索</p>
                  <p className="mt-0.5 text-label text-muted-foreground">
                    {access.canSearch
                      ? '取网络资料佐证分析，每次检索约 0.04 元'
                      : '联网检索只支持阶跃星辰 Step API，其他服务商需在设置里切换'}
                  </p>
                </div>
                <Switch
                  checked={useWeb && access.canSearch}
                  onChange={setUseWeb}
                  disabled={!access.canSearch}
                />
              </div>
              <Button
                block
                className="mt-3"
                loading={insightLoading}
                onClick={() => void onGenerateInsight(useWeb)}
              >
                <Globe className="size-4" aria-hidden />
                {useWeb && access.canSearch ? '联网生成 AI 洞察' : '生成 AI 洞察'}
              </Button>
              {insightLoading && stage && (
                <p className="mt-2 text-caption text-muted-foreground">
                  {stageText(stage, chapterProgress)}
                </p>
              )}
              {insightError && (
                <InsightError
                  error={insightError}
                  webFailed={webFailed}
                  onRetry={() => void onGenerateInsight(useWeb)}
                  onLocal={() => void onGenerateInsight(false)}
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* 对话：生成过报告就有这张卡。历史问答无 Key 也看得见（同样是历史产物），
          只有"发新问题"需要 Key */}
      {project.insight !== undefined && (
        <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(11)}>
          <div className="card-head flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-surface-foreground">
              <MessageCircleQuestion className="size-5 text-primary" aria-hidden />
              继续追问
            </h2>
            {conversation.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                disabled={followupLoading}
                onClick={() => void onClearConversation()}
              >
                清空对话
              </Button>
            )}
          </div>
          <div className="card-body">
            {/* 口径候选确认条：追问里检出了像"定口径"的话就出现在这里。
                放在对话卡最前面而不是 toast——toast 会自己消失，
                而"要不要存"是需要用户决定的事，它消失就等于默认了"不存" */}
            {caliberHint !== undefined && (
              <div className={conversation.length > 0 ? 'mb-3' : undefined}>
                <CaliberHintBar
                  projectId={project.id}
                  hint={caliberHint}
                  onDismiss={dismissCaliberHint}
                  onSaved={() => {
                    dismissCaliberHint()
                    setCaliberRevision((value) => value + 1)
                  }}
                />
              </div>
            )}
            {conversation.length > 0 && (
              <ul className="space-y-4">
                {groupConversation(conversation).map((group, groupIndex) => (
                  <li key={groupIndex}>
                    <p className="mb-1.5 text-caption font-medium text-muted-foreground">
                      第 {groupIndex + 1} 问
                    </p>
                    <div className="flex justify-end">
                      <p className="max-w-[85%] rounded-lg rounded-tr-sm bg-primary px-3 py-2 text-body text-primary-foreground">
                        {group.question}
                      </p>
                    </div>
                    {group.answer && (
                      <div className="mt-2 rounded-lg rounded-tl-sm bg-muted/60 px-3 py-2">
                        <Markdown text={group.answer} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!access.ready ? (
              <div className={conversation.length > 0 ? 'mt-3 border-t border-hairline border-border pt-3' : undefined}>
                <p className="text-label text-muted-foreground">
                  {access.needsKey
                    ? '配置 Step API Key 后，可以继续针对这份数据追问'
                    : (access.reason ?? '当前接入方式暂不可用')}
                </p>
                {access.needsKey && (
                  <Button variant="outline" className="mt-2" onClick={() => navigate('/settings')}>
                    去设置 Key
                  </Button>
                )}
              </div>
            ) : (
              <>
                {/* 还没有问过问题时，按这份数据的列名给几个快捷问题（点一下直接问） */}
                {conversation.length === 0 && (
                  <div className="mb-3 flex flex-wrap gap-2">
                    {quickQuestions(dataset).map((question) => (
                      <button
                        key={question}
                        type="button"
                        disabled={followupLoading}
                        onClick={() => void onSendFollowup(question)}
                        className="rounded-full border border-border bg-surface px-3 py-1.5 text-caption text-muted-foreground transition-colors duration-fast active:bg-accent disabled:opacity-50"
                      >
                        {question}
                      </button>
                    ))}
                  </div>
                )}
                {followupLoading && (
                  <p className="mt-2 flex items-center gap-1.5 text-caption text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    正在思考…
                  </p>
                )}
                {followupError && (
                  <div className="mt-2 rounded-md bg-danger/10 p-2.5">
                    <p className="text-caption text-danger">{followupError}</p>
                  </div>
                )}

                <div className="mt-3 flex items-end gap-2">
                  <Textarea
                    value={followupDraft}
                    onChange={(event) => setFollowupDraft(event.target.value)}
                    rows={1}
                    placeholder="比如：华南区为什么跑输华东？"
                    aria-label="追问输入框"
                    className="min-h-tap flex-1 resize-none py-2.5"
                    onKeyDown={(event) => {
                      // Enter 发送（Shift+Enter 换行）；输入法是组合态时不触发
                      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !insightLoading && !followupLoading) {
                        event.preventDefault()
                        // 草稿由页面传进去：useInsightFlow 不该知道输入框的存在
                        void onSendFollowup(followupDraft)
                      }
                    }}
                  />
                  <Button
                    size="icon"
                    className="shrink-0"
                    disabled={followupDraft.trim() === '' || insightLoading}
                    loading={followupLoading}
                    onClick={() => void onSendFollowup(followupDraft)}
                    aria-label="发送追问"
                  >
                    {!followupLoading && <Send className="size-4" aria-hidden />}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* 导出 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(12)}>
        <div className="card-head">
          <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-surface-foreground">
            <Share2 className="size-5 text-primary" aria-hidden />
            导出
          </h2>
        </div>
        <div className="card-body">
          <Button block onClick={() => void onExport()}>
            <Share2 className="size-4" aria-hidden />
            导出并分享报告
          </Button>
        </div>
      </div>

      {/* 下钻：点分类对比的任意一根柱子，看这个分类的明细与对比 */}
      <DrillDownDialog
        open={drillGroup !== undefined}
        onClose={() => setDrillGroup(undefined)}
        dataset={dataset}
        groupIndex={categoryIndex}
        valueIndex={valueIndex}
        group={drillGroup ?? ''}
        mode={aggMode}
      />

      {/* 原始数据预览：前 20 行，表头吸顶，数值列右对齐 */}
      <Dialog
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={dataset.name}
        description={`${dataset.rows.length} 行 × ${dataset.columns.length} 列 · 下面显示前 20 行`}
      >
        <div className="scroll-y max-h-80">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-caption">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr>
                  {dataset.columns.map((column, index) => (
                    <th
                      key={index}
                      className="whitespace-nowrap border-b border-border pb-2 pr-3 text-left font-medium text-muted-foreground"
                    >
                      {column}
                      {dataset.columnTypes[index] === 'number' && (
                        <span className="ml-1 font-normal text-primary">数值</span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dataset.rows.slice(0, 20).map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {dataset.columns.map((_, columnIndex) => (
                      <td
                        key={columnIndex}
                        className={
                          dataset.columnTypes[columnIndex] === 'number'
                            ? 'whitespace-nowrap border-b border-border py-2 pr-3 text-right tabular-nums text-surface-foreground'
                            : 'whitespace-nowrap border-b border-border py-2 pr-3 text-surface-foreground'
                        }
                      >
                        {row[columnIndex] === '' ? '—' : row[columnIndex]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Dialog>

      <ColumnPicker
        open={picker !== undefined}
        title={picker === 'category' ? '选择分类列' : picker === 'value' ? '选择数值列' : '选择横轴列'}
        columns={dataset.columns}
        columnTypes={dataset.columnTypes}
        selected={picker === 'category' ? categoryIndex : picker === 'value' ? valueIndex : xIndex}
        onSelect={(index) => {
          if (picker === 'category') setCategoryIndex(index)
          else if (picker === 'value') setValueIndex(index)
          else setXIndex(index)
          toast({ title: `已切换到「${dataset.columns[index]}」`, tone: 'info' })
        }}
        onClose={() => setPicker(undefined)}
      />

      {/* 报告操作面板：重新生成 / 导出分享 / 复制报告 */}
      <ActionSheet
        open={reportMoreOpen}
        title="报告操作"
        actions={[
          {
            key: 'regenerate',
            label: useWeb && access.canSearch ? '联网重新生成' : '重新生成报告',
            icon: RefreshCw,
            disabled: insightLoading || followupLoading,
          },
          { key: 'sharePlain', label: '分享纯文本版', icon: MessageSquare },
          { key: 'export', label: '导出并分享报告', icon: Share2 },
          { key: 'copyPlain', label: '复制纯文本', icon: Copy },
          { key: 'copy', label: '复制 Markdown 原文', icon: FileCode2 },
        ]}
        onSelect={(key) => {
          setReportMoreOpen(false)
          if (key === 'regenerate') void onGenerateInsight(useWeb)
          if (key === 'sharePlain') void onSharePlain()
          if (key === 'export') void onExport()
          if (key === 'copyPlain') void onCopyPlain()
          if (key === 'copy') void onCopyInsight()
        }}
        onClose={() => setReportMoreOpen(false)}
      />
    </div>
  )
}

/** 把 user/assistant 交替的轮次按「问 + 答」分组，方便标「第 N 问」 */
function groupConversation(turns: ProjectTurn[]): { question: string; answer?: string }[] {
  const groups: { question: string; answer?: string }[] = []
  for (const turn of turns) {
    if (turn.role === 'user') {
      groups.push({ question: turn.content })
    } else if (groups.length > 0) {
      groups[groups.length - 1].answer = turn.content
    }
  }
  return groups
}

/** 基于这份数据的列名生成快捷问题（比写死示例更贴合当前数据） */
function quickQuestions(dataset: Dataset): string[] {
  const textColumn = dataset.columns[dataset.columnTypes.findIndex((type) => type === 'text')]
  const numberIndex = dataset.columnTypes.findIndex((type) => type === 'number')
  const numberColumn = dataset.columns[numberIndex]
  const questions: string[] = []
  if (textColumn && numberColumn) questions.push(`哪个${textColumn}的${numberColumn}最高？`)
  if (numberColumn) questions.push(`${numberColumn}的整体趋势如何？`)
  questions.push('有什么异常需要关注？')
  return questions.slice(0, 3)
}

/** AI 洞察失败块：原因 + 重试；联网失败时额外给「仅用本地数据生成」的降级 */function InsightError({
  error,
  webFailed,
  onRetry,
  onLocal,
}: {
  error: string
  webFailed: boolean
  onRetry: () => void
  onLocal: () => void
}) {
  return (
    <div className="mt-3 rounded-md bg-danger/10 p-3">
      <p className="text-caption text-danger">{error}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={onRetry}>
          重试
        </Button>
        {webFailed && (
          <Button variant="ghost" size="sm" onClick={onLocal}>
            仅用本地数据生成
          </Button>
        )}
      </div>
    </div>
  )
}
