import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '@/shared/ui/Toast'
import { confirmDestructive } from '@/shared/lib/confirm'
import type { Dataset } from '@/shared/lib/dataset'
import type { AnalysisProject, ProjectTurn } from '@/shared/lib/project'
import type { ChatTurn } from '@/shared/lib/ai-insight'
import { askFollowup, generateInsight, isGenerating, subscribeGeneration } from '@/shared/lib/ai-insight'
import { extractCaliberHint, listCaliberNotes } from '@/shared/lib/caliber-memory'
import type { ChapterProgress, InsightStage } from '@/shared/lib/ai-insight'
import { getReportStyle } from '@/shared/lib/report-styles'
import { getReportType } from '@/shared/lib/report-types'
import { StepError } from '@/shared/lib/stepfun'
import { SearchError } from '@/shared/lib/stepsearch'

/** 接入方式：生成时用它决定能不能联网 */
export interface InsightAccess {
  canSearch: boolean
}

export interface InsightFlowArgs {
  dataset: Dataset | undefined
  project: AnalysisProject | undefined
  access: InsightAccess
  /** 项目写回（报告 / 来源 / 对话都落在 project 上） */
  onPatch: (patch: Partial<AnalysisProject>) => void
  /** 接入方式可能已在设置页被改过（no-key / unsupported 时调用方重读一次） */
  onAccessChange: () => void
  /** 追问真正发出后回调（页面在这里清空输入框草稿）。
   *  为什么不由 hook 清：草稿存在哪个 state 里是页面的事，hook 不该碰输入框。
   *  时机必须是"通过前置检查之后"——原实现在 return（空内容 / 正在回答）之前
   *  就清空，会把用户还没发出去的内容弄丢。 */
  onQuestionSent?: () => void
}

export interface InsightFlow {
  insightLoading: boolean
  insightError: string | undefined
  stage: InsightStage | undefined
  chapterProgress: ChapterProgress | undefined
  webFailed: boolean
  followupLoading: boolean
  followupError: string | undefined
  /** 追问里检出的口径修正**候选**（用户原话）。是否入库由用户点确认——
   *  见 caliber-memory 文件头纪律 a：不静默存。 */
  caliberHint: string | undefined
  /** 用户否掉了这个候选（本轮不再显示它） */
  dismissCaliberHint: () => void
  onGenerateInsight: (web: boolean) => void
  onSendFollowup: (questionText?: string) => void
  onClearConversation: () => void
}

/**
 * 报告的生成 / 追问 / 清空对话——从 ProjectDetailPage 抽出的有状态部分。
 *
 * 为什么抽：那个页面 1205 行，其中生成与追问占了约 130 行**状态与副作用**，
 * 和渲染逻辑缠在一起。改一个 toast 文案要滚过六百行 JSX 才能找到对应分支。
 *
 * 抽成 hook 后页面只拿 { loading, error, stage, onGenerate… } 去渲染，
 * 生成流程的改动（阶段提示、续写、偏差告警）都在这一个文件里。
 *
 * **注意 projectRef**：生成与追问共用同一个 project，两路并发时后返回的那个
 * 会把前一个的结果覆盖掉。所以 patch 走 ref 而不是 state 快照——等待期间用户
 * 可能刚清空过对话，用快照会把清空结果抹掉。
 */
