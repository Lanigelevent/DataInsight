/* =============================================================================
 * 数据集：类型、统计摘要、聚合与本地持久化
 *
 * 数据只存本机（localStorage）：这是个人数据分析场景，用户没要求云同步就不接后端。
 * ========================================================================== */

import { storage } from './storage'
import { idb, type KeyValueStore } from './idb'
import { clearAllChapterDrafts, clearChapterDraftsForDataset } from './chapter-draft'
import { parseNumber, type ColumnType } from './csv'
import { clearAllProjects } from './project'

export interface Dataset {
  /** 来源名（文件名或「粘贴的数据」） */
  name: string
  importedAt: number
  columns: string[]
  rows: string[][]
  columnTypes: ColumnType[]
  delimiter: string
  /** 导入时是否触发了行数截断 */
  truncated?: boolean
  /** 源文件的总行数（截断前的真实行数；未截断时等于 rows.length） */
  sourceRows?: number
  /**
   * **全量统计**：基于源文件全部行算出的统计，不是基于保留下来的前 N 行。
   *
   * 为什么需要它：导入时为了塞进 localStorage 只保留前 10000 行，
   * 于是 100 万行的文件，均值 / 分组 / 月度序列全都只反映前 1 万行——
   * 剩下 99 万行的信息在进入算法之前就丢了，模型拿到的是一份"失真的全量结论"。
   * 业界处理超大 CSV 的正解是「本地预计算全量指标，再喂给模型解释」
   * （见 PHP中文网 / Claude 超大 CSV 实操、DEV Community 的 context engineering），
   * 这个字段就是那个预计算结果：体积只有几 KB，却能代表全部行。
   */
  fullStats?: FullDatasetStats
  /**
   * **同一文件里其余工作表的概要**（仅多 sheet 的 Excel / ODS / Numbers 有）。
   *
   * 为什么进 Dataset：参照的人工监测总结报告是 12.3 万字，信息来自 21 张工作表。
   * 旧实现只取第一张表，其余 20 张连读都没读——报告的信息量上限因此被压到
   * 1/21，之后扩 brief、分章都只是在把 1/21 的信息写长。
   * 概要只有几 KB（列清单 + 数值列量级 + 文本列分组结构），却是那 20 张表的
   * 全部可引用内容。字段结构与 spreadsheet.ts 的 SheetDigest 一致，这里不反向依赖它。
   */
  extraSheets?: ExtraSheetDigest[]
}

/** 一张非主表的概要（与 spreadsheet.ts 的 SheetDigest 同构） */
export interface ExtraSheetDigest {
  name: string
  rows: number
  columns: string[]
  numeric: { name: string; mean: number; min: number; max: number }[]
  groups: { column: string; top: { label: string; count: number }[] }[]
  head: string[][]
  /** 观测日期列个数（监测宽表把每个日期做成一列，实测一张表能有一千多列） */
  dateColumns: number
  dateRange?: [string, string]
}

/** 全量统计：导入时一次性算好并固化，之后所有分析都以它为准 */
export interface FullDatasetStats {
  /** 参与统计的有效行数（源文件口径） */
  validRows: number
  /** 源文件总行数 */
  totalRows: number
  /** 有效单元格占比 0–1 */
  density: number
  /** 每列的统计（与 ColumnStat 同构，但是全量口径） */
  columns: ColumnStat[]
  /** 主分组维度的全量分组求和 */
  grouped?: { dimension: string; metric: string; items: { label: string; value: number; share: number; count: number }[] }
  /** 全量月度序列（有时间列时） */
  monthly?: { metric: string; points: { label: string; sum: number; count: number }[] }
  /**
   * **按月 × 维度**的全量合计。
   *
   * 为什么必须有：异常扫描的时序突变与结构突变、归因链的维度层，都建立在
   * "哪一期哪个组是多少"上。此前只有全期的 `grouped`（分不出是哪个月）
   * 与全量的 `monthly`（分不出是哪个组），于是这层只能拿**截断后的行**算——
   * 10 万行的数据集会报出"这个月变了"，而实际是"前 1 万行里这个月变了"。
   *
   * 体积：按 MAX_MBG_GROUPS × MAX_MBG_MONTHS 封顶，实测 superstore
   * 48 月 × 3 组 = 144 格、约 4KB。存的是聚合结果而非原始行，
   * 所以再大的数据集这一层也只有几 KB。
   */
  monthlyByGroup?: {
    dimension: string
    metric: string
    /** 维度值（按全期合计降序，取前 MAX_MBG_GROUPS 个） */
    groups: string[]
    /** 每月一格：cells[i] 对应 groups[i] 的合计；count 是该月参与行数 */
    points: { label: string; cells: number[]; count: number }[]
  }
  /** 全量相关性 top N */
  correlations?: { a: string; b: string; r: number; n: number }[]
  /**
   * 关键数值列的最值定位（全量口径）。
   *
   * 为什么必须全量算、不能等 brief 时再算：导入时行本只留前 N 行，
   * 拿截断后的行去定位极值，会指向一个**不是真正极值**的行——
   * 而列统计的最大值是全量的，两个数打架就是自相矛盾。
   */
  extremes?: ExtremePair[]
}

/* -----------------------------------------------------------------------------
 * 多数据集与分类（「数据」Tab = 文档库）
 *
 * 存储分两层，避免一个大数据集把整个库拖垮：
 *   datasets.index     每条数据集的元信息（不含数据本体）
 *   dataset.<id>       数据本体（列 + 行），按 id 单独存、单独删
 * 索引里带 ephemeral 标记的条目表示"数据本体没存下"（超出本机 5MB 上限）——
 * 本次会话可见，刷新后 loadDatasetById 读不到，列表加载时过滤掉。
 * -------------------------------------------------------------------------- */

/** 旧版单数据集的存储键（迁移用） */
const LEGACY_KEY = 'dataset'
const INDEX_KEY = 'datasets.index'
const CATEGORIES_KEY = 'datasets.categories'
const DATA_PREFIX = 'dataset.'
/** IndexedDB 里用的完整键。**与 localStorage 的完整键保持一致**（`app.` 是
 *  storage 模块统一加的前缀）——两处用同一个键名，迁移时不必换算，
 *  出问题查盘时也对得上。 */
const BLOB_KEY = (id: string): string => `${'app.'}${DATA_PREFIX}${id}`

/** 数据分类（文档库里的文件夹） */
export interface DataCategory {
  id: string
  name: string
  createdAt: number
}

/** 数据集元信息：列表用，不带数据本体 */
export interface DatasetMeta {
  id: string
  name: string
  /** 所属分类 id；'' = 未分类 */
  categoryId: string
  importedAt: number
  rows: number
  columns: number
  truncated: boolean
  /** 数据本体没存下（超本机存储上限）：仅本次会话可见 */
  ephemeral?: boolean
}

