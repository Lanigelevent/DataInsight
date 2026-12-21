/* =============================================================================
 * 分析项目：一个数据集 = 一个可展开的分析工作区
 *
 * 「分析」Tab 是项目列表，点进去是该项目的工作区（统计 / 图表 / AI 洞察 / 对话）。
 * 项目只存「轻量状态」——数据集本身在 dataset.ts 里按 id 存，两边用 datasetId 关联：
 * 数据集删了，项目同步删（数据没了，分析没有意义）。
 *
 * 对话持久化的取舍：报告 + 全部问答可能几十 KB，而本机总额度约 5MB、还要留给数据集。
 * 因此只持久化「首轮报告 + 最近 N 轮问答」，更早的轮次不落盘（本次会话仍可看）。
 * ========================================================================== */

import { storage } from './storage'
import type { SearchResultItem } from './stepsearch'
import type { SemanticIssue } from './ai-insight'

/** 追问轮次（与 ai-insight.ts 的 ChatTurn 同构，这里不反向依赖它） */
export interface ProjectTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface AnalysisProject {
  id: string
  datasetId: string
  name: string
  createdAt: number
  updatedAt: number
  /** 首轮 AI 报告（生成过才有） */
  insight?: string
  /** 报告引用的网络来源 */
  sources?: SearchResultItem[]
  /**
   * 语义审查发现的问题（第二次模型调用，专查正则做不到的归属 / 口径 / 因果错误）。
   * 落盘是因为它来自额外的一次请求，刷新后重算要再花一次钱。
   */
  semantic?: SemanticIssue[]
  /** 首轮报告之后的问答轮次 */
  turns: ProjectTurn[]
  /**
   * 章节结构是否由**模型自主规划**（见 ai-insight 的 planChaptersByModel）。
   * 落盘是因为它刷新后要能照实显示——用户看到"自主规划"才知道路径是谁定的，
   * 而自主规划失败会静默回落到程序骨架，不记下来就分不清。
   */
  autonomous?: boolean
  /**
   * **生成 insight 时用的偏好**（风格 / 类型）。
   *
   * 为什么必须记：收旧版进 savedReports 时要标注"这版是什么偏好生成的"，
   * 而偏好在全局设置里、会变。用户"换成 concise 再重新生成"时，被收走的
   * 上一版其实是 indepth 生成的——用收旧版那一刻的当前偏好去标就标错了。
   */
  insightStyleId?: string
  insightTypeId?: string
  /**
   * **历史报告版本**（重新生成前的那些）。
   *
   * 为什么要有：此前 `insight` 是单份，重新生成即覆盖——用户换风格 / 类型
   * 试一次，上一版就没了，没法对比"换个写法结论差多少"。
   *
   * 上限按**体积**而非份数：实测 50 个样本的目标篇幅中位 3,608 字、最大
   * 31,031 字，差近 10 倍。固定"存 3 份"会让小数据浪费、大数据（单份已
   * 100KB）三份就 300KB 顶爆本机存储。按总量丢最旧的才是自适应的。
   */
  savedReports?: SavedReport[]
}

/** 一份历史报告：只留能区分版本与还原正文的最小信息 */
export interface SavedReport {
  /** 生成它时的风格与类型——同一份数据换风格试出差异，靠这两个字段标注 */
  styleId: string
  typeId: string
  /** 正文字数（列表里显示用，不必为它再算一遍） */
  chars: number
  savedAt: number
  text: string
}

const STORAGE_KEY = 'projects'
/** 落盘的对话轮数上限：再往前的只留在本次会话里 */
const MAX_PERSISTED_TURNS = 6
/** 历史报告版本占用的本机存储总量上限（字节） */
const SAVED_REPORTS_BUDGET = 1_500_000
/**
 * 历史版本的存储键前缀：按项目 id 单独存，与 dataset.ts 的 `dataset.<id>` 同一分层。
 *
 * 为什么必须拆出去：projects 原本是**整个数组存一个 key**，而 SAVED_REPORTS_BUDGET
 * 只管单个项目内部。于是一个项目把历史版本攒到 1.5MB，整个数组就写不进 5MB 配额了
 * ——那时用户给**别的**项目改名都会失败。更糟的是失败的那一项在 store 里留下的是
 * 上一次的旧版本（createProject 落的空项目），刷新后项目名还在、报告没了，
 * 而用户做的全是正常操作（实测：5 个各攒满历史的项目，只有 3 个真有报告）。
 *
 * 历史版本是**纯附属物**（丢了不丢当前报告与对话），拆出去后它写不下只影响它自己。
 */
