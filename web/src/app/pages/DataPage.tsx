import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChevronRight,
  ClipboardPaste,
  FileSpreadsheet,
  FolderOpen,
  FolderPlus,
  Pencil,
  Table2,
  Trash2,
} from 'lucide-react'

import { invokeNative, BridgeError } from '@/shared/bridge'
import { limitRows, parseDelimited, type ParsedTable } from '@/shared/lib/csv'
import { confirmDestructive } from '@/shared/lib/confirm'
import {
  categoryName,
  createCategory,
  deleteCategory,
  deleteDataset,
  formatImportTime,
  loadDatasetById,
  listCategories,
  listDatasetMetas,
  moveDataset,
  renameCategory,
  renameDataset,
  saveDatasetFile,
  type Dataset,
  type DatasetMeta,
  type ExtraSheetDigest,
  type FullDatasetStats,
} from '@/shared/lib/dataset'
import { SUPPORTED_FORMATS, SUPPORTED_FORMATS_LABEL } from '@/shared/lib/table-file'
import { parseTableFileInWorker } from '@/shared/lib/table-worker'
import { detectPasteKind, parsePasted, type PasteKind } from '@/shared/lib/table-text'
import { createProject, deleteProjectsByDataset, findProjectByDataset, listProjects } from '@/shared/lib/project'
import { Badge } from '@/shared/ui/Badge'
import { Button } from '@/shared/ui/Button'
import { Dialog } from '@/shared/ui/Dialog'
import { Input, Textarea } from '@/shared/ui/Input'
import { ActionSheet } from '@/shared/ui/ActionSheet'
import { EmptyState } from '@/shared/ui/Feedback'
import { useToast } from '@/shared/ui/Toast'
import { SearchInput } from '@/shared/ui/SearchInput'
import { riseIn } from '@/shared/lib/motion'
import { usePageTitle } from '../layout/PageTitle'
import emptyDataIllustration from '@/assets/empty-data.svg'

/** 粘贴探测结果的中文名（输入框下方实时提示） */
const PASTE_KIND_LABEL: Record<PasteKind, string> = {
  csv: 'CSV / TSV',
  json: 'JSON',
  html: 'HTML 表格',
  markdown: 'Markdown 表格',
}

/**
 * 「数据」Tab = 文档库：导入表格、按分类管理、从这里发起分析。
 *
 * 与旧版的区别：旧版是「一个数据集 + 预览」，现在是「多个数据集 + 分类」——
 * 分析不再跟着数据走，而是从数据页选一份文档发起一个独立项目（见 AnalysisPage）。
 */
