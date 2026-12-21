/* DataInsight 会话存储：文件后端 + 进程内缓存。
 *
 * 会话（session）= 一次分析对话的完整上下文：用户目标、智能体选择、工具调用轨迹、
 * 生成的报告、追问历史。与数据集的关系：一个数据集可以被多个会话分析，一个会话只绑定
 * 一个数据集。与报告的关系：报告是会话的产物，会话是报告的上下文。
 *
 * 设计参照 dsh-go 的 session API（create/list/archive/rename/watch），但适配
 * DataInsight 的单设备本地场景：无远程同步、无多用户、无 WebSocket 推送。
 *
 * 口径（与 datasets.js 一致）：
 *   目录  相对 __dirname 解析，DATAINSIGHT_SESSION_DIR 覆盖
 *   格式  一个会话一个 <sessionId>.json，含完整消息历史与报告引用
 *   淘汰  超过 DATAINSIGHT_MAX_SESSIONS 丢"最久未更新"；归档会话不参与淘汰
 *   损坏  解析失败的文件跳过并记住原因，命中该 id 时点名说明
 *   DATAINSIGHT_PERSIST=0 退回纯内存
 *
 * D5-T-195：会话管理从 dsh-go 引进，填补 DataInsight 无对话上下文的空白。
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const DEFAULT_MAX = 50
const FILE_SUFFIX = '.json'

let conf = null
function config() {
  if (conf) return conf
  const rawMax = Number.parseInt(process.env.DATAINSIGHT_MAX_SESSIONS ?? '', 10)
  conf = {
    dir: process.env.DATAINSIGHT_SESSION_DIR || path.join(__dirname, '..', '.data', 'sessions'),
    persist: process.env.DATAINSIGHT_PERSIST !== '0',
    max: Number.isFinite(rawMax) && rawMax > 0 ? rawMax : DEFAULT_MAX,
  }
  return conf
}

const cache = new Map() // id -> session 对象
const updatedAt = new Map() // id -> 最近更新时间戳
const corrupt = new Map() // id -> 读不出该文件的原因
let loaded = false
let lastWriteError = null

const isSessionId = (id) => typeof id === 'string' && /^sess_[0-9a-f]{12}$/.test(id)
const fileOf = (id) => path.join(config().dir, `${id}${FILE_SUFFIX}`)
const newId = () => `sess_${crypto.randomBytes(6).toString('hex')}`

const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

function rank(id) {
  if (updatedAt.has(id)) return updatedAt.get(id)
  try {
    return fs.statSync(fileOf(id)).mtimeMs
  } catch {
    return 0
  }
}

function loadOnce() {
  if (loaded) return
  loaded = true
  const { dir, persist } = config()
  if (!persist) return
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return // 目录还不存在 = 空库
  }
  for (const name of names) {
    if (!name.endsWith(FILE_SUFFIX)) continue
    const id = name.slice(0, -FILE_SUFFIX.length)
    if (!isSessionId(id)) continue
    const file = path.join(dir, name)
    try {
      const parsed = JSON.parse(stripBom(fs.readFileSync(file, 'utf8')))
      if (!parsed || !Array.isArray(parsed.messages) || !parsed.agentId || !parsed.datasetId) {
        throw new Error('缺少 messages/agentId/datasetId 字段，不像一份会话')
      }
      cache.set(id, parsed)
      updatedAt.set(id, parsed.updatedAt || fs.statSync(file).mtimeMs)
    } catch (err) {
      corrupt.set(id, `${err.message}（文件 ${name} 保留未动）`)
    }
  }
}

function write(id, session) {
  const { dir } = config()
  const file = fileOf(id)
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(session, null, 2), 'utf8')
    fs.renameSync(tmp, file)
    lastWriteError = null
  } catch (err) {
    lastWriteError = err.message
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      /* 临时文件也没删掉就算了 */
    }
    console.warn(`[session] 会话 ${id} 落盘失败：${err.message}（本进程仍可用，重启后需要重建）`)
  }
}

function drop(id) {
  cache.delete(id)
  updatedAt.delete(id)
  corrupt.delete(id)
  try {
    fs.rmSync(fileOf(id), { force: true })
  } catch {
    /* 文件本来就不在 */
  }
}

function evict() {
  // 归档会话不参与淘汰——用户明确保留的不应被自动清理
  const ids = [...new Set([...cache.keys(), ...corrupt.keys()])]
    .filter((id) => !cache.get(id)?.archived)
    .sort((a, b) => rank(a) - rank(b))
  while (ids.length > config().max) drop(ids.shift())
}

/**
 * 创建新会话。返回完整的会话对象（含 id）。
 *   agentId    使用的智能体档案 id
 *   datasetId  分析的数据集 id
 *   title      会话标题（可后续改名）
 *   goal       用户的初始分析目标
 */
function create({ agentId, datasetId, title, goal }) {
  loadOnce()
  if (!agentId || !datasetId) {
    throw new Error('创建会话必须指定 agentId 与 datasetId')
  }
  const id = newId()
  const now = Date.now()
  const session = {
    id,
    agentId,
    datasetId,
    title: title || `分析会话 ${new Date(now).toLocaleString('zh-CN')}`,
    goal: goal || '',
    createdAt: now,
    updatedAt: now,
    archived: false,
    reportId: null, // 生成报告后填入报告 id（关联 ReportArchive）
    messages: goal
      ? [{ role: 'user', content: goal, timestamp: now }]
      : [],
    toolCalls: [], // { method, params, result, timestamp, ok }
    metadata: {}, // 插件/扩展用自由字段
  }
  cache.set(id, session)
  updatedAt.set(id, now)
  write(id, session)
  evict()
  return session
}