const REPORTS_PREFIX = 'project.reports.'

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** 剥掉内联的历史版本（迁移与瘦身共用；不原地改，调用方传的可能是 state 对象） */
function withoutReports(project: AnalysisProject): AnalysisProject {
  if (project.savedReports === undefined) return project
  const copy: AnalysisProject = { ...project }
  delete copy.savedReports
  return copy
}

/**
 * 项目列表：按最近活动（updatedAt）降序——刚追问过的项目排最前。
 *
 * **不带 savedReports**：它现在按 id 存在 `project.reports.<id>` 里，列表页
 * （项目列表 / 数据集列表）只用到 id、名字与时间，没必要把几 MB 历史版本拖出来。
 *
 * 顺带做一次性迁移：旧形态把 savedReports 内联在 projects 里，读到就拆出去。
 */
export function listProjects(): AnalysisProject[] {
  const projects = storage.get<AnalysisProject[]>(STORAGE_KEY, [])
  if (!Array.isArray(projects)) return []
  // 旧形态：历史版本内联。拆出去再瘦身重写——不做这一步，老用户的第一个项目
  // 就会带着几 MB 历史版本继续把整个数组顶在配额边缘
  if (projects.some((project) => project.savedReports !== undefined)) {
    for (const project of projects) {
      // 空数组不写键：不留一个 `[]` 在存储里，读出来还得判一次
      const trimmed = trimSavedReports(project.savedReports)
      if (trimmed !== undefined && trimmed.length > 0) saveReports(project.id, trimmed)
    }
    storage.set(STORAGE_KEY, projects.map(withoutReports))
  }
  return [...projects].sort((a, b) => b.updatedAt - a.updatedAt)
}

/** 读某个项目的历史版本（拆出去单独存的那个键） */
function loadReports(id: string): SavedReport[] | undefined {
  const reports = storage.get<SavedReport[] | undefined>(REPORTS_PREFIX + id, undefined)
  return Array.isArray(reports) ? reports : undefined
}

/** 写某个项目的历史版本；返回是否真正落盘 */
function saveReports(id: string, reports: SavedReport[]): boolean {
  return storage.set(REPORTS_PREFIX + id, reports)
}

/**
 * 上次落盘的历史版本（id + 数组引用）。
 *
 * 为什么需要：追问 / 改名走的是 `{...current, patch}`，savedReports 会被原样带着走，
 * 于是"只是发了一轮追问"也会把整个历史版本重新 stringify 一遍——24 份 × 6 万字
 * 是 1.38MB，实测 5.66ms/次（低端安卓机上更贵）。
 *
 * 判**引用**而不是判内容：追问路径上 savedReports 是同一个数组引用（`{...current}`
 * 不改它），只有 useInsightFlow 收旧版时会造一个新数组。内容比较要 stringify 两边，
 * 省不下钱。
 *
 * 只记一条：用户同一时刻只在一个项目里工作，交替保存时最坏是多写一次，不会错。
 */
let lastWrittenReports: { id: string; reports: SavedReport[] } | undefined

function removeReports(id: string): void {
  storage.remove(REPORTS_PREFIX + id)
}

/**
 * 回收一份历史版本腾配额：砍掉**最旧**的那个项目（除正在保存的这个）的历史版本的一半。
 *
 * 为什么是"一半"而不是直接清空：砍半通常只要一两次就能腾出几百 KB，
 * 而清空会让那个项目一次性失去全部旧版。从最旧的项目开始——它最不可能
 * 正被用户翻看。
 *
 * 为什么排除 keepId：正在保存的项目往往就是 updatedAt 最小的那个（分章生成
 * 期间没有别的写入），不排除的话用户刚生成完报告，配套的历史版本立刻被自己
 * 这次保存砍掉——实测 12 个重项目里最新那个就剩 0 份。
 *
 * 返回是否真的回收了（调用方据此决定要不要重试写入）。
 */