/** 落盘的数据集 = 数据集本体 + 分类归属 */
export interface StoredDataset extends Dataset {
  id: string
  categoryId: string
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function listDatasetMetas(): DatasetMeta[] {
  const raw = storage.get<unknown>(INDEX_KEY, [])
  const metas = Array.isArray(raw)
    ? raw.filter((meta): meta is DatasetMeta =>
        typeof meta === 'object' && meta !== null && typeof (meta as { id?: unknown }).id === 'string')
    : []
  if (!Array.isArray(raw) || metas.length !== raw.length) {
    // 索引被写坏（非数组/夹着 null 或非对象）时自愈重写，避免数据页每次进来都在 useState 里崩掉。
    storage.set(INDEX_KEY, metas)
  }
  // 旧版本会把"没落盘"的数据集也写进索引（ephemeral），它们点开必然读不到——
  // 这里顺手过滤掉，让用户升级后不再看到幽灵行
  if (metas.some((meta) => meta.ephemeral === true)) {
    const alive = metas.filter((meta) => meta.ephemeral !== true)
    storage.set(INDEX_KEY, alive)
    return alive
  }
  return metas
}

export function listCategories(): DataCategory[] {
  const categories = storage.get<DataCategory[]>(CATEGORIES_KEY, [])
  return Array.isArray(categories) ? categories : []
}

/** 分类名（'' = 未分类；分类被删后也回落未分类） */
export function categoryName(categoryId: string): string {
  if (categoryId === '') return '未分类'
  return listCategories().find((item) => item.id === categoryId)?.name ?? '未分类'
}

/**
 * 读一个数据集的本体。
 *
 * **异步**：本体存在 IndexedDB（见 idb.ts 的说明——localStorage 装不下
 * 一个 10000 行的表）。读取顺序是 IDB → localStorage：
 *   - IDB 命中：正常路径
 *   - IDB 未命中但 localStorage 有：**升级前的老数据**。读出来之后
 *     顺手搬进 IDB（惰性迁移），用户第二次打开就走新路径，
 *     而 localStorage 里那份留着不删——搬成功后再删更安全
 *
 * `store` 参数只为测试可注入（node 环境没有 IndexedDB），生产不传。
 */
export async function loadDatasetById(
  id: string,
  store: KeyValueStore = idb,
): Promise<Dataset | undefined> {
  const stored = (await store.get(BLOB_KEY(id))) as StoredDataset | undefined
  if (isStoredDataset(stored)) return stored

  // 回退：store 里没有，但 localStorage 有 —— 升级前的老数据。
  // **搬进调用方给的 store**（不判断它是不是 idb：测试传 memoryStore
  //  时也该搬，否则"迁移"这条路径根本没被验证过——第一版就是写了
  //  `if (store === idb)`，结果用例全绿而迁移一次都没执行）。
  const legacy = storage.get<StoredDataset | undefined>(DATA_PREFIX + id, undefined)
  if (!isStoredDataset(legacy)) return undefined
  await store.put(BLOB_KEY(id), legacy)
  return legacy
}

/** 形状校验。IDB 与 localStorage 都可能被外部改写（用户清缓存、隐私模式），
 *  拿到不是数据集的东西时返回 undefined 而不是把脏数据撒给调用方 */
function isStoredDataset(value: unknown): value is StoredDataset {
  if (value === null || typeof value !== 'object') return false
  const candidate = value as Partial<StoredDataset>
  return Array.isArray(candidate.columns) && Array.isArray(candidate.rows)
}

export interface SaveDatasetResult {
  id: string
  /** 是否真正落盘；false = 超本机存储上限（本次可用、刷新后需重新导入） */
  persisted: boolean
}

/** 新导入一个数据集（默认进「未分类」） */
/**
 * 重名时追加序号。导入同一个文件两次、或连续粘贴两段表，
 * 列表里会出现两条一模一样的名字——用户无法分辨哪条是哪条。
 */
function uniqueDatasetName(base: string, taken: Set<string>): string {
  const trimmed = base.trim() || '未命名数据'
  if (!taken.has(trimmed)) return trimmed
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${trimmed} (${i})`
    if (!taken.has(candidate)) return candidate
  }
  return `${trimmed} (${Date.now()})`
}

export async function saveDatasetFile(
  dataset: Dataset,
  categoryId = '',
  store: KeyValueStore = idb,
): Promise<SaveDatasetResult> {
  const id = newId()
  const existing = listDatasetMetas()
  const name = uniqueDatasetName(dataset.name, new Set(existing.map((meta) => meta.name)))
  const stored: StoredDataset = { ...dataset, id, categoryId, name }
  // 先写数据体：写不进去就不要写索引——否则列表里会出现一条点开就"数据已不在本机"
  // 的幽灵记录（旧实现的 ephemeral 就是这个问题：索引写成功、本体写失败，
  // 而 loadDatasetById 只读本体，于是永远读不到）。
  // **数据体现在写 IndexedDB**：localStorage 装一个 10000 行的表就满了
  // （实测 4.96 MB / 5 MB 配额），写那里等于第二个数据集必然失败。
  try {
    await store.put(BLOB_KEY(id), stored)
  } catch {
    return { id, persisted: false }
  }

  const metas = existing
  metas.unshift({
    id,
    name,
    categoryId,
    importedAt: dataset.importedAt,
    rows: dataset.rows.length,
    columns: dataset.columns.length,
    truncated: dataset.truncated === true,
  })
  // 索引写失败 = 用户根本看不到这份数据：把数据体回滚，避免留一个占空间的孤儿键
  if (!storage.set(INDEX_KEY, metas)) {
    void store.remove(BLOB_KEY(id))
    return { id, persisted: false }
  }
  return { id, persisted: true }
}

/** 列表里真正可用的数据集（数据本体还在的） */
export async function listAvailableDatasets(
  store: KeyValueStore = idb,
): Promise<{ meta: DatasetMeta; dataset: Dataset }[]> {
  const result: { meta: DatasetMeta; dataset: Dataset }[] = []
  for (const meta of listDatasetMetas()) {
    const dataset = await loadDatasetById(meta.id, store)
    if (dataset) result.push({ meta, dataset })
  }
  return result
}

/**
 * 重命名数据集。索引与本体两处都要写：只成一处时，列表显示新名字、
 * 项目页头图与预览弹窗仍是旧名字。返回是否完整落盘。
 */
export async function renameDataset(
  id: string,
  name: string,
  store: KeyValueStore = idb,
): Promise<boolean> {
  const trimmed = name.trim()
  if (trimmed === '') return false
  const metas = listDatasetMetas()
  const meta = metas.find((item) => item.id === id)
  if (!meta) return false
  const stored = (await store.get(BLOB_KEY(id))) as StoredDataset | undefined
  // 先写本体：写不下就整体放弃，不留"索引已改名、本体没改"的半截状态
  if (isStoredDataset(stored)) {
    try {
      await store.put(BLOB_KEY(id), { ...stored, name: trimmed })
    } catch {
      return false
    }
  }
  const previous = meta.name
  meta.name = trimmed
  if (!storage.set(INDEX_KEY, metas)) {
    if (stored) await store.put(BLOB_KEY(id), { ...stored, name: previous })
    return false
  }
  return true
}

export async function moveDataset(
  id: string,
  categoryId: string,
  store: KeyValueStore = idb,
): Promise<void> {
  const metas = listDatasetMetas()
  const meta = metas.find((item) => item.id === id)
  if (!meta) return
  meta.categoryId = categoryId
  storage.set(INDEX_KEY, metas)
  // 本体也要跟着改：只改索引时，重新导入同名文件或别处读本体，
  // 分类会对不上（实测就是这么出现过"列表里在 A 分类、打开看在 B 分类"）
  const stored = (await store.get(BLOB_KEY(id))) as StoredDataset | undefined
  if (isStoredDataset(stored)) {
    stored.categoryId = categoryId
    await store.put(BLOB_KEY(id), stored)
  }
}

/** 删除数据集（数据本体 + 索引条目 + 它中断的生成草稿） */
export async function deleteDataset(id: string, store: KeyValueStore = idb): Promise<void> {
  await store.remove(BLOB_KEY(id))
  storage.set(
    INDEX_KEY,
    listDatasetMetas().filter((item) => item.id !== id),
  )
  // 数据没了，为它续传的草稿也没有意义——不清就永远没人认领
  // （签名第一段是 datasetId，按前缀扫得掉）
  clearChapterDraftsForDataset(id)
}

export function createCategory(name: string): DataCategory | undefined {
  const trimmed = name.trim()
  if (trimmed === '') return undefined
  const category: DataCategory = { id: newId(), name: trimmed, createdAt: Date.now() }
  storage.set(CATEGORIES_KEY, [...listCategories(), category])
  return category
}

export function renameCategory(id: string, name: string): void {
  const trimmed = name.trim()
  if (trimmed === '') return
  storage.set(
    CATEGORIES_KEY,
    listCategories().map((item) => (item.id === id ? { ...item, name: trimmed } : item)),
  )
}

/** 删除分类：里面的数据集移到 targetCategoryId（默认「未分类」） */
export function deleteCategory(id: string, targetCategoryId = ''): void {
  storage.set(
    CATEGORIES_KEY,
    listCategories().filter((item) => item.id !== id),
  )
  const metas = listDatasetMetas()
  for (const meta of metas) {
    if (meta.categoryId === id) meta.categoryId = targetCategoryId
  }
  storage.set(INDEX_KEY, metas)
}

/**
 * 旧版单数据集迁移：把 app.dataset 变成「未分类」下的一条记录。
 * 只有真正落盘后才删旧键——迁一半丢了数据比不迁更糟。
 */
export async function migrateLegacyDataset(store: KeyValueStore = idb): Promise<void> {
  const legacy = storage.get<Dataset | undefined>(LEGACY_KEY, undefined)
  if (!legacy || !Array.isArray(legacy.columns) || !Array.isArray(legacy.rows)) return
  const { persisted } = await saveDatasetFile(legacy, '', store)
  if (persisted) storage.remove(LEGACY_KEY)
}

/**
 * 这份数据集的统计是否**失真**：被截断过、又没有全量统计兜底。
 *
 * 全量统计（fullStats）是后来加的，此前导入的数据集没有它——它们的均值 / 分组 /
 * 月度序列全都只反映留下来的前 N 行。原始行已经丢了，补不回来。
 *
 * 这种情况下不能装作没事：UI 必须明确告诉用户"统计仅基于前 N 行，建议重新导入"，
 * 否则用户看到的是一份看起来正常、实则基于失真数据的报告。
 */
export function hasDistortedStats(dataset: Dataset | undefined): boolean {
  if (!dataset) return false
  if (dataset.fullStats) return false
  const sourceRows = dataset.sourceRows
  if (sourceRows === undefined) return false
  return sourceRows > dataset.rows.length
}

/** 失真时告诉用户的话（数据集列表 / 项目详情共用，避免两处措辞不一致） */
export function distortedStatsHint(dataset: Dataset): string | undefined {
  if (!hasDistortedStats(dataset)) return undefined
  const source = (dataset.sourceRows ?? 0).toLocaleString('zh-CN')
  const kept = dataset.rows.length.toLocaleString('zh-CN')
  return `统计仅基于前 ${kept} 行（源文件 ${source} 行），建议重新导入以启用全量统计`
}

export interface ColumnStat {
  name: string
  type: ColumnType
  /** 参与统计的样本数（数值列 = 能解析成数字的行；文本列 = 非空行） */
  count: number
  /** 没参与统计的行数（空值，数值列还含「非空但解析不出数字」的脏值） */
  missing: number
  min?: number
  max?: number
  mean?: number
  median?: number
  /** 下四分位数（P25） */
  p25?: number
  /** 上四分位数（P75） */
  p75?: number
  sum?: number
  /** 文本列的高频值（前 5） */
  topValues?: { value: string; count: number }[]
  /** 文本列的不同值个数（基数）——决定"能不能分组" */
  distinct?: number
}

export interface AggregateItem {
  label: string
  value: number
  /** 占合计比例（0–1）；无意义时为 NaN */
  share: number
  /** 该组参与聚合的行数（"某组只有 8 单"和"3,200 行"的结论完全不同） */
  count: number
}

/** 导入时间展示：精确到分（秒对用户没有意义） */
export function formatImportTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const STORAGE_KEY = 'dataset'

export function loadDataset(): Dataset | undefined {
  const data = storage.get<Dataset | undefined>(STORAGE_KEY, undefined)
  if (!data || !Array.isArray(data.columns) || !Array.isArray(data.rows)) return undefined
  return data
}

/**
 * 保存数据集，返回是否真正落盘。localStorage 有约 5MB 上限，宽表 +
 * 上万行可能超限——超限时返回 false，调用方必须告知用户「本次分析可用、
 * 刷新后需要重新导入」，不能装作保存成功。
 */
export function saveDataset(dataset: Dataset): boolean {
  return storage.set(STORAGE_KEY, dataset)
}

/**
 * 清除本机全部数据：数据集本体、索引、分类、分析项目、旧版单数据集键。
 *
 * 这里曾经只删 `dataset`（旧版单数据集键）——多数据集改造后数据搬到了
 * `datasets.index` + `dataset.<id>`，这个函数就变成了空操作：
 * 设置页提示"已清除"，实际一条都没删。用户想清本机数据（隐私诉求）时会以为清干净了。
 *
 * 不清的东西：API Key（只放当前标签页 sessionStorage，关页即清除）与分析偏好（行业 / 类型 / 风格）——
 * 「清除数据」不该顺手把用户的接入配置也抹掉，那会让下次进来还得重新配一遍。
 */
export async function clearDataset(store: KeyValueStore = idb): Promise<void> {
  for (const meta of listDatasetMetas()) await store.remove(BLOB_KEY(meta.id))
  storage.remove(INDEX_KEY)
  storage.remove(CATEGORIES_KEY)
  storage.remove(LEGACY_KEY)
  // 项目里存着数据集报告与对话记录，数据没了它们只会显示"数据集已删除"，一并清掉
  clearAllProjects()
  // 分章草稿同理：中断的生成每份约 159KB，且它写的是自己的键前缀，
  // 只清上面那几个键扫不到它——用户点了"已清除"，盘上却还有东西
  clearAllChapterDrafts()
}

function medianOf(sorted: number[]): number {
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

/**
 * 数值解析：容忍百分号与千分位空格（表格软件复制出来的常见形态）。
 * 空串 / 非数值返回 undefined——调用方按「缺失」处理，不当 0。
 */
// 与 CSV 类型推断共用同一套数值解析（含千分位逗号），避免"能识别成数值列、统计时却算不出来"
const toNumber = parseNumber

/** 线性插值分位数（与 Excel PERCENTILE.INC 同口径） */
function quantileOf(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN
  const position = (sorted.length - 1) * q
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}

/** 单列统计摘要 */
export function summarizeColumn(dataset: Dataset, columnIndex: number): ColumnStat {
  const name = dataset.columns[columnIndex]
  const type = dataset.columnTypes[columnIndex]
  const values = dataset.rows.map((row) => (row[columnIndex] ?? '').trim())
  const nonEmpty = values.filter((value) => value !== '')
  const stat: ColumnStat = {
    name,
    type,
    count: nonEmpty.length,
    missing: values.length - nonEmpty.length,
  }
  if (type === 'number') {
    const numbers = nonEmpty
      .map((value) => toNumber(value))
      .filter((value): value is number => value !== undefined)
      .sort((a, b) => a - b)
    // 口径对齐：count 是「真正参与统计的样本数」，missing 是「没参与的一切」
    // （空值 + 非空但解析不出数字的脏值，如表格软件导出的 " $-   "）。
    // 不这样做的话，界面说「非空 9994」而均值其实按 9929 个算——读数的人会被误导。
    stat.count = numbers.length
    stat.missing = values.length - numbers.length
    if (numbers.length > 0) {
      stat.min = numbers[0]
      stat.max = numbers[numbers.length - 1]
      stat.sum = numbers.reduce((total, value) => total + value, 0)
      stat.mean = stat.sum / numbers.length
      stat.median = medianOf(numbers)
      stat.p25 = quantileOf(numbers, 0.25)
      stat.p75 = quantileOf(numbers, 0.75)
    }
  } else {
    const counter = new Map<string, number>()
    for (const value of nonEmpty) counter.set(value, (counter.get(value) ?? 0) + 1)
    stat.distinct = counter.size
    stat.topValues = [...counter.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([value, count]) => ({ value, count }))
  }
  return stat
}

export function summarize(dataset: Dataset): ColumnStat[] {
  return dataset.columns.map((_, index) => summarizeColumn(dataset, index))
}

/* -----------------------------------------------------------------------------
 * 默认列选择：导入后图表先画哪几列。
 *
 * 不能简单取「第一个数值列 / 第一个文本列」——真实导出数据的第一列往往是
 * 自增索引或 ID（Superstore 的第一列就是 0..N 的行号，第二列是 Row ID），
 * 拿它们画趋势与分类对比等于画噪声。所以按列名与取值特征跳过这些列。
 * -------------------------------------------------------------------------- */

/** ID / 索引 / 编号类列名：拿它们做聚合或趋势没有业务意义 */
const ID_LIKE_WORD = /^(id|ids|no|nos|num|nums|number|code|index|idx|key|uuid|guid|sn|序号|编号|代码|单号|账号)$/i
/** 工程给空列名补的名（「列1」「列2」…）——同样是索引性质 */
const FILLER_NAME = /^(列\d+|\d+)$/
/** 日期 / 日期时间字面量（M/D/YYYY、YYYY-MM-DD、YYYY/M/D 等） */
const DATE_LIKE = /^\d{1,4}[/\-.]\d{1,2}([/\-.]\d{1,4})?([ T]\d{1,2}:\d{2}(:\d{2})?)?$/

/**
 * 把列名拆成词：先切驼峰（EmployeeID → Employee ID），再按分隔符切。
 * 只按分隔符切不够——真实数据的 ID 列大量是驼峰（EmployeeID / userId /
 * orderId / productId），切成词后任一词命中 ID 词表才算索引列。
 */
function columnWords(name: string): string[] {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.\-·]+/)
    .filter((word) => word !== '')
}

/** 中文编号词：中文没有词边界，拆不出「员工编号」里的「编号」，按子串认 */
const CHINESE_ID_WORD = /编号|序号|代码|单号|账号/


/**
 * 全量统计：在**截断之前**对源文件的全部行算一遍，结果固化进 dataset.fullStats。
 *
 * 调用时机必须是「解析完、limitRows 之前」——一旦截断，丢掉的行就再也算不回来了。
 *
 * 成本：一次 O(行×列) 遍历，10 万行 × 20 列约 200 万次单元格访问，
 * 实测几十毫秒；相比把 100 万行塞进 localStorage（塞不下）或让模型读全量（读不起），
 * 这是唯一能"既看到全量、又付得起成本"的办法。
 *
 * 分组维度与度量列的选择复用 pickDefaultColumns 的口径，保证摘要与图表一致。
 */
/** 按月 × 维度段最多存几个维度值（按全期合计取前 N 个） */
const MAX_MBG_GROUPS = 8
/** 按月 × 维度段最多存几个月（取最近的） */
const MAX_MBG_MONTHS = 48

export function computeFullStats(dataset: Dataset): FullDatasetStats {
  const totalRows = dataset.rows.length
  const totalColumns = dataset.columns.length
  const totalCells = totalRows * totalColumns

  // 一次遍历同时算：有效行数、有效单元格、每列非空计数
  const columnNonEmpty = new Array<number>(totalColumns).fill(0)
  let validRows = 0
  let validCells = 0
  for (const row of dataset.rows) {
    let nonEmpty = 0
    for (let index = 0; index < totalColumns; index += 1) {
      if ((row[index] ?? '').trim() !== '') {
        nonEmpty += 1
        columnNonEmpty[index] += 1
      }
    }
    if (nonEmpty === 0) continue
    // 与表头重复的行（Excel 分页表头）不计入
    if (
      nonEmpty === totalColumns &&
      dataset.columns.every((name, index) => (row[index] ?? '').trim() === name)
    ) {
      continue
    }
    validRows += 1
    validCells += nonEmpty
  }

  // 列统计直接复用 summarize（它本来就遍历全部行），但要**按信息量裁剪**：
  // 787 列的宽表全量统计实测 166KB，十份数据就 1.6MB——localStorage 总额只有约 5MB。
  // 而摘要最多只会用到 budget.maxColumns 列（宽表时约 86 列），
  // 存下全部 787 列是纯粹的浪费。裁剪口径与 pickBriefColumns 一致：
  // 非 ID 的数值列 + 可分组文本列优先，ID / 索引列殿后。
  const MAX_STORED_COLUMN_STATS = 120
  const allStats = summarize(dataset)
  // 列数不超限时全存；超限时只存「能分析的」列——ID / 索引列**一个都不留**。
  // （曾经留 8 个 ID 占位，结果 brief 拿 full.columns 当 stats 后，
  //   ID_0 这类列直接进了列清单，"ID 列被优先略过"的断言就是这么抓出来的。）
  const useful = allStats.filter((stat) => !looksLikeIdColumn(stat.name))
  const columns = allStats.length <= MAX_STORED_COLUMN_STATS ? allStats : useful.slice(0, MAX_STORED_COLUMN_STATS)

  // 分组聚合：用全量数据算，不是前 N 行
  const defaults = pickDefaultColumns(dataset)
  let grouped: FullDatasetStats['grouped']
  if (
    dataset.columnTypes[defaults.category] === 'text' &&
    dataset.columnTypes[defaults.value] === 'number' &&
    defaults.category !== defaults.value
  ) {
    const items = aggregateBy(dataset, defaults.category, defaults.value, 'sum', 10)
    if (items.length >= 2) {
      grouped = {
        dimension: dataset.columns[defaults.category],
        metric: dataset.columns[defaults.value],
        items: items.map((item) => ({
          label: item.label,
          value: item.value,
          share: Number.isFinite(item.share) ? item.share : NaN,
          count: item.count,
        })),
      }
    }
  }

  // 月度序列：有时间列时按月汇总（最多 36 个点，取最近的）
  let monthly: FullDatasetStats['monthly']
  let monthlyByGroup: FullDatasetStats['monthlyByGroup']
  const dateIndex = dataset.columnTypes.findIndex(
    (type, index) => type === 'text' && looksLikeDateColumn(dataset, index),
  )
  if (dateIndex >= 0) {
    const series = buildSeries(dataset, dateIndex, defaults.value)
    if (series.length >= 3) {
      monthly = {
        metric: dataset.columns[defaults.value],
        // count 是该月**参与统计的行数**，不是 1。写死 1 会让下游的
        // "每月样本量下限"判据失效——它会以为每个月都有数据，
        // 于是把 2 行的月份与 300 行的月份同等对待（实测踩过）。
        points: series.slice(-36).map((point) => ({
          label: point.x,
          sum: point.y,
          count: monthRowCount(dataset, dateIndex, point.x),
        })),
      }
      monthlyByGroup = buildMonthlyByGroup(dataset, dateIndex, defaults)
    }
  }

  // 相关性 top 5
  let correlations: FullDatasetStats['correlations']
  const pairs = correlate(dataset).slice(0, 5)
  if (pairs.length > 0) {
    correlations = pairs.map((item) => ({ a: item.a, b: item.b, r: item.r, n: item.n }))
  }

  // 关键数值列的最值定位：与列统计同一次全量遍历的口径，
  // 必须在 limitRows 之前算（行本截断后就定位不到真正的极值行了）
  const extremes = computeExtremes(
    dataset,
    dataset.columnTypes[defaults.category] === 'text' ? defaults.category : -1,
    dateIndex,
  )

  return {
    validRows,
    totalRows,
    density: totalCells === 0 ? 0 : validCells / totalCells,
    columns,
    grouped,
    monthly,
    monthlyByGroup,
    correlations,
    extremes,
  }
}

/** 按月 × 维度的全量合计。组数与月份数都封顶，见文件头 monthlyByGroup 注释 */
function buildMonthlyByGroup(
  dataset: Dataset,
  dateIndex: number,
  defaults: { category: number; value: number },
): FullDatasetStats['monthlyByGroup'] | undefined {
  const valueIndex = defaults.value
  if (valueIndex < 0 || dataset.columnTypes[valueIndex] !== 'number') return undefined
  // **不能直接用 defaults.category**：pickDefaultColumns 会把日期列选为
  // category（它也是 text、基数还高）——实测「月份」列就赢了「区域」列。
  // 拿日期列当分组维度，这一层每个月只有一组，等于没分组。
  // （anomaly-scan 的 preferredGroup 守卫踩过同一个坑并已修：
  //   调用方传日期列时回退到启发式，而不是静默放弃。）
  const groupIndex =
    defaults.category >= 0 && defaults.category !== dateIndex && defaults.category !== valueIndex
      ? defaults.category
      : dataset.columns.findIndex((name, index) => {
          if (index === dateIndex || index === valueIndex) return false
          if (dataset.columnTypes[index] !== 'text') return false
          if (looksLikeIdColumn(name)) return false
          const distinct = distinctOf(dataset, index)
          return distinct >= 2 && distinct <= 24
        })
  if (groupIndex < 0) return undefined

  const monthOfRow = (raw: string): string | undefined => {
    const text = raw.trim()
    if (text === '') return undefined
    const iso = /^((?:19|20)\d{2})[-/.](\d{1,2})/.exec(text)
    if (iso) {
      const mon = Number(iso[2])
      if (mon >= 1 && mon <= 12) return `${iso[1]}-${String(mon).padStart(2, '0')}`
    }
    const us = /^(\d{1,2})[-/](\d{1,2})[-/]((?:19|20)\d{2})/.exec(text)
    if (us) {
      const mon = Number(us[1])
      if (mon >= 1 && mon <= 12) return `${us[3]}-${String(mon).padStart(2, '0')}`
    }
    return undefined
  }

  const cells = new Map<string, Map<string, number>>()   // 月 → 组 → 合计
  const groupTotal = new Map<string, number>()           // 组 → 全期合计
  const monthCount = new Map<string, number>()
  for (const row of dataset.rows) {
    const month = monthOfRow(row[dateIndex] ?? '')
    if (month === undefined) continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const group = (row[groupIndex] ?? '').trim()
    if (group === '') continue
    const byGroup = cells.get(month) ?? new Map<string, number>()
    byGroup.set(group, (byGroup.get(group) ?? 0) + value)
    cells.set(month, byGroup)
    groupTotal.set(group, (groupTotal.get(group) ?? 0) + value)
    monthCount.set(month, (monthCount.get(month) ?? 0) + 1)
  }
  if (cells.size < 3) return undefined

  // 组按全期合计降序取前 N 个：基数 24 的维度全存会让这一层从 4KB 涨到 30KB，
  // 而报告最多按两三个维度展开，多余的组存了也没人用
  const groups = [...groupTotal.entries()]
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, MAX_MBG_GROUPS)
    .map(([label]) => label)

  const months = [...cells.keys()].sort().slice(-MAX_MBG_MONTHS)
  const round2 = (value: number): number => Math.round(value * 100) / 100
  return {
    dimension: dataset.columns[groupIndex],
    metric: dataset.columns[valueIndex],
    groups,
    points: months.map((month) => {
      const byGroup = cells.get(month) ?? new Map<string, number>()
      return {
        label: month,
        cells: groups.map((label) => round2(byGroup.get(label) ?? 0)),
        count: monthCount.get(month) ?? 0,
      }
    }),
  }
}

/** 一列的去重值数（抽样上限 500 行：宽表逐行建 Set 会慢，
 *  而"能不能分组"只需要量级判断） */
function distinctOf(dataset: Dataset, index: number): number {
  const seen = new Set<string>()
  const limit = Math.min(dataset.rows.length, 500)
  for (let r = 0; r < limit; r += 1) {
    const value = (dataset.rows[r][index] ?? '').trim()
    if (value !== '') seen.add(value)
  }
  return seen.size
}

/** 某个月参与统计的行数（全量口径）。给 fullStats.monthly.count 用 */
function monthRowCount(dataset: Dataset, dateIndex: number, month: string): number {
  let count = 0
  for (const row of dataset.rows) {
    const text = (row[dateIndex] ?? '').trim()
    const iso = /^((?:19|20)\d{2})[-/.](\d{1,2})/.exec(text)
    const us = /^(\d{1,2})[-/](\d{1,2})[-/]((?:19|20)\d{2})/.exec(text)
    const key = iso
      ? `${iso[1]}-${String(Number(iso[2])).padStart(2, '0')}`
      : us
        ? `${us[3]}-${String(Number(us[1])).padStart(2, '0')}`
        : undefined
    if (key === month) count += 1
  }
  return count
}

/** 一列是不是日期列：抽样若干行，全部像日期才算（订单号不算） */
function looksLikeDateColumn(dataset: Dataset, index: number): boolean {
  const DATE = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?|[01]?\d[-/.][0-3]?\d[-/.]\d{4}/
  let checked = 0
  for (const row of dataset.rows) {
    const raw = (row[index] ?? '').trim()
    if (raw === '') continue
    if (!DATE.test(raw)) return false
    checked += 1
    if (checked >= 20) return true
  }
  return checked >= 3
}

export function looksLikeIdColumn(name: string): boolean {
  const trimmed = name.trim()
  if (FILLER_NAME.test(trimmed)) return true
  if (CHINESE_ID_WORD.test(trimmed)) return true
  return columnWords(trimmed).some((word) => ID_LIKE_WORD.test(word))
}

/** 唯一值数（去掉首尾空格后） */
function distinctCount(dataset: Dataset, columnIndex: number): number {
  const seen = new Set<string>()
  for (const row of dataset.rows) {
    const value = (row[columnIndex] ?? '').trim()
    if (value !== '') seen.add(value)
  }
  return seen.size
}

export interface DefaultColumns {
  /** 分类对比的分类列；-1 = 这份数据没有合适的分组维度（调用方要处理） */
  category: number
  /** 分类对比与趋势的数值列 */
  value: number
  /** 趋势的 X 列 */
  x: number
}

/**
 * 给一份数据集挑默认的三列：
 *  - value：第一个不是 ID / 索引的数值列（全是就退回第一个数值列）
 *  - category：第一个「分类特征列」——唯一值在 2 ~ min(50, 行数/5) 之间的文本列
 *    （ID 列几乎全唯一、常量列只有一个值，两者都不是好分组维度）
 *  - x：第一个日期样式的文本列（趋势的横轴通常是时间），没有就退回分类列
 */
export function pickDefaultColumns(dataset: Dataset): DefaultColumns {
  const rowCount = Math.max(dataset.rows.length, 1)
  const numericIndexes = dataset.columnTypes
    .map((type, index) => (type === 'number' ? index : -1))
    .filter((index) => index >= 0)
  const textIndexes = dataset.columnTypes
    .map((type, index) => (type === 'text' ? index : -1))
    .filter((index) => index >= 0)

  const meaningfulNumber = numericIndexes.find(
    (index) => !looksLikeIdColumn(dataset.columns[index]),
  )
  const value = meaningfulNumber ?? numericIndexes[0] ?? 0

  // 分组维度：**按信息量打分选最优**，不再是「第一个基数合格的列」。
  //
  // 旧实现的坑：上限固定 `rowCount/5`，于是一份 67 行 × 787 列的地下空间监测表，
  // `点号`（32 个监测点，最该对比的实体）因为 32 > 13 被排除，
  // 最后选中的是 `备注`（只有「7天变量 / 无法观测」两个值）——拿它分组等于没分组。
  //
  // 新口径：基数 2 ~ min(50, rows) 都算候选，按三件事打分——
  //  ① 基数是否落在「够分组又不至于太碎」的 3–40 区间；
  //  ② 列名是否像业务维度（地区 / 渠道 / 品类 / 监测点…）；
  //  ③ 非空率是否过半（一半以上是空的列分组出来的结论不可信）。
  const upper = Math.min(50, Math.max(2, rowCount))
  const scored = textIndexes
    .map((index) => {
      const distinct = distinctCount(dataset, index)
      if (distinct < 2 || distinct > upper) return undefined
      const name = dataset.columns[index]
      // ID / 索引列永不当分组维度——**按名字判，不按类型判**：
      // columnTypes 可能与实际取值脱节（改列名、混合类型的列都可能），
      // 实测把宽表前 30 列改名成 ID_0~ID_29 后，类型标签仍是 text，
      // 于是 ID_0 被选成分组维度，聚合出一堆无意义的分组。
      if (looksLikeIdColumn(name)) return undefined
      // 非空率过半：一半以上是空的列，分组出来的结论不可信
      const nonEmpty = dataset.rows.filter((row) => (row[index] ?? '').trim() !== '').length
      const score = dimensionScore(name, distinct) + (nonEmpty > rowCount * 0.5 ? 1 : 0)
      return { index, score }
    })
    .filter((item): item is { index: number; score: number } => item !== undefined)
    .sort((a, b) => b.score - a.score)
  const groupLikeText = scored[0]?.index
  // 兜底：没有合格文本维度时，再找**任意类型**里基数合适的非 ID 列
  // （纯数值表也可能有可分组的状态列 / 等级列）。
  // 仍然找不到就返回 -1 —— 表示"这份数据没有分组维度"。
  // 旧兜底是 `?? 0`（第一列），实测一份 120 列全是数值的宽表因此把 `ID_0`
  // 当成了分组维度，聚合出一堆按行号分的无意义组。
  const fallback =
    groupLikeText ??
    [...numericIndexes, ...textIndexes].find((index) => {
      // 主数值列自己不能当分组维度：按指标自己分组，每组只有一行，
      // 「分组求和」等于原值——实测单列数据因此产出「按『值』分组」这种空章节
      if (index === value) return false
      if (looksLikeIdColumn(dataset.columns[index])) return false
      const distinct = distinctCount(dataset, index)
      return distinct >= 2 && distinct <= upper
    })
  const category = fallback ?? -1

  const dateLikeText = textIndexes.find((index) => {
    const sample = dataset.rows.find((row) => (row[index] ?? '').trim() !== '')
    return sample !== undefined && DATE_LIKE.test((sample[index] ?? '').trim())
  })
  const x = dateLikeText ?? category

  return { category, value, x }
}

/** 列名里出现这些词，说明这一列大概率是「拿来分组对比」的维度而不是指标 */
const DIMENSION_WORDS =
  /(region|area|zone|category|segment|channel|product|department|type|group|class|status|grade|level|branch|store|city|province|country|industry|source|platform|device|station|point|site|location|点号|测点|监测|区域|地区|分区|渠道|类别|类型|品类|分组|部门|门店|城市|省份|状态|等级|平台|来源|设备|站点|位置)/i

/**
 * 分组维度的打分：基数是否落在「够分组又不至于太碎」的区间 + 列名是否像业务维度。
 *
 * 抽成共用函数是因为 `pickDefaultColumns` 与 `pickExtraDimensions` 曾经各写一份，
 * 然后漂移了：extras 那份按基数**升序**排，于是「备注」（2 个值）排在最前——
 * 拿它分组等于没分组，还把基数合理的维度（点号 32 组、区域 4 组）挤出名额。
 * 口径只有一份，才不会一个改一个不改。
 */
export function dimensionScore(name: string, distinct: number): number {
  let score = 0
  if (distinct >= 3 && distinct <= 40) score += 4
  else if (distinct > 40) score += 2
  else score += 1
  if (DIMENSION_WORDS.test(name)) score += 3
  return score
}

/** 按分类列聚合数值列（求和 / 平均），取前 N，其余归入「其他」 */
export function aggregateBy(
  dataset: Dataset,
  categoryIndex: number,
  valueIndex: number,
  mode: 'sum' | 'avg',
  topN = 8,
): AggregateItem[] {
  const buckets = new Map<string, { total: number; count: number }>()
  for (const row of dataset.rows) {
    const label = (row[categoryIndex] ?? '').trim() || '（空）'
    const value = toNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const bucket = buckets.get(label) ?? { total: 0, count: 0 }
    bucket.total += value
    bucket.count += 1
    buckets.set(label, bucket)
  }
  const items = [...buckets.entries()]
    .map(([label, bucket]) => ({
      label,
      value: mode === 'sum' ? bucket.total : bucket.total / bucket.count,
      count: bucket.count,
    }))
    .sort((a, b) => b.value - a.value)

  // 占比只在「求和 + 全为正」时才有"占合计"的含义：
  //  - 负值会互相抵消（[-100, 50, 50] 合计为 0，三组都显示 0%；[-10,-20] 会显示 +33%/+67%）
  //  - 平均模式下分母是"各组均值之和"，本来就不构成整体
  // 不成立时给 NaN 作为哨兵，UI 据此不渲染百分比（而不是印一个错的数）。
  const grandTotal = items.reduce((total, item) => total + item.value, 0)
  const shareMeaningful = mode === 'sum' && grandTotal > 0 && items.every((item) => item.value >= 0)
  const shareOf = (value: number) => (shareMeaningful ? value / grandTotal : NaN)

  const head = items.slice(0, topN).map((item) => ({ ...item, share: shareOf(item.value) }))
  const rest = items.slice(topN)
  if (rest.length > 0) {
    const restTotal = rest.reduce((total, item) => total + item.value, 0)
    head.push({
      label: `其他 ${rest.length} 项`,
      value: restTotal,
      share: shareOf(restTotal),
      count: rest.reduce((total, item) => total + item.count, 0),
    })
  }
  return head
}

export interface SeriesPoint {
  x: string
  y: number
}

/* -----------------------------------------------------------------------------
 * 极值定位：报告写「最大 11990.98」时，读者第一个问题就是「哪一行 / 哪个对象 / 哪一期」。
 *
 * 为什么单独做一件事：专业报告（监测总结、质量报告、对比评估）的可信度全靠
 * 「可回溯」三个字——每个结论都要能指回数据里的具体位置。只给数值不给定位，
 * 模型只能编一个对象出来（实测编出过「最大出现在 West 区」，真实行却属于 Central）。
 *
 * 与 detectOutliers 的分工：后者答「这个值有多不正常」（统计意义），
 * 本函数答「它在哪」（位置意义）。异常排查报告两个都要用。
 * -------------------------------------------------------------------------- */

export interface ExtremeLocation {
  /** 极值本身 */
  value: number
  /** 所在数据行号（从 1 计，不含表头） */
  row: number
  /** 该行在主分组维度上的标签 */
  group?: string
  /** 该行在日期列上的取值 */
  date?: string
  /** 该值所在的列名（转置宽表专用：列名即观测日） */
  column?: string
}

export interface ExtremePair {
  column: string
  max?: ExtremeLocation
  min?: ExtremeLocation
  /** 宽表专用：量值最大的前几个观测（跨行列），对应专业报告的「量值较大点位清单」 */
  top?: ExtremeLocation[]
}

/** 列名像日期的正则（与 ai-insight 的转置宽表判定同口径，抽出来共用） */
const DATE_COLUMN_NAME = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/

/**
 * 转置宽表的极值定位：列名是观测日、每行是一个测点/对象时，
 * 「哪一列的最大值」没有意义——有意义的是**哪个对象在哪一天出现了全过程极值**。
 *
 * 实测依据：一份 67 行 × 787 列的监测汇总表，按普通口径定位出来的
 * 「最大 243.09（第 56 行）」既没说对象也没说日期，而这是监测报告最核心的一句话
 * （"历史最大 XX mm 出现在 XX 测点、XXXX 年 XX 月"）。
 */
/**
 * 转置宽表的极值定位：列名是观测日、每行是一个测点/对象时，
 * 「哪一列的最大值」没有意义——有意义的是**哪个对象在哪一天出现了全过程极值**。
 *
 * 实测依据：一份 67 行 × 787 列的监测汇总表，按普通口径定位出来的
 * 「最大 243.09（第 56 行）」既没说对象也没说日期，而这是监测报告最核心的一句话
 * （"历史最大 XX mm 出现在 XX 测点、XXXX 年 XX 月"）。
 *
 * **只统计标签列非空的行**：这类表常把多组数据拼进同一张 sheet
 * （实测同一张「坑外水位」表里，前 32 行的对象名在 A 列、存绝对高程，
 * 后 35 行的对象名在 B 列、存变化量，两组共用同一套日期列）。
 * 不区分的话，「全过程最大」会把两种口径混成一个数——那是个没有意义的数。
 */
export function locateWideExtremes(
  dataset: Dataset,
  labelIndex: number,
  topN = 3,
): ExtremePair | undefined {
  const dateCols: number[] = []
  for (let index = 0; index < dataset.columns.length; index += 1) {
    const match = DATE_COLUMN_NAME.exec(dataset.columns[index].trim())
    if (!match) continue
    const month = Number(match[2])
    if (month < 1 || month > 12) continue
    dateCols.push(index)
  }
  // 与 monthlyFromColumnNames 同门槛：少于 12 个日期列不算宽表，
  // 避免把「恰好有几列叫 2021」的普通表误判成宽表
  if (dateCols.length < 12) return undefined

  const found: ExtremeLocation[] = []
  for (let row = 0; row < dataset.rows.length; row += 1) {
    const label = labelIndex >= 0 ? (dataset.rows[row][labelIndex] ?? '').trim() : ''
    // 标签为空 = 不属于主块的数据，跳过（见函数注释）
    if (labelIndex >= 0 && label === '') continue
    for (const col of dateCols) {
      const value = toNumber(dataset.rows[row][col] ?? '')
      if (value === undefined) continue
      found.push({
        value,
        row: row + 1,
        group: label === '' ? undefined : label,
        column: dataset.columns[col].trim(),
      })
    }
  }
  if (found.length === 0) return undefined

  const ranked = [...found].sort((a, b) => b.value - a.value)
  return {
    column: `全部 ${dateCols.length} 个观测列`,
    max: ranked[0],
    min: ranked[ranked.length - 1],
    top: ranked.slice(0, Math.max(1, topN)),
  }
}

/**
 * 一次遍历定位数值列的最大 / 最小值所在行，并带上该行的分组标签与日期。
 *
 * 为什么不用 `rows.indexOf(max)` 反查：浮点数相等不可靠，且同一最值可能
 * 出现在多行——反查会稳定命中第一行，但遍历写法把"取第一个"写成了显式规则。
 */
export function locateExtremes(
  dataset: Dataset,
  valueIndex: number,
  groupIndex = -1,
  dateIndex = -1,
): ExtremePair {
  const pair: ExtremePair = { column: dataset.columns[valueIndex] }
  for (let row = 0; row < dataset.rows.length; row += 1) {
    const value = toNumber(dataset.rows[row][valueIndex] ?? '')
    if (value === undefined) continue
    const at = (): ExtremeLocation => ({
      value,
      row: row + 1,
      group:
        groupIndex >= 0 && groupIndex !== valueIndex
          ? (dataset.rows[row][groupIndex] ?? '').trim() || undefined
          : undefined,
      date:
        dateIndex >= 0 && dateIndex !== valueIndex
          ? (dataset.rows[row][dateIndex] ?? '').trim() || undefined
          : undefined,
    })
    if (pair.max === undefined || value > pair.max.value) pair.max = at()
    if (pair.min === undefined || value < pair.min.value) pair.min = at()
  }
  return pair
}

/** 极值定位最多存几列：宽表 787 列全定位会把 localStorage 撑爆，而摘要最多引用前面几列 */
const MAX_STORED_EXTREMES = 6

/**
 * 多块拼接检测：同一张表里是否拼进了**另一组对象名写在相邻列**的数据。
 *
 * 为什么必须查：实测一份「坑外水位」sheet，前 32 行对象名在「点号」列、存绝对高程，
 * 后 35 行对象名右移一列（写在「初始值」列里）、存相对变化量——两组共用同一套日期列。
 * 这种表直接做全表统计会把两种口径混成一个数（高程 25.74 与变化量 1015.72 比大小），
 * 报告据此下的结论全是错的。专业报告的做法是明确说「这是两组数据，分开看」。
 *
 * 判据刻意收得很紧，宁可不报也不误报：
 *  ① 标签列有非空行（否则谈不上"另一组"）；
 *  ② 存在标签为空、但**相邻列是文本**且不是表头重复的行——
 *     「对象名写到隔壁列」是拼接表最稳定的特征，比"标签有缺失"特异得多
 *    （普通表的「地区」列有空值，但空值行的相邻列不会是另一个文本对象名）。
 */
export function detectRowBlocks(
  dataset: Dataset,
  labelIndex: number,
): { labelColumn: string; labeled: number; shifted: number } | undefined {
  if (labelIndex < 0 || labelIndex + 1 >= dataset.columns.length) return undefined
  let labeled = 0
  let shifted = 0
  for (const row of dataset.rows) {
    const label = (row[labelIndex] ?? '').trim()
    if (label !== '') {
      labeled += 1
      continue
    }
    const next = (row[labelIndex + 1] ?? '').trim()
    // 相邻列必须是「像对象名」的文本：非空、不是纯数字、不是日期列名、不与表头重复
    if (next === '') continue
    if (toNumber(next) !== undefined) continue
    if (DATE_COLUMN_NAME.test(next)) continue
    if (next === dataset.columns[labelIndex + 1]) continue
    // 这一行还得真有数据，否则只是空行
    const hasData = row.some((cell, index) => index !== labelIndex + 1 && (cell ?? '').trim() !== '')
    if (hasData) shifted += 1
  }
  if (labeled === 0 || shifted < 3) return undefined
  return { labelColumn: dataset.columns[labelIndex], labeled, shifted }
}

/**
 * 关键数值列的最值定位（全量口径）。
 *
 * 两条路，按数据形态二选一：
 *  · **转置宽表**（列名是日期）：给「全过程极值出现在哪个对象、哪一列」——
 *    这是监测 / 台账类数据最核心的一句话，且与逐月序列天然互补；
 *  · **普通表**：给前几个非 ID 数值列的最值行。
 *
 * 选列口径：普通表按**原表顺序**取前几列，不按"最有趣"排序——
 * 那会让同一份数据在不同预算下给出不同的定位结果，报告之间没法互相印证；按表序稳定可复现。
 */
export function computeExtremes(dataset: Dataset, groupIndex: number, dateIndex: number): ExtremePair[] {
  // 宽表优先：它一旦成立，逐列定位就没有意义了（每列只是一个观测日）
  const wide = locateWideExtremes(dataset, groupIndex >= 0 ? groupIndex : -1)
  if (wide) return [wide]

  const picked = dataset.columns
    .map((name, index) => ({ name, index }))
    .filter(
      (item) =>
        dataset.columnTypes[item.index] === 'number' &&
        !looksLikeIdColumn(item.name) &&
        item.index !== groupIndex &&
        item.index !== dateIndex,
    )
    .slice(0, MAX_STORED_EXTREMES)
  return picked.map((item) => locateExtremes(dataset, item.index, groupIndex, dateIndex))
}

/**
 * 趋势序列：以 X 列（按原表顺序，重复值合并取均值）+ 数值列 Y 生成折线数据。
 * X 列通常是有序的（日期 / 时间 / 序号），保持行的原始顺序。
 */
export function buildSeries(dataset: Dataset, xIndex: number, yIndex: number): SeriesPoint[] {
  const buckets = new Map<string, { total: number; count: number }>()
  for (const row of dataset.rows) {
    const x = (row[xIndex] ?? '').trim() || '（空）'
    const value = toNumber(row[yIndex] ?? '')
    if (value === undefined) continue
    const bucket = buckets.get(x) ?? { total: 0, count: 0 }
    bucket.total += value
    bucket.count += 1
    buckets.set(x, bucket)
  }
  return [...buckets.entries()].map(([x, bucket]) => ({ x, y: bucket.total / bucket.count }))
}

/* -----------------------------------------------------------------------------
 * 数据质量：分析的第一步永远是先确认数据干不干净。
 * 空值会让均值失真、重复行会让计数翻倍——这些不先排除，后面的图表全是错的。
 * -------------------------------------------------------------------------- */

export interface ConsistencyIssue {
  column: string
  /** 该列出现的不同书写形态（各带计数） */
  forms: { shape: string; count: number }[]
}

export interface QualityReport {
  rows: number
  columns: number
  /** 完全重复的行数（重复行保留首次出现，此处只计数） */
  duplicateRows: number
  /** 空单元格占全部单元格的比例（0–1） */
  emptyRate: number
  /** 空值率最高的列（前 3，跳过无空值的列） */
  worstColumns: { column: string; emptyRate: number }[]
  numericColumns: number
  textColumns: number
  /**
   * 一致性问题：同一列里数值 / 日期的书写形态不统一（千分位与裸数字混排、
   * 月日年与年月日混排）。质量报告类型的「一致性」维度要求这个，
   * 摘要此前完全没有供给——模型只能笼统说"格式统一"，或照抄反例里的其它数据集字段。
   */
  consistency: ConsistencyIssue[]
  /** 全表只有一种取值的列（如 Country 全为 United States）：对分组分析无效 */
  constantColumns: string[]
}

/** 数据质量体检：重复行、空值分布、列类型构成 */
export function analyzeQuality(dataset: Dataset): QualityReport {
  const columnEmpty = dataset.columns.map(() => 0)
  for (const row of dataset.rows) {
    dataset.columns.forEach((_, index) => {
      if ((row[index] ?? '').trim() === '') columnEmpty[index] += 1
    })
  }
  const seen = new Set<string>()
  let duplicateRows = 0
  for (const row of dataset.rows) {
    // 用 \u0001（单元分隔符）拼接判重：避免 "a,b"+"c" 与 "a"+"b,c" 被误判为同一行
    const key = dataset.columns.map((_, index) => (row[index] ?? '').trim()).join('\u0001')
    if (seen.has(key)) duplicateRows += 1
    else seen.add(key)
  }
  const totalCells = dataset.rows.length * dataset.columns.length
  const emptyCells = columnEmpty.reduce((total, count) => total + count, 0)
  const numericColumns = dataset.columnTypes.filter((type) => type === 'number').length
  // 一致性：把每个非空值归入一种"书写形态"，同一列出现 2 种以上就记下来。
  // 口径只看结构不看数值：千分位 / 百分号 / 日期分隔符 / 整数与小数分开计。
  const shapeOf = (raw: string): string => {
    const text = raw.trim()
    if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) return '千分位数字'
    if (/^-?\d+(\.\d+)?%$/.test(text)) return '百分数'
    if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(text)) return '年月日'
    if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/.test(text)) return '月日年'
    // 小数与整数算同一形态：`100` 与 `100.50` 只是小数位不同，没有语义差异，
    // 当成"不一致"会让质量报告满篇误报（实测 Superstore 三列全被误报）
    if (/^-?\d+(\.\d+)?$/.test(text)) return '普通数字'
    return '文本'
  }
  const consistency: ConsistencyIssue[] = []
  const constantColumns: string[] = []
  for (let index = 0; index < dataset.columns.length; index += 1) {
    const shapes = new Map<string, number>()
    const values = new Set<string>()
    for (const row of dataset.rows) {
      const raw = (row[index] ?? '').trim()
      if (raw === '') continue
      const shape = shapeOf(raw)
      shapes.set(shape, (shapes.get(shape) ?? 0) + 1)
      values.add(raw)
    }
    if (shapes.size > 1) {
      consistency.push({
        column: dataset.columns[index],
        forms: [...shapes.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([shape, count]) => ({ shape, count })),
      })
    }
    // 全表只有一种取值 = 常量列，任何按它的分组都只会得到一个组
    if (values.size === 1 && dataset.rows.length > 1) constantColumns.push(dataset.columns[index])
  }

  return {
    rows: dataset.rows.length,
    columns: dataset.columns.length,
    duplicateRows,
    emptyRate: totalCells === 0 ? 0 : emptyCells / totalCells,
    worstColumns: columnEmpty
      .map((count, index) => ({
        column: dataset.columns[index],
        emptyRate: dataset.rows.length === 0 ? 0 : count / dataset.rows.length,
      }))
      .filter((item) => item.emptyRate > 0)
      .sort((a, b) => b.emptyRate - a.emptyRate)
      .slice(0, 3),
    numericColumns,
    textColumns: dataset.columns.length - numericColumns,
    consistency: consistency.slice(0, 3),
    constantColumns,
  }
}

/* -----------------------------------------------------------------------------
 * 数据质量评分：把体检结果折算成可解释的维度分（0–100）。
 * 形态取自评分卡素材（标题 + 综合分 + 多维度进度条）——三个孤立数字不如
 * 「一个总分 + 哪一维在拖后腿」好读，且分数全部由 analyzeQuality 的统计折算。
 *
 * 只放"脏不脏"的两维，**不放"好不好用"**：曾经设想过第三维「可分析性 =
 * 数值列占比」，但那是范畴错误——文本列多的数据（客户名单、商品表）完全正常，
 * 把它算进质量分会让正常数据无端得低分。数值列信息在右上角的计数里已有。
 * -------------------------------------------------------------------------- */

export interface QualityDimension {
  label: string
  /** 0–100，保留一位小数 */
  value: number
  /** 这一维为什么重要（进度条旁的无障碍标签） */
  hint: string
}

export interface QualityScore {
  dimensions: QualityDimension[]
  /** 综合分：各维度算术平均（评分卡素材的口径） */
  average: number
}

/** 保留一位小数（避免 66.66666% 这种长尾撑坏进度条旁的数值列） */
function round1(value: number): number {
  return Math.round(value * 10) / 10
}

/**
 * 两维评分，全部从 analyzeQuality 的原始统计算出：
 *  - 完整性 = 1 − 空值率（空值让均值失真、计数偏少）
 *  - 唯一性 = 1 − 重复行率（重复行让计数翻倍、聚合值虚高）
 */
export function scoreQuality(dataset: Dataset): QualityScore {
  const report = analyzeQuality(dataset)
  // 没有数据行时"没有空值、没有重复"只是空集的平凡真，不等于质量好
  if (report.rows === 0) {
    return {
      dimensions: [
        { label: '完整性', value: 0, hint: '没有数据行可评估' },
        { label: '唯一性', value: 0, hint: '没有数据行可评估' },
      ],
      average: 0,
    }
  }
  const rowCount = Math.max(report.rows, 1)
  const dimensions: QualityDimension[] = [
    {
      label: '完整性',
      value: round1((1 - report.emptyRate) * 100),
      hint: '空值会让均值失真、计数偏少',
    },
    {
      label: '唯一性',
      value: round1((1 - report.duplicateRows / rowCount) * 100),
      hint: '重复行会让计数翻倍、聚合值虚高',
    },
  ]
  const average = round1(
    dimensions.reduce((total, item) => total + item.value, 0) / dimensions.length,
  )
  return { dimensions, average }
}

/* -----------------------------------------------------------------------------
 * 异常检测：盒须图口径（Q1 - 1.5·IQR / Q3 + 1.5·IQR）。
 * 不用 3σ——标准差本身会被异常值抬高，几个极端值就能把阈值撑到失效；
 * IQR 基于分位数，天生不受极端值影响。
 * -------------------------------------------------------------------------- */

export interface OutlierItem {
  /** 在 dataset.rows 里的行号（0 起，含表头偏移由调用方处理） */
  rowIndex: number
  value: number
  /** 超出盒须边界的幅度（IQR 倍数），越大越可疑 */
  deviation: number
  bound: 'high' | 'low'
}

export interface OutlierReport {
  column: string
  /** 参与检测的样本数（该列非空数值行） */
  sampleSize: number
  q1: number
  q3: number
  iqr: number
  lower: number
  upper: number
  outliers: OutlierItem[]
}

/**
 * 单列 IQR 异常检测。样本 < 4 或 IQR = 0（分布退化，如大量重复值）时
 * 返回 undefined——这两种情况分位数没有判别力，宁可不出结论。
 */
export function detectOutliers(dataset: Dataset, columnIndex: number): OutlierReport | undefined {
  if (dataset.columnTypes[columnIndex] !== 'number') return undefined
  const samples: { rowIndex: number; value: number }[] = []
  dataset.rows.forEach((row, rowIndex) => {
    const value = toNumber(row[columnIndex] ?? '')
    if (value !== undefined) samples.push({ rowIndex, value })
  })
  if (samples.length < 4) return undefined
  const sorted = samples.map((sample) => sample.value).sort((a, b) => a - b)
  const q1 = quantileOf(sorted, 0.25)
  const q3 = quantileOf(sorted, 0.75)
  const iqr = q3 - q1
  if (iqr === 0) return undefined
  const lower = q1 - 1.5 * iqr
  const upper = q3 + 1.5 * iqr
  const outliers = samples
    .filter((sample) => sample.value < lower || sample.value > upper)
    .map((sample) =>
      sample.value > upper
        ? { rowIndex: sample.rowIndex, value: sample.value, bound: 'high' as const, deviation: (sample.value - upper) / iqr }
        : { rowIndex: sample.rowIndex, value: sample.value, bound: 'low' as const, deviation: (lower - sample.value) / iqr },
    )
    .sort((a, b) => b.deviation - a.deviation)
  return {
    column: dataset.columns[columnIndex],
    sampleSize: samples.length,
    q1,
    q3,
    iqr,
    lower,
    upper,
    outliers,
  }
}

/** 全部数值列的异常检测结果（只保留有异常的列） */
export function detectAllOutliers(dataset: Dataset): OutlierReport[] {
  return dataset.columns
    .map((_, index) => detectOutliers(dataset, index))
    .filter((report): report is OutlierReport => report !== undefined && report.outliers.length > 0)
}

/* -----------------------------------------------------------------------------
 * 相关性：数值列两两皮尔逊相关系数。
 * |r| 的强度分级用通行口径（0.8 / 0.6 / 0.4 / 0.2 四档）。
 * -------------------------------------------------------------------------- */

export type CorrelationStrength = '极强' | '强' | '中等' | '弱' | '极弱'

export interface CorrelationItem {
  a: string
  b: string
  /** 皮尔逊 r，-1 ~ 1 */
  r: number
  strength: CorrelationStrength
  /** 成对样本数（两列都非空的行） */
  n: number
}

function strengthOf(r: number): CorrelationStrength {
  const abs = Math.abs(r)
  if (abs >= 0.8) return '极强'
  if (abs >= 0.6) return '强'
  if (abs >= 0.4) return '中等'
  if (abs >= 0.2) return '弱'
  return '极弱'
}

function pearson(samples: [number, number][]): number | undefined {
  const n = samples.length
  let sumX = 0
  let sumY = 0
  for (const [x, y] of samples) {
    sumX += x
    sumY += y
  }
  const meanX = sumX / n
  const meanY = sumY / n
  let covariance = 0
  let varianceX = 0
  let varianceY = 0
  for (const [x, y] of samples) {
    const dx = x - meanX
    const dy = y - meanY
    covariance += dx * dy
    varianceX += dx * dx
    varianceY += dy * dy
  }
  // 某一列无变异（全同值）时相关系数无定义
  if (varianceX === 0 || varianceY === 0) return undefined
  // 分开开方再相乘，不要写成 Math.sqrt(varianceX * varianceY)：
  // 数据量级到 1e150 时方差各约 1e300（接近上限），乘积溢出成 Infinity，
  // 完全相关的两列会被算成 r = 0；再大一点方差本身溢出，得到 NaN。
  const denominator = Math.sqrt(varianceX) * Math.sqrt(varianceY)
  if (!Number.isFinite(denominator) || denominator === 0) return undefined
  const r = covariance / denominator
  // 浮点误差可能让结果略微越过 [-1, 1]；非有限值一律按"算不出"处理，
  // 不要让它流到 UI（宽度会变成 NaN%）和导出文本里
  if (!Number.isFinite(r)) return undefined
  return Math.max(-1, Math.min(1, r))
}

/** 全部数值列两两相关性，按 |r| 降序（最强的排最前） */
export function correlate(dataset: Dataset): CorrelationItem[] {
  const numericIndexes = dataset.columns
    .map((_, index) => index)
    .filter((index) => dataset.columnTypes[index] === 'number')
  const pairs: CorrelationItem[] = []
  for (let i = 0; i < numericIndexes.length; i += 1) {
    for (let j = i + 1; j < numericIndexes.length; j += 1) {
      const columnA = numericIndexes[i]
      const columnB = numericIndexes[j]
      const samples: [number, number][] = []
      for (const row of dataset.rows) {
        const x = toNumber(row[columnA] ?? '')
        const y = toNumber(row[columnB] ?? '')
        if (x !== undefined && y !== undefined) samples.push([x, y])
      }
      if (samples.length < 3) continue
      const r = pearson(samples)
      if (r === undefined) continue
      pairs.push({
        a: dataset.columns[columnA],
        b: dataset.columns[columnB],
        r,
        strength: strengthOf(r),
        n: samples.length,
      })
    }
  }
  return pairs.sort((x, y) => Math.abs(y.r) - Math.abs(x.r))
}