/** 读取会话。返回副本（修改不回写），不存在或损坏时 null。 */
function get(id) {
  loadOnce()
  if (corrupt.has(id)) {
    throw new Error(`会话 ${id} 文件损坏：${corrupt.get(id)}`)
  }
  const session = cache.get(id)
  if (!session) return null
  updatedAt.set(id, Date.now()) // 读只更新内存时间戳，不写盘
  return JSON.parse(JSON.stringify(session)) // 返回副本
}

/** 列出所有会话。按 updatedAt 降序（最新的在前）。archived 参数控制是否包含归档。 */
function list({ includeArchived = false } = {}) {
  loadOnce()
  const all = [...cache.values()]
  const filtered = includeArchived ? all : all.filter((s) => !s.archived)
  return filtered.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

/** 追加一条消息到会话。role = 'user' | 'assistant' | 'system'。 */
function addMessage(id, { role, content, toolCalls: calls }) {
  loadOnce()
  const session = cache.get(id)
  if (!session) throw new Error(`会话 ${id} 不存在`)
  if (!['user', 'assistant', 'system'].includes(role)) {
    throw new Error(`消息 role 必须是 user/assistant/system，收到：${role}`)
  }
  const now = Date.now()
  const msg = { role, content, timestamp: now }
  if (calls && Array.isArray(calls)) {
    msg.toolCalls = calls
    // 工具调用也记到会话级的 toolCalls 总表（方便审计与回放）
    for (const c of calls) {
      session.toolCalls.push({ ...c, timestamp: now })
    }
  }
  session.messages.push(msg)
  session.updatedAt = now
  write(id, session)
  return msg
}

/** 关联报告：会话生成报告后，把 reportId 写进去。 */
function setReport(id, reportId) {
  loadOnce()
  const session = cache.get(id)
  if (!session) throw new Error(`会话 ${id} 不存在`)
  session.reportId = reportId
  session.updatedAt = Date.now()
  write(id, session)
}

/** 改名。 */
function rename(id, title) {
  loadOnce()
  const session = cache.get(id)
  if (!session) throw new Error(`会话 ${id} 不存在`)
  if (typeof title !== 'string' || !title.trim()) {
    throw new Error('标题不能为空')
  }
  session.title = title.trim()
  session.updatedAt = Date.now()
  write(id, session)
}

/** 归档 / 取消归档。归档会话不参与 LRU 淘汰。 */
function archive(id, archived = true) {
  loadOnce()
  const session = cache.get(id)
  if (!session) throw new Error(`会话 ${id} 不存在`)
  session.archived = Boolean(archived)
  session.updatedAt = Date.now()
  write(id, session)
}

/** 删除会话。返回删除结果（与 datasets.removeDataset 同口径：如实回答删了什么）。 */
function remove(id) {
  loadOnce()
  if (!isSessionId(id)) {
    return { found: null, fileRemoved: false, freedBytes: null, fileError: `编号格式不是 sess_ + 12 位十六进制：${id}` }
  }
  const hadReadable = cache.has(id)
  const hadUnreadable = corrupt.has(id)
  const file = fileOf(id)
  let freedBytes = null
  let fileRemoved = false
  let fileError = null
  try {
    freedBytes = fs.statSync(file).size
    fs.rmSync(file, { force: true })
    fileRemoved = true
  } catch (err) {
    if (err && err.code !== 'ENOENT') fileError = err.message
  }
  if (hadReadable || hadUnreadable || fileRemoved) drop(id)
  return {
    found: hadReadable ? 'readable' : hadUnreadable ? 'unreadable' : fileRemoved ? 'file-only' : null,
    fileRemoved,
    freedBytes,
    fileError,
  }
}

/** 按数据集 id 查找关联的所有会话。 */
function findByDataset(datasetId) {
  loadOnce()
  return [...cache.values()]
    .filter((s) => s.datasetId === datasetId)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

/** 按智能体 id 查找关联的所有会话。 */
function findByAgent(agentId) {
  loadOnce()
  return [...cache.values()]
    .filter((s) => s.agentId === agentId)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

/** 统计信息（与 datasets.storeStatus 同口径）。 */
function sessionStatus() {
  loadOnce()
  const total = cache.size
  const archived = [...cache.values()].filter((s) => s.archived).length
  const corruptCount = corrupt.size
  const dir = config().dir
  const persist = config().persist
  const max = config().max
  return { total, archived, active: total - archived, corrupt: corruptCount, dir, persist, max, lastWriteError }
}

module.exports = {
  create,
  get,
  list,
  addMessage,
  setReport,
  rename,
  archive,
  remove,
  findByDataset,
  findByAgent,
  sessionStatus,
  // 测试用
  _resetForTest() {
    cache.clear()
    updatedAt.clear()
    corrupt.clear()
    loaded = false
    conf = null
    lastWriteError = null
  },
}