export function reclaimOldestReports(keepId: string): boolean {
  const all = listProjects()
  for (const project of [...all].sort((a, b) => a.updatedAt - b.updatedAt)) {
    if (project.id === keepId) continue
    const reports = loadReports(project.id)
    if (reports === undefined || reports.length === 0) continue
    const half = reports.slice(0, Math.floor(reports.length / 2))
    if (half.length === 0) {
      removeReports(project.id)
      if (lastWrittenReports?.id === project.id) lastWrittenReports = undefined
    } else if (saveReports(project.id, half)) {
      lastWrittenReports = { id: project.id, reports: half }
    }
    return true
  }
  return false
}

export function loadProject(id: string): AnalysisProject | undefined {
  const project = listProjects().find((item) => item.id === id)
  if (!project) return undefined
  const reports = loadReports(id)
  // 没有历史版本就不写这个字段：旧形态项目读出来仍是 undefined，
  // 不会因为"拆键"这个动作凭空多出一个空数组
  return reports === undefined ? project : { ...project, savedReports: reports }
}

/** 按数据集找项目（一个数据集默认对应一个项目；也允许建多个） */
export function findProjectByDataset(datasetId: string): AnalysisProject | undefined {
  return listProjects().find((project) => project.datasetId === datasetId)
}

/** 新建项目（名称默认取数据集名 + 「分析」） */
/**
 * 新建项目。返回 undefined 表示没写进本机（localStorage 满了）——
 * 旧实现忽略写入结果，调用方照样导航到 /analysis/<id>，
 * 而 ProjectDetailPage 从存储里读不到该项目，首屏立刻显示「项目不在了」。
 */
export function createProject(datasetId: string, name: string): AnalysisProject | undefined {
  const now = Date.now()
  const project: AnalysisProject = {
    id: newId(),
    datasetId,
    name,
    createdAt: now,
    updatedAt: now,
    turns: [],
  }
  const ok = storage.set(STORAGE_KEY, [project, ...listProjects()])
  return ok ? project : undefined
}

/**
 * 保存项目，返回是否**项目本体**是否真正落盘。
 *
 * false 只可能是配额被数据集吃光了（历史版本写不下时会自动收敛，不会走到这一步）
 * ——页面这时提示"刷新后需要重新生成"是准确的。
 * 截断规则（曾经写错，会让刷新后静默丢一组问答）：
 * turns[0] 是首轮报告，之后是成对的「问 / 答」。
 * 直接 slice(-6) 会把报告挤出窗口——UI 与 askFollowup 都假设 turns[0] 是报告，
 * 于是刷新后最早那组问答被当成"报告"丢掉。
 * 正确做法：**永远保留 turns[0]，尾部按偶数条截取**，保证问答成对、不产生孤儿答案。
 */
export function saveProject(project: AnalysisProject): boolean {
  const projects = listProjects()
  const index = projects.findIndex((item) => item.id === project.id)
  const trimmed: AnalysisProject = {
    ...project,
    turns: trimTurns(project.turns),
    savedReports: trimSavedReports(project.savedReports),
  }
  // 历史版本拆出去单独落盘。项目本体先写——它是用户真正不能丢的东西
  // （当前报告 + 对话），而 savedReports 是附属物。
  const { savedReports, ...body } = trimmed
  const writeBody = () =>
    index === -1
      ? storage.set(STORAGE_KEY, [body, ...projects])
      : storage.set(STORAGE_KEY, projects.map((item, i) => (i === index ? body : item)))

  let stored = writeBody()
  // 项目本体优先于历史版本：写不进去，说明配额被各项目的历史版本吃光了。
  // 这时回收**最旧**那份历史版本再重试——用户少一版旧报告，好过当前报告与
  // 对话整个写不进去（修复前就是这么静默丢的：写不下的项在 store 里留下的是
  // createProject 落的空项目，刷新后项目名还在、报告没了）。
  let guard = 0
  while (!stored && reclaimOldestReports(project.id) && guard < 8) {
    stored = writeBody()
    guard += 1
  }
  if (!stored) return false

  // 历史版本：undefined = 调用方没带这个字段（listProjects 读出来的就不带），
  // 此时**不动**它——不能因为一次改名就把攒了好几个版本的历史清掉。
  // 显式传空数组才表示"清空"。
  if (savedReports === undefined) return true
  if (savedReports.length === 0) {
    removeReports(project.id)
    lastWrittenReports = undefined
    return true
  }
  // 引用与上次落盘相同 = 这次保存没动历史版本（追问 / 改名），跳过重写
  if (lastWrittenReports?.id === project.id && lastWrittenReports.reports === savedReports) {
    return true
  }
  // 写不下就收敛再试：历史版本可丢，但没有理由为它打扰用户
  // （页面上的存储不足提示是给"报告refresh后没了"准备的，那才是真损失）。
  let candidate = savedReports
  while (candidate.length > 0 && !saveReports(project.id, candidate)) {
    candidate = candidate.slice(0, Math.floor(candidate.length / 2))
  }
  if (candidate.length === 0) {
    removeReports(project.id)
    lastWrittenReports = undefined
  } else {
    lastWrittenReports = { id: project.id, reports: candidate }
  }
  return true
}

