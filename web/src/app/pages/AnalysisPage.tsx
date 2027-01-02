import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BarChart3, Check, ChevronRight, FolderOpen, MessageCircleQuestion, Pencil, Plus, Trash2 } from 'lucide-react'

import { confirmDestructive } from '@/shared/lib/confirm'
import {
  categoryName,
  listAvailableDatasets,
  listDatasetMetas,
} from '@/shared/lib/dataset'
import {
  createProject,
  deleteProject,
  listProjects,
  renameProject,
  type AnalysisProject,
} from '@/shared/lib/project'
import {
  getIndustry,
  groupedIndustries,
  setIndustry,
} from '@/shared/lib/industries'
import { getReportStyle, REPORT_STYLES, setReportStyle } from '@/shared/lib/report-styles'
import { getReportType, REPORT_TYPES, setReportType } from '@/shared/lib/report-types'
import { recommendIndustry } from '@/shared/lib/industry-match'
import { INDUSTRIES } from '@/shared/lib/industries'

/** 行业 id → 中文名（从 INDUSTRIES 派生，避免两份名单不同步） */
const REPORT_INDUSTRY_LABEL: Record<string, string> = Object.fromEntries(
  INDUSTRIES.map((item) => [item.id, item.label]),
)
import { Badge } from '@/shared/ui/Badge'
import { Button } from '@/shared/ui/Button'
import { Dialog } from '@/shared/ui/Dialog'
import { EmptyState } from '@/shared/ui/Feedback'
import { Input } from '@/shared/ui/Input'
import { ActionSheet } from '@/shared/ui/ActionSheet'
import { useToast } from '@/shared/ui/Toast'
import { SearchInput } from '@/shared/ui/SearchInput'
import { cn } from '@/shared/lib/cn'
import { riseIn } from '@/shared/lib/motion'
import { usePageTitle } from '../layout/PageTitle'
import emptyDataIllustration from '@/assets/empty-data.svg'

/**
 * 「分析」Tab = 项目列表：每个项目绑定一份数据集，点进去是它的工作区
 * （统计 / 图表 / AI 洞察 / 对话，见 ProjectDetailPage）。
 *
 * 一个数据集默认对应一个项目；也允许对同一份数据建多个项目（比如一个看整体、
 * 一个专盯某一列），项目之间互不影响。
 *
 * 「分析偏好」（行业类型 × 报告类型 × 报告风格）也在这里：它们是**分析时**才起作用的配置，
 * 放在分析页比埋在设置里更贴近实际操作——报告文风与行业口径跟着分析走，
 * 接入方式与 Key 才归设置页。
 */