export function useInsightFlow(args: InsightFlowArgs): InsightFlow {
  const { toast } = useToast()
  const { dataset, project, access, onPatch, onAccessChange, onQuestionSent } = args
  // 初始值读**模块级**的活跃生成登记：用户生成中途返回列表再进入这个项目时，
  // 页面 state 是全新的（false），但那份生成还在跑。不读它按钮就会恢复可点，
  // 再点就是第二个 generateInsight——两次都写 insight 与 savedReports，
  // API 也花两份钱。刷新页面时登记自然清空（任务确实中断），不会误显示加载态。
  const [insightLoading, setInsightLoading] = useState(
    () => dataset !== undefined && isGenerating(dataset),
  )
  // 生成是**跨页面**的：启动它的那个实例可能已经返回列表页卸载了，它的
  // finally 里的 setInsightLoading(false) 作用在已卸载组件上、无效。
  // 所以在位的这个实例要订阅活跃集合变化自己复位，否则按钮永远转圈。
  useEffect(
    () =>
      subscribeGeneration(() => {
        setInsightLoading(dataset !== undefined && isGenerating(dataset))
      }),
    [dataset],
  )
  const [insightError, setInsightError] = useState<string>()
  const [stage, setStage] = useState<InsightStage>()
  const [chapterProgress, setChapterProgress] = useState<ChapterProgress>()
  const [webFailed, setWebFailed] = useState(false)
  const [followupLoading, setFollowupLoading] = useState(false)
  const [followupError, setFollowupError] = useState<string>()
  /** 追问里检出的口径修正**候选**。是否入库由用户点确认决定——
   *  不静默存：用户在对话里说"这个数据不含上海"可能只是在描述现象，
   *  替他存了，下次报告就按一个他没认可的前提写（见 caliber-memory 文件头 a） */
  const [caliberHint, setCaliberHint] = useState<string>()

  const projectRef = useRef(project)
  projectRef.current = project

  const onGenerateInsight = useCallback(
    (web: boolean) => {
      if (!dataset || !project) return
      // 生成与追问共用同一个 project：两路并发时后返回的那个会把前一个的结果覆盖掉，
      // 还可能拿到"针对旧报告"的追问答案，或者把刚生成的问答整段重置掉。
      if (followupLoading) {
        toast({ title: '正在回答追问，稍后再重新生成', tone: 'warning' })
        return
      }
      setInsightLoading(true)
      setInsightError(undefined)
      setWebFailed(false)
      void (async () => {
        try {
          const result = await generateInsight(dataset, {
            useWeb: web && access.canSearch,
            onStage: (next, progress) => {
              setStage(next)
              setChapterProgress(progress)
            },
            // 用户确认过的口径修正必须进 prompt——不带的后果是同一个错误
            // 每轮重新生成再犯一遍（这正是口径记忆要解决的事）
            caliberNotes: listCaliberNotes(project.id),
          })
          // 重新生成前把**旧**报告收进历史版本——否则换风格试一次，上一版就没了。
          // 只在新旧确实不同时收：重复点"重新生成"不该堆一串一模一样的版本。
          const previous = projectRef.current?.insight
          const history =
            previous !== undefined && previous !== result.report
              ? [
                  {
                    // 用**生成那份报告时**的偏好，不是收旧版这一刻的当前偏好
                    styleId: projectRef.current?.insightStyleId ?? '',
                    typeId: projectRef.current?.insightTypeId ?? '',
                    chars: previous.length,
                    savedAt: Date.now(),
                    text: previous,
                  },
                  ...(projectRef.current?.savedReports ?? []),
                ]
              : projectRef.current?.savedReports
          // 新报告 = 新的对话起点：追问历史重置为「首轮报告」一条。
          // savedReports 一并写——它跟着 project 走，刷新后要能读到。
          onPatch({
            insight: result.report,
            // 记下这份报告是用什么偏好生成的——收旧版时要靠它标注，
            // 用当前的会标错（用户可能刚换过偏好）
            insightStyleId: getReportStyle().id,
            insightTypeId: getReportType().id,
            autonomous: result.autonomous,
            sources: result.sources,
            semantic: result.semantic,
            savedReports: history,
            turns: [{ role: 'assistant', content: result.report }],
          })
          setFollowupError(undefined)
          if (result.webFailed) {
            setWebFailed(true)
            toast({
              title: '联网检索失败，已改为仅用数据本身生成',
              description: '报告内容仍然可用；需要外部资料时可稍后重新生成',
              tone: 'warning',
            })
          }
          // 走到这里还标着 truncated，说明已经续写 3 次仍没写完——那是极端情况。
          // 续写本身对用户是透明的（拼成一篇），只有真的写不完才提示。
          if (result.truncated) {
            toast({
              title: '报告非常长，自动续写后仍未写完',
              description: '可以换「简明扼要」风格、或更短的报告类型重新生成',
              tone: 'warning',
            })
          }
          // 目标 vs 实际的偏差只在差得远时说——偏差 20% 以内是正常的（模型有自己的判断），
          // 差一倍以上说明要么目标算错了、要么模型没按目标写，两种情况用户都该知道。
          if (result.targetChars !== undefined && result.actualChars !== undefined) {
            const ratio = result.actualChars / Math.max(result.targetChars, 1)
            if (ratio < 0.5 || ratio > 2) {
              toast({
                title: `报告 ${result.actualChars} 字，目标约 ${result.targetChars} 字`,
                description:
                  ratio < 0.5
                    ? '这份数据可能支撑不起这个篇幅，或模型写得太简——可以换「深度长文」风格重新生成'
                    : '报告比目标长不少——可以换「简明扼要」风格，或更短的报告类型',
                tone: 'warning',
              })
            }
          }
        } catch (error) {
          if (error instanceof StepError && (error.kind === 'no-key' || error.kind === 'unsupported')) {
            // 接入方式在设置页被改过：重读一次，让页面上的不可用提示立刻更新。
            // 由调用方重读——access 是页面自己的 state，hook 不该伸手进去改。
            onAccessChange()
          }
          if (error instanceof SearchError) setWebFailed(true)
          setInsightError(error instanceof Error ? error.message : '生成失败，请重试')
        } finally {
          setInsightLoading(false)
          setStage(undefined)
          setChapterProgress(undefined)
        }
      })()
    },
    [dataset, project, access.canSearch, followupLoading, onPatch, onAccessChange],
  )

  /** 追问：把项目里积累的对话历史交给模型（首轮报告作为第一条 assistant）。
   *  question 缺省时表示"输入框没内容"——调用方（页面）负责把草稿传进来，
   *  因为它才知道草稿存在哪个 state 里。 */
  const onSendFollowup = useCallback(
    (questionText?: string) => {
      const question = (questionText ?? '').trim()
      if (question === '' || !dataset || !project || followupLoading || insightLoading) return
      // 已确定要发：通知页面清草稿。放在这里而不是函数开头，是因为上面三个
      // 提前 return 的情况下内容还没发出去，清了就丢了。
      onQuestionSent?.()
      setFollowupError(undefined)
      // 这一轮像在定口径就给出候选（存不存由用户点，见 caliberHint 注释）
      setCaliberHint(extractCaliberHint(question))
      setFollowupLoading(true)
      // 交给 askFollowup 的是**不含本次问题**的历史——它自己会把 question 作为最后一条
      // user 追加。旧实现先把问题塞进 turns 再传进去，模型连续收到两条一样的 user 消息。
      const history = project.turns
      const asked: ProjectTurn[] = [...history, { role: 'user', content: question }]
      onPatch({ turns: asked })
      void (async () => {
        try {
          const result = await askFollowup(dataset, history as ChatTurn[], question)
          onPatch({ turns: [...asked, { role: 'assistant', content: result.content }] })
          if (result.truncated) {
            toast({ title: '回答达到输出长度上限，可能没说完', tone: 'warning' })
          }
        } catch (error) {
          setFollowupError(error instanceof Error ? error.message : '追问失败，请重试')
          // 回滚掉刚追加的问题；以 ref 为准，避免把等待期间的其它写入一起抹掉
          const latest = projectRef.current
          if (latest) {
            const rest = [...latest.turns]
            const tail = rest[rest.length - 1]
            if (tail?.role === 'user' && tail.content === question) rest.pop()
            onPatch({ turns: rest })
          }
        } finally {
          setFollowupLoading(false)
        }
      })()
    },
    [dataset, project, followupLoading, insightLoading, onPatch, onQuestionSent],
  )

  /** 清空对话：回到「只有首轮报告」的状态（报告本身保留） */
  const onClearConversation = useCallback(async () => {
    if (!project) return
    // 正在生成的回答回来后会写回 turns，把清空结果覆盖掉——先等它结束
    if (followupLoading) {
      toast({ title: '正在生成回答，稍后再清空' })
      return
    }
    const confirmed = await confirmDestructive({
      title: '清空对话',
      content: '将删除这个项目的全部追问记录，首轮报告保留。',
      confirmText: '清空',
    })
    if (!confirmed) return
    const latest = projectRef.current
    const report = latest?.insight
    onPatch({ turns: report ? [{ role: 'assistant', content: report }] : [] })
    toast({ title: '对话已清空', tone: 'success' })
  }, [project, followupLoading, onPatch])

  return {
    insightLoading,
    insightError,
    stage,
    chapterProgress,
    webFailed,
    followupLoading,
    followupError,
    /** 追问里检出的口径修正候选（存不存由用户点确认） */
    caliberHint,
    /** 用户否掉了这个候选（本轮不再显示） */
    dismissCaliberHint: () => setCaliberHint(undefined),
    onGenerateInsight,
    onSendFollowup,
    onClearConversation,
  }
}