/**
 * 历史版本的体积收敛：从最新往最旧累加，超过总量上限就丢更旧的。
 *
 * 上限 1.5MB 的来处：本机存储通常 5–10MB，而它同时要放数据集本身
 * （superstore 9,994 行）与全部项目。1.5MB 留给历史版本，即使单份 100KB
 * 也能存十来份，而小数据（中位 3.6KB）几乎永远碰不到这个上限。
 *
 * **返回新数组**，不原地改——调用方传进来的是 state 里的对象。
 */
function trimSavedReports(saved: SavedReport[] | undefined): SavedReport[] | undefined {
  if (saved === undefined) return undefined
  if (saved.length === 0) return []
  let used = 0
  const kept: SavedReport[] = []
  // 从最新往最旧：savedReports 约定按 savedAt 降序（新的在前）
  for (const item of [...saved].sort((a, b) => b.savedAt - a.savedAt)) {
    const size = item.text.length + 200   // 200 ≈ 其余字段的固定开销
    if (used + size > SAVED_REPORTS_BUDGET && kept.length > 0) break
    used += size
    kept.push(item)
  }
  return kept.length === saved.length ? saved : kept
}

/** 报告（1 条）+ 最近若干组完整问答；总条数不超过 MAX_PERSISTED_TURNS */
function trimTurns(turns: ProjectTurn[]): ProjectTurn[] {
  if (turns.length <= MAX_PERSISTED_TURNS) return turns
  const [head, ...rest] = turns
  const budget = MAX_PERSISTED_TURNS - 1
  const evenBudget = budget - (budget % 2)
  let tail = rest.length > evenBudget ? rest.slice(-evenBudget) : rest
  // 截取窗口可能从某条回答中间切开：对话结构是「问 / 答」成对，
  // 以 assistant 开头的尾巴会变成孤儿答案（UI 会直接丢掉它，等于少了一组问答）。
  const firstQuestion = tail.findIndex((turn) => turn.role === 'user')
  if (firstQuestion > 0) tail = tail.slice(firstQuestion)
  // 末尾悬空的问题（发出去了、回答还没回来就刷新）不落盘：
  // 刷新后无法补答，留着只会显示一条永远没有回答的提问。
  if (tail.length > 0 && tail[tail.length - 1].role === 'user') tail = tail.slice(0, -1)
  return [head, ...tail]
}

/** 重命名项目。返回是否真正落盘——配额满时 UI 不能再提示"已重命名"。 */
export function renameProject(id: string, name: string): boolean {
  const trimmed = name.trim()
  if (trimmed === '') return false
  const project = loadProject(id)
  if (!project) return false
  return saveProject({ ...project, name: trimmed, updatedAt: Date.now() })
}

/** 数据集被删时，连同它的项目一起清掉 */
export function deleteProjectsByDataset(datasetId: string): void {
  const removed = listProjects().filter((project) => project.datasetId === datasetId)
  storage.set(
    STORAGE_KEY,
    listProjects().filter((project) => project.datasetId !== datasetId),
  )
  for (const project of removed) removeReports(project.id)
}

export function deleteProject(id: string): void {
  storage.set(
    STORAGE_KEY,
    listProjects().filter((project) => project.id !== id),
  )
  removeReports(id)
}

/** 清空全部项目（设置页「清除本机数据」用：数据集没了，报告与对话也没有意义了） */
export function clearAllProjects(): void {
  for (const project of listProjects()) removeReports(project.id)
  storage.remove(STORAGE_KEY)
}