export function AnalysisPage() {
  usePageTitle('分析')
  const navigate = useNavigate()
  const { toast } = useToast()

  const [projects, setProjects] = useState<AnalysisProject[]>(() => listProjects())
  const [pickingDataset, setPickingDataset] = useState(false)
  const [activeProject, setActiveProject] = useState<AnalysisProject>()
  const [renaming, setRenaming] = useState<AnalysisProject>()
  const [renameDraft, setRenameDraft] = useState('')
  const [query, setQuery] = useState('')
  const [industryPickerOpen, setIndustryPickerOpen] = useState(false)
  const [stylePickerOpen, setStylePickerOpen] = useState(false)
  const [typePickerOpen, setTypePickerOpen] = useState(false)

  const refresh = () => setProjects(listProjects())

  // 行业 / 风格与接入配置一样「读时计算」：本地存储是唯一真源，每次渲染重读。
  // 不缓存进 state——缓存就要在每个 setter 后手动同步，漏一处就出现"存了但界面没变"
  const industry = getIndustry()
  const reportType = getReportType()
  const reportStyle = getReportStyle()

  // 项目 → 数据集元信息（数据集可能已被删：那时项目显示"数据集已删除"）
  const metaMap = useMemo(() => {
    const map = new Map(listDatasetMetas().map((meta) => [meta.id, meta]))
    return map
  }, [projects])

  // 数据体只在 projects 变化（新建 / 删除）时重读：这份列表要读每份数据集的本体，
  // 放渲染体里会让切搜索词、开弹窗这类纯 UI 更新也跟着重读盘。
  // **本体在 IndexedDB，读是异步的**（见 idb.ts），所以用 state + effect
  const [datasets, setDatasets] = useState<Awaited<ReturnType<typeof listAvailableDatasets>>>([])
  const [datasetsLoaded, setDatasetsLoaded] = useState(false)
  useEffect(() => {
    let alive = true
    void listAvailableDatasets().then((loaded) => {
      if (alive) {
        setDatasets(loaded)
        setDatasetsLoaded(true)
      }
    })
    return () => { alive = false }
  }, [projects])

  /** 搜索：项目名与数据集名都参与匹配（数据集名才能区分同名的项目） */
  const visibleProjects = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (keyword === '') return projects
    return projects.filter((project) => {
      const meta = metaMap.get(project.datasetId)
      return (
        project.name.toLowerCase().includes(keyword) ||
        (meta?.name ?? '').toLowerCase().includes(keyword)
      )
    })
  }, [projects, query, metaMap])

  const onNewProject = (datasetId: string) => {
    const meta = metaMap.get(datasetId)
    const project = createProject(datasetId, `${meta?.name ?? '数据'}分析`)
    if (!project) {
      toast({
        title: '本机存储已满，无法新建分析项目',
        description: '先删除一些数据集或分析项目，再试一次',
        tone: 'danger',
      })
      return
    }
    setPickingDataset(false)
    navigate(`/analysis/${project.id}`)
  }

  const onConfirmDelete = async (project: AnalysisProject) => {
    setActiveProject(undefined)
    const confirmed = await confirmDestructive({
      title: '删除项目',
      content: `将删除「${project.name}」及其对话记录，数据集本身保留。`,
      confirmText: '删除',
    })
    if (!confirmed) return
    deleteProject(project.id)
    refresh()
    toast({ title: '已删除项目', tone: 'success' })
  }

  return (
    <div className="page space-y-4">
      {/* 新建项目：没有数据集时引导先去导入。
          数据集本体在 IndexedDB 异步读：已知有元数据但本体还没回来时先给加载占位，不先闪「还没有可分析的数据」。 */}
      {!datasetsLoaded && metaMap.size > 0 ? (
        <div
          className="animate-pulse rounded-lg bg-surface p-5 text-center text-label text-muted-foreground shadow-card"
          role="status"
        >
          正在读取数据…
        </div>
      ) : datasets.length === 0 ? (
        <EmptyState
          illustration={<img src={emptyDataIllustration} alt="" className="h-24" />}
          title="还没有可分析的数据"
          description="先到「数据」页导入一份表格"
          action={
            <Button onClick={() => navigate('/')}>
              <FolderOpen className="size-4" aria-hidden />
              去导入数据
            </Button>
          }
        />
      ) : (
        <div className="animate-rise-in" style={riseIn(0)}>
          <Button block onClick={() => setPickingDataset(true)}>
            <Plus className="size-4" aria-hidden />
            新建分析项目
          </Button>
        </div>
      )}

      {/* 分析偏好：行业 × 类型 × 风格。新建项目之前先看一眼报告会长成什么样 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(1)}>
        <div className="card-head">
          <h2 className="font-display text-title font-semibold tracking-tight text-surface-foreground">分析偏好</h2>
        </div>
        <div className="card-body space-y-3">
          <button
            type="button"
            onClick={() => setIndustryPickerOpen(true)}
            className="flex min-h-tap w-full items-center gap-3 text-left active:bg-accent"
          >
            <span className="flex-1 text-body text-surface-foreground">行业类型</span>
            <span className="shrink-0 text-caption text-muted-foreground">{industry.label}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setStylePickerOpen(true)}
            className="flex min-h-tap w-full items-center gap-3 border-t border-hairline border-border pt-3 text-left active:bg-accent"
          >
            <span className="flex-1 text-body text-surface-foreground">报告风格</span>
            <span className="shrink-0 text-caption text-muted-foreground">{reportStyle.label}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setTypePickerOpen(true)}
            className="flex min-h-tap w-full items-center gap-3 border-t border-hairline border-border pt-3 text-left active:bg-accent"
          >
            <span className="flex-1 text-body text-surface-foreground">报告类型</span>
            <span className="shrink-0 text-caption text-muted-foreground">{reportType.label}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </div>
      </div>

      {/* 搜索：项目多了之后按名字找 */}
      {projects.length > 2 && (
        <div className="animate-rise-in" style={riseIn(2)}>
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="搜索项目或数据集"
          />
        </div>
      )}

      {/* 项目列表 */}
      {projects.length > 0 && (
        <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(3)}>
          <div className="card-head flex items-center justify-between gap-2">
            <h2 className="font-display text-title font-semibold tracking-tight text-surface-foreground">
              分析项目
            </h2>
            <Badge tone="neutral">{projects.length}</Badge>
          </div>
          <ul>
            {visibleProjects.map((project) => {
              const meta = metaMap.get(project.datasetId)
              const orphan = meta === undefined
              return (
                <li key={project.id}>
                  <button
                    type="button"
                    onClick={() => setActiveProject(project)}
                    className="list-row w-full items-center py-3 text-left active:bg-accent"
                  >
                    <BarChart3
                      className={cn('size-5 shrink-0', orphan ? 'text-muted-foreground' : 'text-primary')}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body text-surface-foreground">{project.name}</span>
                      <span className="mt-0.5 block text-caption tabular-nums text-muted-foreground">
                        {orphan
                          ? '数据集已删除'
                          : `${meta.name} · ${meta.rows} 行 × ${meta.columns} 列 · ${categoryName(meta.categoryId)}`}
                      </span>
                    </span>
                    {project.insight !== undefined && !orphan && (
                      <Badge tone="primary" className="shrink-0">
                        <MessageCircleQuestion className="size-3" aria-hidden />
                        {(() => {
                          // turns[0] 是首轮报告，之后的问答成对出现——除以 2 才是轮数
                          const rounds = Math.floor(Math.max(project.turns.length - 1, 0) / 2)
                          return rounds > 0 ? `${rounds} 轮对话` : '已生成报告'
                        })()}
                      </Badge>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
          {visibleProjects.length === 0 && (
            <p className="px-6 py-4 text-center text-label text-muted-foreground">
              没有匹配「{query.trim()}」的项目
            </p>
          )}
        </div>
      )}

      {/* 项目操作面板 */}
      <ActionSheet
        open={activeProject !== undefined}
        title={activeProject?.name}
        actions={[
          { key: 'open', label: '进入项目', icon: BarChart3 },
          { key: 'rename', label: '重命名', icon: Pencil },
          { key: 'delete', label: '删除项目', icon: Trash2, destructive: true },
        ]}
        onSelect={(key) => {
          const project = activeProject
          setActiveProject(undefined)
          if (!project) return
          if (key === 'open') navigate(`/analysis/${project.id}`)
          if (key === 'rename') {
            setRenaming(project)
            setRenameDraft(project.name)
          }
          if (key === 'delete') void onConfirmDelete(project)
        }}
        onClose={() => setActiveProject(undefined)}
      />

      {/* 重命名项目 */}
      <Dialog
        open={renaming !== undefined}
        onClose={() => setRenaming(undefined)}
        title="重命名项目"
        description="只改项目名，不影响数据集"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRenaming(undefined)}>
              取消
            </Button>
            <Button
              disabled={renameDraft.trim() === ''}
              onClick={() => {
                const saved = renaming ? renameProject(renaming.id, renameDraft) : true
                setRenaming(undefined)
                refresh()
                toast(
                  saved
                    ? { title: '已重命名', tone: 'success' }
                    : { title: '重命名没保存成功', description: '本机存储已满，请先删除一些项目', tone: 'danger' },
                )
              }}
            >
              保存
            </Button>
          </div>
        }
      >
        <Input
          value={renameDraft}
          onChange={(event) => setRenameDraft(event.target.value)}
          aria-label="项目名称"
          autoComplete="off"
        />
      </Dialog>

      {/* 选择数据集：新建项目的第一步 */}
      <Dialog
        open={pickingDataset}
        onClose={() => setPickingDataset(false)}
        title="选择要分析的数据"
        description="同一份数据可以建多个项目，互不影响"
        className="flex max-h-[85dvh] flex-col"
      >
        <div className="scroll-y max-h-[55dvh]">
          <ul>
            {datasets.map(({ meta, dataset }) => (
              <li key={meta.id}>
                <button
                  type="button"
                  onClick={() => onNewProject(meta.id)}
                  className="relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0 active:bg-accent"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body text-surface-foreground">{meta.name}</span>
                    <span className="mt-0.5 block text-label tabular-nums text-muted-foreground">
                      {dataset.rows.length} 行 × {dataset.columns.length} 列 ·{' '}
                      {categoryName(meta.categoryId)}
                    </span>
                  </span>
                  {/* 推荐行业：选数据集时就看清该配哪个行业，别等生成报告才发现口径不对 */}
                  {(() => {
                    const rec = recommendIndustry(dataset.columns)
                    if (rec.industryId === 'general') return null
                    const label = REPORT_INDUSTRY_LABEL[rec.industryId]
                    return (
                      <Badge tone="neutral" className="shrink-0">
                        建议 {label}
                      </Badge>
                    )
                  })()}
                  <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>

      {/* 行业类型：AI 报告按该行业的指标口径、格式与文风输出 */}
      <Dialog
        open={industryPickerOpen}
        onClose={() => setIndustryPickerOpen(false)}
        title="选择行业类型"
        description="AI 报告会按该行业的指标口径、格式与文风输出"
        className="flex max-h-[85dvh] flex-col"
      >
        <div className="scroll-y max-h-[60dvh]">
          {groupedIndustries().map((group, groupIndex) => (
            <div key={group.category} className={groupIndex > 0 ? 'mt-2' : undefined}>
              {/* 分组标题吸顶：47 个行业滚到哪都知道自己在哪个大类里 */}
              <p className="sticky top-0 z-10 bg-surface py-1.5 text-label font-medium text-muted-foreground">
                {group.category}
              </p>
              <ul className="stagger-list">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setIndustry(item.id)
                        setIndustryPickerOpen(false)
                        toast({ title: `已切换到「${item.label}」行业规范`, tone: 'success' })
                      }}
                      className={cn(
                        'relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0',
                        industry.id === item.id ? 'bg-muted/60' : 'active:bg-accent',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            'block text-body text-surface-foreground',
                            industry.id === item.id && 'font-medium',
                          )}
                        >
                          {item.label}
                        </span>
                        <span className="mt-0.5 block text-label text-muted-foreground">
                          {item.hint}
                        </span>
                      </span>
                      {industry.id === item.id && (
                        <Check className="size-4 shrink-0 text-primary" aria-hidden />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Dialog>

      {/* 报告风格：决定文风与篇幅，与行业类型自由组合 */}
      <Dialog
        open={stylePickerOpen}
        onClose={() => setStylePickerOpen(false)}
        title="选择报告风格"
        description="风格决定文风与篇幅，与行业类型自由组合"
        className="flex max-h-[85dvh] flex-col"
      >
        <div className="scroll-y max-h-[55dvh]">
          <ul className="stagger-list">
            {REPORT_STYLES.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    setReportStyle(item.id)
                    setStylePickerOpen(false)
                    toast({ title: `已切换到「${item.label}」风格`, tone: 'success' })
                  }}
                  className={cn(
                    'relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0',
                    reportStyle.id === item.id ? 'bg-muted/60' : 'active:bg-accent',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        'block text-body text-surface-foreground',
                        reportStyle.id === item.id && 'font-medium',
                      )}
                    >
                      {item.label}
                    </span>
                    <span className="mt-0.5 block text-label text-muted-foreground">{item.hint}</span>
                  </span>
                  {reportStyle.id === item.id && (
                    <Check className="size-4 shrink-0 text-primary" aria-hidden />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>

      {/* 报告类型：决定产出的体裁与形态（章节结构 / 信息密度 / 篇幅） */}
      <Dialog
        open={typePickerOpen}
        onClose={() => setTypePickerOpen(false)}
        title="选择报告类型"
        description="类型决定报告的形态：章节结构、信息密度与篇幅"
        className="flex max-h-[85dvh] flex-col"
      >
        <div className="scroll-y max-h-[55dvh]">
          <ul className="stagger-list">
            {REPORT_TYPES.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    setReportType(item.id)
                    setTypePickerOpen(false)
                    toast({ title: `已切换到「${item.label}」`, tone: 'success' })
                  }}
                  className={cn(
                    'relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0',
                    reportType.id === item.id ? 'bg-muted/60' : 'active:bg-accent',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        'block text-body text-surface-foreground',
                        reportType.id === item.id && 'font-medium',
                      )}
                    >
                      {item.label}
                    </span>
                    <span className="mt-0.5 block text-label text-muted-foreground">{item.hint}</span>
                  </span>
                  {reportType.id === item.id && (
                    <Check className="size-4 shrink-0 text-primary" aria-hidden />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
    </div>
  )
}