export function DataPage() {
  usePageTitle('数据')
  const navigate = useNavigate()
  const { toast } = useToast()

  const [metas, setMetas] = useState<DatasetMeta[]>(() => listDatasetMetas())
  const [categories, setCategories] = useState(() => listCategories())
  const [pasteOpen, setPasteOpen] = useState(false)
  const [formatsOpen, setFormatsOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [parseError, setParseError] = useState<string>()
  const [importing, setImporting] = useState(false)
  /** 导入进度文案（多 sheet 大文件解析期间显示；单表 / 小文件不出现） */
  const [importStage, setImportStage] = useState<string>()

  // 行操作面板
  const [activeMeta, setActiveMeta] = useState<DatasetMeta>()
  const [renaming, setRenaming] = useState<DatasetMeta>()
  const [renameDraft, setRenameDraft] = useState('')
  const [moving, setMoving] = useState<DatasetMeta>()
  const [previewing, setPreviewing] = useState<DatasetMeta>()
  // 导入目标分类（默认未分类；选过就记住，连续导入同一类不用每次改）
  const [importCategoryId, setImportCategoryId] = useState('')
  const [pickingImportCategory, setPickingImportCategory] = useState(false)
  // 分类管理
  const [categoryManageOpen, setCategoryManageOpen] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [renamingCategoryId, setRenamingCategoryId] = useState<string>()
  const [categoryRenameDraft, setCategoryRenameDraft] = useState('')
  const [query, setQuery] = useState('')

  // 哪些数据集已经有分析项目：一次算完存成 Set。
  // 旧实现每渲染一行就 findProjectByDataset() 一次，而它内部 listProjects() 会把
  // 全部项目（含完整报告正文）JSON.parse 一遍——数据集一多，列表滚动明显发涩。
  const [analyzedIds, setAnalyzedIds] = useState<Set<string>>(
    () => new Set(listProjects().map((project) => project.datasetId)),
  )

  // 预览用的数据体：本体在 IndexedDB，读取是异步的（见 idb.ts）。
  // 仍按 previewing 缓存一次——直接在 JSX 里调会在每次渲染都读一遍盘
  const [previewDataset, setPreviewDataset] = useState<Dataset | undefined>()
  useEffect(() => {
    if (previewing === undefined) {
      setPreviewDataset(undefined)
      return
    }
    let alive = true
    void loadDatasetById(previewing.id).then((loaded) => {
      if (alive) setPreviewDataset(loaded)
    })
    return () => { alive = false }
  }, [previewing])

  const refresh = () => {
    setMetas(listDatasetMetas())
    setCategories(listCategories())
    setAnalyzedIds(new Set(listProjects().map((project) => project.datasetId)))
  }

  // 从设置页 / 分析页返回时刷新列表（项目可能已在别处建好）
  useEffect(() => {
    const onFocus = () => refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  /** 按分类分组：有分类的按创建顺序，未分类永远在最后；搜索词同时过滤数据集名 */
  const groups = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const match = (meta: DatasetMeta) =>
      keyword === '' || meta.name.toLowerCase().includes(keyword)
    const ordered = [...categories].sort((a, b) => a.createdAt - b.createdAt)
    const knownIds = new Set(ordered.map((category) => category.id))
    const buckets = ordered.map((category) => ({
      id: category.id,
      name: category.name,
      items: metas.filter((meta) => meta.categoryId === category.id && match(meta)),
    }))
    // 指向已删除分类的条目也要有归宿：删掉"导入到"里选中的分类后，
    // 之后导入的数据集 categoryId 仍指向那个已不存在的 id——旧实现建不出桶，
    // 这一行就永远不渲染（用户看到"已导入"，列表里却没有）。
    buckets.push({
      id: '',
      name: '未分类',
      items: metas.filter(
        (meta) => (meta.categoryId === '' || !knownIds.has(meta.categoryId)) && match(meta),
      ),
    })
    // 搜索中只显示有匹配的分组（否则空组头 + 0 徽标会挡住"没有匹配"的提示）；
    // 非搜索时未分类组总显示（它是默认容器，用户要知道东西导进去会落到哪）
    const searching = keyword !== ''
    return buckets.filter((group) =>
      searching ? group.items.length > 0 : group.items.length > 0 || group.id !== '',
    )
  }, [categories, metas, query])

  const totalCount = metas.length

  const commitTable = async (
    table: ParsedTable,
    name: string,
    categoryId = '',
    fullStats?: FullDatasetStats,
    extraSheets?: ExtraSheetDigest[],
  ) => {
    setParseError(undefined)
    try {
      // 只有表头 = 没有可分析的内容。旧实现会存一个 0 行数据集、质量分还是满分，
      // 用户还能对它建项目让 AI 分析空白数据。
      if (table.rows.length === 0) {
        toast({
          title: '这份表格只有表头，没有数据行',
          description: '请检查是否漏选了行，或在表格软件里确认数据区域',
          tone: 'warning',
        })
        return undefined
      }
      // 截断标记来自解析器（各格式统一口径），不是靠行数猜——
      // 旧写法 rows.length >= MAX_ROWS 会把"正好 10000 行"误标成截断，
      // 而 xlsx 这类不截断的格式又会被误标。
      const truncated = table.truncated === true
      const next: Dataset = {
        name,
        importedAt: Date.now(),
        columns: table.columns,
        rows: table.rows,
        columnTypes: table.columnTypes,
        delimiter: table.delimiter,
        truncated,
        sourceRows: fullStats?.totalRows ?? table.rows.length,
        // 全量统计：代表源文件的全部行，不是留下来的前 N 行
        fullStats,
        // 同一文件里其余工作表的概要：监测类文件动辄 20+ 张表，丢掉就只剩 1/21 的信息
        extraSheets: extraSheets !== undefined && extraSheets.length > 0 ? extraSheets : undefined,
      }
      // 本体写 IndexedDB 是异步的：await 之后才知道有没有真的落盘
      const { id, persisted } = await saveDatasetFile(next, categoryId)
      refresh()
      // 截断必须说出来：只分析了前 10000 行，用户不能以为是全量
      const truncNote =
        truncated && table.totalRows !== undefined
          ? `源文件 ${table.totalRows} 行，只导入前 ${table.rows.length} 行`
          : undefined
      if (!persisted) {
        // 本机存储上限装不下：数据本体没落盘，本次其实也用不了（loadDatasetById 读不到）。
        // 弹层保持打开、粘贴内容保留——用户删几列后可以直接重试，不用重新复制一遍。
        toast({
          title: '数据太大，没能保存',
          description: '超出本机存储上限（约 5MB）。请先在表格软件里拆小或删掉部分列后重试',
          tone: 'danger',
        })
        return undefined
      }
      setPasteOpen(false)
      setPasteText('')
      toast({
        title: `已导入 ${table.rows.length} 行 × ${table.columns.length} 列`,
        description: truncNote,
        tone: truncated ? 'warning' : 'success',
      })
      return id
    } catch (error) {
      const message = error instanceof Error ? error.message : '解析失败'
      setParseError(message)
      toast({ title: '导入失败', description: message, tone: 'danger' })
      return undefined
    }
  }

  const acceptImport = (text: string, name: string, categoryId = '') => {
    setParseError(undefined)
    try {
      // 粘贴内容先过探测器：CSV / JSON / HTML / Markdown 四种来源自动分流
      let table
      try {
        table = parsePasted(text)
      } catch (error) {
        // '__csv__' 是探测器的分流暗号：落回 CSV 解析器（引号 / 分隔符探测在那边）
        if (error instanceof Error && error.message === '__csv__') {
          table = parseDelimited(text)
        } else {
          throw error
        }
      }
      // 粘贴路径此前绕过了 10000 行上限：一份 2 万行的 JSON 会原样进内存与 localStorage
      return void commitTable(limitRows(table), name, categoryId)
    } catch (error) {
      const message = error instanceof Error ? error.message : '解析失败'
      setParseError(message)
      toast({ title: '导入失败', description: message, tone: 'danger' })
      return undefined
    }
  }

  const onPickFile = async (categoryId = '') => {
    setImporting(true)
    try {
      const { tempFiles } = await invokeNative('chooseMessageFile', { count: 1, type: 'file' })
      const file = tempFiles[0]
      if (!file) return
      // 二进制整块读：Excel / ODS / docx 都是二进制格式，不能按文本解码
      const response = await fetch(file.path)
      if (!response.ok) throw new Error('读取文件失败')
      const buffer = await response.arrayBuffer()
      const parsed = await parseTableFileInWorker(buffer, file.name, (done, total, current) => {
        // 只在多 sheet 时报告：单表文件这一步一瞬间就过，闪一下反而像卡了
        if (total > 1) setImportStage(`正在读取工作表 ${done}/${total}：${current}`)
      })
      setImportStage(undefined)
      void commitTable(parsed.table, file.name, categoryId, parsed.fullStats, parsed.extraSheets)
    } catch (error) {
      if (error instanceof BridgeError && error.code === 'cancelled') return
      const message =
        error instanceof BridgeError && error.code === 'unsupported'
          ? '当前环境不能选文件，请用「粘贴表格文本」导入'
          : error instanceof Error
            ? error.message
            : '导入失败'
      setParseError(message)
      toast({ title: '导入失败', description: message, tone: 'danger' })
    } finally {
      setImporting(false)
      setImportStage(undefined)
    }
  }

  /** 发起分析：这份数据已有项目就进那个（不重复建），没有才建新的 */
  const onAnalyze = async (meta: DatasetMeta) => {
    setActiveMeta(undefined)
    const dataset = await loadDatasetById(meta.id)
    if (!dataset) {
      toast({ title: '这份数据已不在本机', description: '可能是存储上限导致未保存，请重新导入', tone: 'danger' })
      return
    }
    const project = findProjectByDataset(meta.id) ?? createProject(meta.id, `${meta.name}分析`)
    if (!project) {
      toast({
        title: '本机存储已满，无法新建分析项目',
        description: '先删除一些数据集或分析项目，再试一次',
        tone: 'danger',
      })
      return
    }
    navigate(`/analysis/${project.id}`)
  }

  const onConfirmDelete = async (meta: DatasetMeta) => {
    setActiveMeta(undefined)
    const confirmed = await confirmDestructive({
      title: '删除数据',
      content: `将删除「${meta.name}」及其分析项目，删除后不可恢复。`,
      confirmText: '删除',
    })
    if (!confirmed) return
    deleteProjectsByDataset(meta.id)
    // 本体在 IndexedDB，删除是异步的——await 之后再刷新列表，
    // 否则列表先刷新、本体还没删完，用户会看到一条点开就空的数据
    void deleteDataset(meta.id).then(() => {
      refresh()
      toast({ title: '已删除', tone: 'success' })
    })
  }

  return (
    <div className="page space-y-4">
      {/* 导入区：文档库的主入口 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(0)}>
        <div className="card-head">
          <h2 className="font-display text-title font-semibold tracking-tight text-surface-foreground">导入数据</h2>
        </div>
        <div className="card-body space-y-3">
          {/* 导入目标分类：导入前可见、可改（默认记住上次选的，连续导同一类不用每次点） */}
          <button
            type="button"
            onClick={() => setPickingImportCategory(true)}
            className="flex min-h-tap w-full items-center gap-3 text-left active:bg-accent"
          >
            <span className="flex-1 text-body text-surface-foreground">导入到</span>
            <span className="shrink-0 text-caption text-muted-foreground">
              {categoryName(importCategoryId)}
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
          <div className="flex gap-2">
            <Button className="flex-1" loading={importing} onClick={() => void onPickFile(importCategoryId)}>
              <FileSpreadsheet className="size-4" aria-hidden />
              选择文件
            </Button>
            <Button variant="outline" className="flex-1" onClick={() => setPasteOpen(true)}>
              <ClipboardPaste className="size-4" aria-hidden />
              粘贴文本
            </Button>
          </div>
          {/* 导入进度：多 sheet 的大文件（21 张表的监测文件实测 13 秒以上）在解析期间
              必须让用户知道在干什么，否则看到的是"点了导入然后什么都没发生" */}
          {importStage !== undefined && (
            <p className="text-caption text-muted-foreground" role="status">
              {importStage}
            </p>
          )}
          {/* 格式支持收成一行：完整清单点这行进 Dialog（导入前不需要读完） */}
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 truncate text-caption text-muted-foreground">{SUPPORTED_FORMATS_LABEL}</p>
            <button
              type="button"
              onClick={() => setFormatsOpen(true)}
              className="flex min-h-tap shrink-0 items-center text-caption font-medium text-primary active:opacity-70"
            >
              全部格式
              <ChevronRight className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>
      </div>

      {/* 分类管理入口 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(1)}>
        <button
          type="button"
          onClick={() => setCategoryManageOpen(true)}
          className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-accent"
        >
          <FolderOpen className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex-1 text-body text-surface-foreground">分类管理</span>
          <span className="shrink-0 text-caption text-muted-foreground">
            {categories.length} 个分类 · {totalCount} 份数据
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </div>

      {/* 搜索：数据集多了之后按名字找 */}
      {totalCount > 2 && (
        <div className="animate-rise-in" style={riseIn(2)}>
          <SearchInput value={query} onChange={setQuery} placeholder="搜索数据集" />
        </div>
      )}

      {/* 数据集列表：按分类分组 */}
      {totalCount === 0 ? (
        <EmptyState
          illustration={<img src={emptyDataIllustration} alt="" className="h-24" />}
          title="还没有导入数据"
          description="导入后可以按分类管理，并在「分析」里建项目展开分析"
        />
      ) : (
        groups.map((group, groupIndex) => (
          <div
            key={group.id}
            className="animate-rise-in rounded-lg bg-surface shadow-card"
            style={riseIn(2 + groupIndex)}
          >
            <div className="card-head flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-surface-foreground">
                {group.id === '' ? (
                  <FolderOpen className="size-5 text-muted-foreground" aria-hidden />
                ) : (
                  <FolderOpen className="size-5 text-primary" aria-hidden />
                )}
                {group.name}
              </h2>
              <Badge tone="neutral">{group.items.length}</Badge>
            </div>
            <ul>
              {group.items.map((meta) => {
                // 失真判定要读数据本体（fullStats / sourceRows 在里面），
                // 而本体在 IndexedDB、读是异步的——**渲染路径不能 await**。
                // 改成：点这条时（setActiveMeta → 打开预览）一并读出来判，
                // 列表里只显示 meta 上的 truncated 标记（那个是同步的）。
                const distorted = meta.truncated
                return (
                <li key={meta.id}>
                  <button
                    type="button"
                    onClick={() => setActiveMeta(meta)}
                    className="list-row w-full items-center py-3 text-left active:bg-accent"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body text-surface-foreground">{meta.name}</span>
                      <span className="mt-0.5 block text-caption tabular-nums text-muted-foreground">
                        {meta.rows} 行 × {meta.columns} 列 · {formatImportTime(meta.importedAt)}
                        {meta.ephemeral ? ' · 未保存（超出本机存储上限）' : ''}
                      </span>
                      {/* 统计失真标记：截断过又没有全量统计的旧数据，必须说出来 */}
                      {distorted && (
                        <Badge tone="warning" className="mt-1.5">
                          <AlertTriangle className="size-3" aria-hidden />
                          统计仅基于前 {meta.rows.toLocaleString('zh-CN')} 行
                        </Badge>
                      )}
                      {/* 已有项目就标出来：用户知道点「发起分析」会直接进那个项目 */}
                      {analyzedIds.has(meta.id) && (
                        <Badge tone="primary" className="mt-1.5">
                          已有项目
                        </Badge>
                      )}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                </li>
                )})}
            </ul>
          </div>
        ))
      )}

      {/* 搜索无结果：说清是"没匹配上"，别让用户以为数据没了 */}
      {query.trim() !== '' && groups.length === 0 && (
        <p className="px-6 py-4 text-center text-label text-muted-foreground">
          没有匹配「{query.trim()}」的数据集
        </p>
      )}

      {parseError && totalCount === 0 && (
        <p className="text-center text-caption text-danger">{parseError}</p>
      )}

      {/* 数据集操作面板 */}
      <ActionSheet
        open={activeMeta !== undefined}
        title={activeMeta?.name}
        actions={[
          { key: 'analyze', label: '发起分析', icon: BarChart3 },
          { key: 'preview', label: '预览数据', icon: Table2 },
          { key: 'rename', label: '重命名', icon: Pencil },
          { key: 'move', label: '移动到分类', icon: FolderOpen },
          { key: 'delete', label: '删除', icon: Trash2, destructive: true },
        ]}
        onSelect={(key) => {
          const meta = activeMeta
          setActiveMeta(undefined)
          if (!meta) return
          if (key === 'analyze') void onAnalyze(meta)
          if (key === 'preview') setPreviewing(meta)
          if (key === 'rename') {
            setRenaming(meta)
            setRenameDraft(meta.name)
          }
          if (key === 'move') setMoving(meta)
          if (key === 'delete') void onConfirmDelete(meta)
        }}
        onClose={() => setActiveMeta(undefined)}
      />

      {/* 重命名数据集 */}
      <Dialog
        open={renaming !== undefined}
        onClose={() => setRenaming(undefined)}
        title="重命名"
        description="只改本机显示名，不影响数据内容"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRenaming(undefined)}>
              取消
            </Button>
            <Button
              disabled={renameDraft.trim() === ''}
              onClick={() => {
                if (!renaming) return
                setRenaming(undefined)
                void renameDataset(renaming.id, renameDraft).then((saved) => {
                  refresh()
                  toast(
                    saved
                      ? { title: '已重命名', tone: 'success' }
                      : { title: '重命名没保存成功', description: '本机存储已满，请先删除一些数据', tone: 'danger' },
                  )
                })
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
          aria-label="数据集名称"
          autoComplete="off"
        />
      </Dialog>

      {/* 移动到分类 */}
      <Dialog
        open={moving !== undefined}
        onClose={() => setMoving(undefined)}
        title="移动到分类"
        description={moving ? `「${moving.name}」归到哪个分类` : undefined}
      >
        <ul>
          <li>
            <button
              type="button"
              onClick={() => {
                if (moving) void moveDataset(moving.id, '')
                setMoving(undefined)
                refresh()
              }}
              className="relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left active:bg-accent"
            >
              <span className="flex-1 text-body text-surface-foreground">未分类</span>
              {moving?.categoryId === '' && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
            </button>
          </li>
          {categories.map((category) => (
            <li key={category.id}>
              <button
                type="button"
                onClick={() => {
                  if (moving) void moveDataset(moving.id, category.id)
                  setMoving(undefined)
                  refresh()
                }}
                className="relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0 active:bg-accent"
              >
                <span className="flex-1 text-body text-surface-foreground">{category.name}</span>
                {moving?.categoryId === category.id && (
                  <Check className="size-4 shrink-0 text-primary" aria-hidden />
                )}
              </button>
            </li>
          ))}
        </ul>
      </Dialog>

      {/* 分类管理 */}
      <Dialog
        open={categoryManageOpen}
        onClose={() => {
          setCategoryManageOpen(false)
          setNewCategoryName('')
          setRenamingCategoryId(undefined)
        }}
        title="分类管理"
        description="删除分类时，里面的数据移到「未分类」"
        className="flex max-h-[85dvh] flex-col"
      >
        <div className="scroll-y max-h-[50dvh]">
          {/* 新建分类 */}
          <div className="flex items-center gap-2 pb-3">
            <Input
              value={newCategoryName}
              onChange={(event) => setNewCategoryName(event.target.value)}
              placeholder="新分类名称"
              aria-label="新分类名称"
              autoComplete="off"
            />
            <Button
              className="shrink-0"
              disabled={newCategoryName.trim() === ''}
              onClick={() => {
                createCategory(newCategoryName)
                setNewCategoryName('')
                refresh()
              }}
            >
              <FolderPlus className="size-4" aria-hidden />
              新建
            </Button>
          </div>
          <ul>
            {categories.length === 0 && (
              <li className="py-3 text-label text-muted-foreground">还没有分类，先建一个</li>
            )}
            {categories.map((category) => {
              const count = metas.filter((meta) => meta.categoryId === category.id).length
              const isRenaming = renamingCategoryId === category.id
              return (
                <li
                  key={category.id}
                  className="flex items-center gap-2 border-b border-hairline border-border py-2.5 last:border-b-0"
                >
                  {isRenaming ? (
                    <>
                      <Input
                        value={categoryRenameDraft}
                        onChange={(event) => setCategoryRenameDraft(event.target.value)}
                        aria-label="分类名称"
                        autoComplete="off"
                        className="flex-1"
                      />
                      <Button
                        size="sm"
                        onClick={() => {
                          renameCategory(category.id, categoryRenameDraft)
                          setRenamingCategoryId(undefined)
                          refresh()
                        }}
                      >
                        保存
                      </Button>
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body text-surface-foreground">
                          {category.name}
                        </span>
                        <span className="text-caption text-muted-foreground">{count} 份数据</span>
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setRenamingCategoryId(category.id)
                          setCategoryRenameDraft(category.name)
                        }}
                      >
                        重命名
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          deleteCategory(category.id, '')
                          // 之后导入若还指向这个分类，数据集会落进一个不存在的桶
                          if (importCategoryId === category.id) setImportCategoryId('')
                          refresh()
                          toast({ title: `已删除「${category.name}」，数据移到未分类`, tone: 'success' })
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden />
                        删除
                      </Button>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </Dialog>

      {/* 选择导入目标分类 */}
      <Dialog
        open={pickingImportCategory}
        onClose={() => setPickingImportCategory(false)}
        title="导入到哪个分类"
        description="之后也可以在数据集行里「移动到分类」"
      >
        <ul>
          <li>
            <button
              type="button"
              onClick={() => {
                setImportCategoryId('')
                setPickingImportCategory(false)
              }}
              className="relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left active:bg-accent"
            >
              <span className="flex-1 text-body text-surface-foreground">未分类</span>
              {importCategoryId === '' && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
            </button>
          </li>
          {categories.map((category) => (
            <li key={category.id}>
              <button
                type="button"
                onClick={() => {
                  setImportCategoryId(category.id)
                  setPickingImportCategory(false)
                }}
                className="relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0 active:bg-accent"
              >
                <span className="flex-1 text-body text-surface-foreground">{category.name}</span>
                {importCategoryId === category.id && (
                  <Check className="size-4 shrink-0 text-primary" aria-hidden />
                )}
              </button>
            </li>
          ))}
        </ul>
      </Dialog>

      {/* 数据预览：导入后先看一眼原始表格，再决定要不要分析 */}
      <Dialog
        open={previewing !== undefined}
        onClose={() => setPreviewing(undefined)}
        title={previewing?.name}
        description={
          previewing
            ? `${previewing.rows} 行 × ${previewing.columns} 列 · 下面显示前 20 行`
            : undefined
        }
      >
        {previewing && previewDataset && <DatasetTable dataset={previewDataset} />}
      </Dialog>

      {/* 粘贴表格文本 */}
      <Dialog
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="粘贴表格文本"
        description="从表格软件复制后粘贴到这里，第一行需要是列名"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPasteOpen(false)}>
              取消
            </Button>
            <Button
              disabled={pasteText.trim() === ''}
              onClick={() => acceptImport(pasteText, '粘贴的数据', importCategoryId)}
            >
              解析
            </Button>
          </div>
        }
      >
        <Textarea
          value={pasteText}
          onChange={(event) => setPasteText(event.target.value)}
          rows={8}
          placeholder="月份,销售额,订单数"
          aria-label="表格文本"
        />
        {pasteText.trim() !== '' && (
          <p className="mt-2 flex items-center gap-1.5 text-label text-muted-foreground">
            识别为
            <Badge tone="primary">{PASTE_KIND_LABEL[detectPasteKind(pasteText)]}</Badge>
          </p>
        )}
        {pasteText.trim() === '' && (
          <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-2.5 text-caption leading-relaxed text-muted-foreground">
            {`月份,销售额,订单数\n1月,12000,340\n2月,15800,402`}
          </pre>
        )}
        {parseError && <p className="mt-2 text-caption text-danger">{parseError}</p>}
      </Dialog>

      {/* 全部格式 */}
      <Dialog
        open={formatsOpen}
        onClose={() => setFormatsOpen(false)}
        title="支持的格式"
        description="不支持 WPS .et 与 PDF，请另存为 .xlsx 或 CSV"
      >
        <ul className="stagger-list">
          {SUPPORTED_FORMATS.map((format) => (
            <li
              key={format.label}
              className="flex items-center justify-between gap-3 border-b border-hairline border-border py-2.5 last:border-b-0"
            >
              <span className="text-body text-surface-foreground">{format.label}</span>
              <span className="shrink-0 text-label tabular-nums text-muted-foreground">
                {format.extensions}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-label text-muted-foreground">数据只保存在本机，不上传</p>
      </Dialog>
    </div>
  )
}

/** 数据预览表格：前 20 行，表头吸顶，数值列右对齐（与旧版预览同规格） */
function DatasetTable({ dataset }: { dataset: Dataset | undefined }) {
  if (!dataset) {
    return <p className="py-6 text-center text-label text-muted-foreground">这份数据已不在本机</p>
  }
  const rows = dataset.rows.slice(0, 20)
  return (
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
            {rows.map((row, rowIndex) => (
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
  )
}
