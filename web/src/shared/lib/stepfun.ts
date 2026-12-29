/* =============================================================================
 * 大模型接入：provider（接入方式）× vendor（API 服务商）
 *
 * 两层结构：
 *  接入方式 provider —— 走哪一路后端
 *    · step-plan     开放平台 API（已落地）：用户自备 Key，下面的服务商任选
 *    · amoo-system   系统模型调度（预留位）：STEPX Neo 生态，不需要 Key
 *  API 服务商 vendor —— step-plan 之下选哪家（全部是 OpenAI 兼容的
 *    /chat/completions，换服务商 = 换 baseURL + 模型清单 + Key）
 *
 * 为什么服务商要可配：只绑 Step 一家，用户手里已有的 DeepSeek / 通义 / 智谱
 * Key 就用不上；而这些家的接口都是 OpenAI 兼容的，接进来只是换三个常量。
 *
 * amoo-system 仍然**没有接通**：公开资料里购机赠送的 Token Plan 只能通过
 * Step Studio 生态（Step AOS 内的原生智能体应用）消耗，Step AOS 对外开放的方向是
 * MCP / A2A（App 作为**被调方**把能力开放给 Amoo，而不是 App 调用 Amoo 的模型），
 * 独立 APK 拿不到系统模型调度的契约。所以只留类型与注册位，**不写死任何 URL /
 * 参数 / 鉴权方式**——写死一个不存在的契约比不写更糟。
 *
 * 新增一个服务商时：在 VENDORS 里加一条（baseUrl / models / keyLabel），其余不用改。
 * 接通 amoo-system：见 amooSystemProvider 上方的注释。
 *
 * 两条链路：真机走壳的 request（容器代发、无 WebView CORS 限制）；
 * 浏览器 / 在线预览走 fetch——多数服务商不带浏览器 CORS 头，预览里会失败，
 * 这时给出明确错误提示（不做假数据兜底），引导到真机使用。
 * ========================================================================== */

import { getBridgeMode, invokeNative } from '@/shared/bridge'
import { storage } from './storage'

/* =============================================================================
 * API 服务商（OpenAI 兼容）
 * ========================================================================== */

/** 服务商稳定标识（存本机的值，别改已上线的标识） */
export type VendorId =
  | 'stepfun'
  | 'deepseek'
  | 'qwen'
  | 'zhipu'
  | 'moonshot'
  | 'minimax'
  | 'openai'
  | 'siliconflow'

export interface VendorOption {
  id: VendorId
  label: string
  /** OpenAI 兼容的 base URL（不含 /chat/completions） */
  baseUrl: string
  /** 该服务商的主力模型；厂商上新后用户可用「自定义模型」兜底 */
  models: StepModelOption[]
  /** Key 输入框的标签（如「DeepSeek API Key」） */
  keyLabel: string
  /** 去哪里拿 Key（设置页 Key 区下方的一行提示） */
  keyHint: string
  /** 联网检索（StepSearch）只认阶跃星辰的 Key，别家没有这条路 */
  supportsSearch: boolean
}

export interface StepModelOption {
  id: string
  label: string
  hint: string
}

/**
 * 服务商清单。模型 ID 取各家当前在售的主力型号。
 *
 * ⚠️ 本清单核基于 2026-10-20 的官方文档（链接见各处 keyHint），大厂迭代很快——
 * 已确认下线的旧 ID 不要留在清单里（调过去只会拿到 404 / 报错）：
 *   · DeepSeek：deepseek-chat / deepseek-reasoner 已于 2026-07-24 退役
 *     （api-docs.deepseek.com/zh-cn/updates/）
 *   · Moonshot：moonshot-v1-8k/32k/128k 全系已于 2026-08-31 下线
 *     （platform.kimi.ai/docs/platform-changelog）
 *   · MiniMax：MiniMax-Text-01 / abab6.5s-chat 已不在可用列表
 *   · 通义：qwen-turbo 已下线（2026-10-10 批次）
 * 聚合平台（硅基流动）模型 ID 带「厂商/模型名」命名空间且变动频繁，这里不列死，
 * 靠「自定义模型」让用户填——给一个过期 ID 比不给更糟。
 */
export const VENDORS: VendorOption[] = [
  {
    id: 'stepfun',
    label: '阶跃星辰 Step',
    baseUrl: 'https://api.stepfun.com/step_plan/v1',
    models: [
      { id: 'step-5-preview', label: 'Step 5 Preview', hint: '新一代旗舰基模，1M 上下文，图文视频输入' },
      { id: 'step-3.7-flash', label: 'Step 3.7 Flash', hint: '多模态推理旗舰，256K 上下文，Agent 与 Coding' },
      { id: 'step-router-v1', label: 'Router 自动路由', hint: '按任务复杂度自动选择模型' },
      { id: 'step-1o-turbo-vision', label: 'Step 1o Turbo Vision', hint: '视觉理解，图片问答' },
    ],
    keyLabel: 'Step API Key',
    keyHint: '阶跃星辰开放平台 → 控制台创建 API Key；联网检索也走这一把',
    supportsSearch: true,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    models: [
      { id: 'deepseek-flash', label: 'DeepSeek Flash', hint: 'V4.1 主力，1M 上下文，支持图像理解' },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', hint: '高阶推理，1M 上下文，纯文本' },
    ],
    keyLabel: 'DeepSeek API Key',
    keyHint: 'platform.deepseek.com → API Keys 创建',
    supportsSearch: false,
  },
  {
    id: 'qwen',
    label: '阿里通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen3.8-max', label: 'Qwen3.8 Max', hint: '最强推理，1M 上下文，成本较高' },
      { id: 'qwen3.7-plus', label: 'Qwen3.7 Plus', hint: '官方默认推荐，能力与成本均衡' },
      { id: 'qwen3.8-flash', label: 'Qwen3.8 Flash', hint: '轻量低成本，效果接近旗舰' },
    ],
    keyLabel: '阿里云百炼 API Key',
    keyHint: '阿里云百炼控制台 → API-KEY 管理创建',
    supportsSearch: false,
  },
  {
    id: 'zhipu',
    label: '智谱 AI',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: [
      { id: 'glm-5.3', label: 'GLM-5.3', hint: '当前旗舰，1M 上下文，编程与 Agent' },
      { id: 'glm-5.3-flash', label: 'GLM-5.3 Flash', hint: '原生多模态，价格约为旗舰 1/10' },
      { id: 'glm-4.6', label: 'GLM-4.6', hint: '高级编码与工具调用' },
      { id: 'glm-4.7-flash', label: 'GLM-4.7 Flash', hint: '免费档，响应快' },
    ],
    keyLabel: '智谱 API Key',
    keyHint: 'open.bigmodel.cn → API Keys 创建',
    supportsSearch: false,
  },
  {
    id: 'moonshot',
    label: '月之暗面 Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: [
      { id: 'kimi-k3', label: 'Kimi K3', hint: '旗舰，1M 上下文，原生多模态' },
      { id: 'kimi-k2.6', label: 'Kimi K2.6', hint: '通用多模态，256K 上下文，思考可开关' },
      { id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code', hint: '编程专用，思考常开' },
    ],
    keyLabel: 'Moonshot API Key',
    keyHint: 'platform.moonshot.cn → API Key 管理创建',
    supportsSearch: false,
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    baseUrl: 'https://api.minimaxi.com/v1',
    models: [
      { id: 'MiniMax-M3.1-Flash', label: 'MiniMax M3.1 Flash', hint: '最新，1M 上下文，多模态编程' },
      { id: 'MiniMax-M3', label: 'MiniMax M3', hint: '1M 上下文，多模态编程' },
      { id: 'MiniMax-M2.7', label: 'MiniMax M2.7', hint: '204.8K 上下文，文本主力' },
    ],
    keyLabel: 'MiniMax API Key',
    keyHint: 'MiniMax 开放平台 → 账户管理 → API Key 创建',
    supportsSearch: false,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-6-astra', label: 'GPT-6 Astra', hint: '当前旗舰，最强推理与编码' },
      { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', hint: '接近旗舰的能力，价格更低' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna', hint: '低成本高并发' },
      { id: 'gpt-4o', label: 'GPT-4o', hint: '上一代主力多模态，仍在线' },
    ],
    keyLabel: 'OpenAI API Key',
    keyHint: 'platform.openai.com → API Keys 创建（国内需可访问 OpenAI 的网络）',
    supportsSearch: false,
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    // 聚合平台：模型 ID 形如「deepseek-ai/DeepSeek-V4-Pro」「zai-org/GLM-5.3」，
    // 命名空间 + 型号变动频繁，不列死——用「自定义模型」填
    models: [],
    keyLabel: '硅基流动 API Key',
    keyHint: 'cloud.siliconflow.cn → API Key 创建；模型 ID 请在模型选择里用「自定义模型」填写',
    supportsSearch: false,
  },
]

const VENDOR_STORAGE = 'stepfun.vendor'
const MODEL_STORAGE = 'stepfun.model'
const CUSTOM_MODEL_STORAGE = 'stepfun.customModel'

/** 设置页「API 服务商」列表的数据源（顺序即展示顺序） */
export function listVendors(): VendorOption[] {
  return VENDORS
}

export function getVendorId(): VendorId {
  const saved = storage.get<string>(VENDOR_STORAGE, '')
  return VENDORS.some((vendor) => vendor.id === saved) ? (saved as VendorId) : 'stepfun'
}

export function setVendorId(id: VendorId): void {
  storage.set(VENDOR_STORAGE, id)
}

export function getVendor(vendorId?: VendorId): VendorOption {
  const id = vendorId ?? getVendorId()
  return VENDORS.find((vendor) => vendor.id === id) ?? VENDORS[0]
}

/* =============================================================================
 * 实时模型查询：向服务商拉当前账户真正可用的模型清单
 *
 * 为什么要有：VENDORS 里的清单是"某个时间点核对过的快照"，大厂迭代很快
 * （DeepSeek 的 chat/reasoner、Kimi 的 moonshot-v1 全系都是说下线就下线）。
 * OpenAI 兼容的服务商基本都提供 `GET {baseUrl}/models`（同一个 Key 鉴权），
 * 返回该账户此刻能调用的模型——以它为准，本地清单只作兜底。
 *
 * 拉到的结果只做两件事：① 与本地清单 diff，告诉你"新上了什么 / 下架了什么"；
 * ② 你确认后写入本地扩展清单（extraModels），之后模型选择里就能直接选。
 * 不自动改动用户已选的模型——已选的模型被下线时，getModel() 自己会回落。
 * ========================================================================== */

/** 实时拉取的结果（按服务商分别缓存，带时间戳） */
export interface LiveModels {
  /** 服务商返回的模型 ID（已去重、按返回顺序） */
  ids: string[]
  /** 拉取时间（ms） */
  fetchedAt: number
}

const LIVE_MODELS_STORAGE = 'stepfun.liveModels'
/** 用户确认加入的新模型（本地清单之外的扩展） */
const EXTRA_MODELS_STORAGE = 'stepfun.extraModels'

interface LiveModelsStore {
  [vendorId: string]: LiveModels
}

interface ExtraModelsStore {
  [vendorId: string]: string[]
}

function readJson<T>(key: string, fallback: T): T {
  return storage.get<T>(key, fallback)
}

/** 某家服务商上次实时拉到的模型（没有记录返回空） */
export function getLiveModels(vendorId: VendorId): LiveModels | undefined {
  const store = readJson<LiveModelsStore>(LIVE_MODELS_STORAGE, {})
  return store[vendorId]
}

/** 用户确认加入的扩展模型 ID */
export function getExtraModels(vendorId: VendorId): string[] {
  const store = readJson<ExtraModelsStore>(EXTRA_MODELS_STORAGE, {})
  return store[vendorId] ?? []
}

/** 把实时发现的新模型写入本地扩展（模型选择里立即可选） */
export function addExtraModels(vendorId: VendorId, ids: string[]): void {
  const store = readJson<ExtraModelsStore>(EXTRA_MODELS_STORAGE, {})
  const current = store[vendorId] ?? []
  store[vendorId] = [...new Set([...current, ...ids])]
  storage.set(EXTRA_MODELS_STORAGE, store)
}

/** 当前生效的模型清单 = 内置 + 用户确认加入的扩展 */
export function getModels(vendorId?: VendorId): StepModelOption[] {
  const vendor = getVendor(vendorId)
  const extras = getExtraModels(vendor.id)
  if (extras.length === 0) return vendor.models
  const known = new Set(vendor.models.map((model) => model.id))
  return [
    ...vendor.models,
    ...extras
      .filter((id) => !known.has(id))
      .map((id) => ({ id, label: id, hint: '检查模型更新时发现的新模型' })),
  ]
}

export interface ModelUpdateDiff {
  vendorId: VendorId
  /** 官方有、本地清单没有（新上线） */
  added: string[]
  /** 本地清单有、官方已没有（已下线） */
  removed: string[]
  /** 官方返回的总数（0 可能是端点不支持或账户无权限） */
  liveCount: number
}

/**
 * 把实时拉到的 ID 与本地清单（内置 + 扩展）对比。
 * 纯函数——网络失败在调用方处理，这里只算差集。
 */
export function diffModels(vendorId: VendorId, liveIds: string[]): ModelUpdateDiff {
  const local = new Set(getModels(vendorId).map((model) => model.id))
  const live = new Set(liveIds)
  return {
    vendorId,
    added: liveIds.filter((id) => !local.has(id)),
    removed: [...local].filter((id) => !live.has(id)),
    liveCount: live.size,
  }
}

/**
 * 向服务商拉当前账户可用的模型列表（`GET {baseUrl}/models`）。
 *
 * 容错：不是所有服务商都开放这个端点（或账户无权访问）——这时抛 StepError，
 * message 说清是哪一家、什么原因，不假装成功。真机走壳的 request（无 CORS），
 * 浏览器直连（部分服务商不带 CORS 头，预览里会失败并如实提示）。
 */
export async function fetchLiveModels(vendorId: VendorId): Promise<LiveModels> {
  const vendor = getVendor(vendorId)
  const apiKey = getApiKey()
  if (apiKey === '') {
    throw new StepError('no-key', `还没有配置 ${vendor.keyLabel}，无法查询模型列表`)
  }
  const url = `${vendor.baseUrl}/models`

  let ids: string[]
  if (getBridgeMode() === 'native') {
    const res = await invokeNative('request', {
      url,
      method: 'GET',
      dataType: 'json',
      timeout: 20000,
      header: { Authorization: `Bearer ${apiKey}` },
    })
    if (res.statusCode >= 400) {
      throw new StepError(
        res.statusCode === 401 || res.statusCode === 403 ? 'auth' : 'network',
        `${vendor.label} 的模型列表查询失败（${res.statusCode}）`,
      )
    }
    ids = readModelIds(res.data)
  } else {
    let response: Response
    try {
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${apiKey}` },
      })
    } catch {
      throw new StepError('network', '预览环境无法直连该服务商，请到真机（App 壳）里查询')
    }
    if (!response.ok) {
      throw new StepError(
        response.status === 401 || response.status === 403 ? 'auth' : 'network',
        `${vendor.label} 的模型列表查询失败（${response.status}）`,
      )
    }
    ids = readModelIds(await response.json().catch(() => undefined))
  }

  if (ids.length === 0) {
    throw new StepError('network', `${vendor.label} 没有返回可用的模型列表`)
  }
  const result: LiveModels = { ids, fetchedAt: Date.now() }
  const store = readJson<LiveModelsStore>(LIVE_MODELS_STORAGE, {})
  store[vendorId] = result
  storage.set(LIVE_MODELS_STORAGE, store)
  return result
}

/** 解析 OpenAI 兼容的 /models 响应：{ data: [{ id }] } */
function readModelIds(data: unknown): string[] {
  const payload = data as { data?: { id?: string }[] } | undefined
  const list = Array.isArray(payload?.data) ? payload.data : []
  const ids: string[] = []
  for (const item of list) {
    if (typeof item?.id === 'string' && item.id !== '' && !ids.includes(item.id)) {
      ids.push(item.id)
    }
  }
  return ids
}

/* ---------- 接入方式（provider） ---------- */
/** 接入方式的稳定标识 */
export type ProviderId = 'step-plan' | 'amoo-system'

export interface ChatProvider {
  id: ProviderId
  label: string
  hint: string
  available(): { ok: true } | { ok: false; reason: string }
  chat(messages: ChatMessage[], model: string, options: ChatOptions): Promise<ChatResult>
}

/* ---------- Key 与本机存储 ---------- */

const KEY_STORAGE = 'stepfun.apiKey'
const KEY_SESSION = `app.${KEY_STORAGE}`
let memoryKey = ''

function sessionStorageOrNull(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null
  } catch {
    return null
  }
}

function readSessionKey(store: Storage): string {
  try {
    const raw = store.getItem(KEY_SESSION)
    if (raw === null) return ''
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'string' ? parsed.trim() : ''
  } catch {
    return ''
  }
}

function writeSessionKey(store: Storage, value: string): void {
  try {
    store.setItem(KEY_SESSION, JSON.stringify(value))
  } catch {
    // 会话存储不可用（隐私模式）：退到本页内存，不落 localStorage
  }
}

/**
 * G-3（2026-12-29）：Key 只放当前标签页的 sessionStorage（关掉页面即清除），
 * 不再明文写 localStorage；旧版留在 localStorage 的键在首次读取时迁进本会话并立刻抹掉。
 */
export function getApiKey(): string {
  const session = sessionStorageOrNull()
  if (!session) return memoryKey
  const current = readSessionKey(session)
  if (current !== '') return current
  const legacy = storage.get<string>(KEY_STORAGE, '').trim()
  if (legacy !== '') {
    writeSessionKey(session, legacy)
    memoryKey = legacy
    storage.remove(KEY_STORAGE)
    return legacy
  }
  return memoryKey
}

export function setApiKey(key: string): void {
  const value = key.trim()
  memoryKey = value
  const session = sessionStorageOrNull()
  if (session) writeSessionKey(session, value)
  storage.remove(KEY_STORAGE)
}

export function clearApiKey(): void {
  memoryKey = ''
  const session = sessionStorageOrNull()
  if (session) {
    try {
      session.removeItem(KEY_SESSION)
    } catch {
      // ignore
    }
  }
  storage.remove(KEY_STORAGE)
}

/** 自定义模型 ID（服务商清单里没有的模型走这条；填了就以它为准） */
export function getCustomModel(): string {
  return storage.get<string>(CUSTOM_MODEL_STORAGE, '')
}

export function setCustomModel(model: string): void {
  storage.set(CUSTOM_MODEL_STORAGE, model.trim())
}

export type ChatRole = 'system' | 'user' | 'assistant'

export interface ChatMessage {
  role: ChatRole
  content: string
}

export interface ChatResult {
  content: string
  totalTokens?: number
  model: string
  /**
   * 输出因 max_tokens 被截断（finish_reason === 'length'）。
   * 报告被截断时末尾会戛然而止——不告诉用户，他会以为模型就写到这儿。
   */
  truncated?: boolean
}

/** 对话采样参数；不传时用保守默认（连接测试 / 检索词生成要求稳） */
export interface ChatOptions {
  /** 采样温度。分析报告用 0.7 降低模板化（见 writing-rules.ts） */
  temperature?: number
  /** 输出上限，默认 16384（原 4096 会把大数据集的深度报告切断在正文中间） */
  maxTokens?: number
  /**
   * 输出被上限截断时自动续写。默认开启——不管上限设成多大，
   * 长报告都可能超，续写是唯一能"写多少算多少"的办法。
   * 续写次数上限见 MAX_CONTINUATIONS，每次都带"不要重复已写内容"的指令。
   */
  continueOnTruncate?: boolean
  /**
   * 续写时告知总目标字数。不传时模型只知道"接着写"，不知道整体该写多长——
   * 可能草草收尾（远短于目标），也可能为写完而注水。
   */
  targetChars?: number
}

/** 续写次数上限：3 次 × 16K ≈ 6 万 token，足够任何分析报告 */
const MAX_CONTINUATIONS = 3

/** 面向用户的错误分类（不把 Key / 原始报文暴露到界面） */
export type StepErrorKind = 'auth' | 'quota' | 'bad-request' | 'network' | 'no-key' | 'unsupported'

export class StepError extends Error {
  readonly kind: StepErrorKind
  constructor(kind: StepErrorKind, message: string) {
    super(message)
    this.name = 'StepError'
    this.kind = kind
  }
}

interface ChatCompletionResponse {
  choices?: { message?: { content?: string }; finish_reason?: string }[]
  usage?: { total_tokens?: number }
  model?: string
  error?: { message?: string; type?: string; code?: string }
}

function mapHttpFailure(status: number, body: unknown): StepError {
  const payload = body as ChatCompletionResponse | undefined
  const detail = payload?.error?.code ?? payload?.error?.type ?? ''
  if (status === 401 || status === 403) {
    return new StepError('auth', 'API Key 无效或已失效，请在设置里检查后重填')
  }
  if (status === 429) {
    return new StepError('quota', '请求太频繁或额度已达周期上限，稍后再试')
  }
  if (status === 402) {
    return new StepError('quota', '账户余额不足，请充值后重试')
  }
  if (status === 400 && /model/i.test(detail)) {
    return new StepError('bad-request', '当前账户不支持所选模型，请换个模型再试')
  }
  if (status === 400) {
    return new StepError('bad-request', '请求内容不被接受，请减少数据量后重试')
  }
  return new StepError('network', `模型服务返回 ${status}，请稍后重试`)
}

/* ---------- 模型解析：自定义优先，否则取当前服务商清单 ---------- */

/** 当前生效的模型 ID（自定义模型填了就以它为准） */
export function getModel(): string {
  const custom = getCustomModel()
  if (custom !== '') return custom
  const saved = storage.get<string>(MODEL_STORAGE, '')
  const models = getModels()
  return models.some((model) => model.id === saved) ? saved : (models[0]?.id ?? '')
}

export function setModel(model: string): void {
  storage.set(MODEL_STORAGE, model)
}

/** 当前模型的展示名（自定义模型直接显示 ID） */
export function getModelLabel(): string {
  const model = getModel()
  return getModels().find((item) => item.id === model)?.label ?? model
}

/* ---------- 接入方式实现 ---------- */

const stepPlanProvider: ChatProvider = {
  id: 'step-plan',
  label: '开放平台 API',
  hint: 'OpenAI 兼容的服务商任选（阶跃 / DeepSeek / 通义 / 智谱 / Kimi / MiniMax / OpenAI），按对应账户计费',
  available() {
    const vendor = getVendor()
    if (getApiKey() === '') {
      return { ok: false, reason: `还没有配置 ${vendor.keyLabel}` }
    }
    // 聚合平台的模型 ID 不列死，没填自定义模型时不给调（空 model 只会换来一个 400）
    if (vendor.models.length === 0 && getCustomModel() === '') {
      return {
        ok: false,
        reason: '请先在「分析模型」里用「自定义模型」填写要用的模型 ID',
      }
    }
    return { ok: true }
  },
  chat(messages, model, options) {
    return requestChat(getApiKey(), model, messages, options)
  },
}

/* ---------- 预留：系统模型调度（AMOO / 赠送 Token Plan）----------
 *
 * **这是预留位，尚未接通。** 不写死 URL / 参数 / 鉴权方式，原因：
 *  - 公开资料里，购机赠送的 Token Plan 只能通过 Step Studio 生态（Step AOS 内的
 *    原生智能体应用）消耗，独立 APK 拿不到系统模型调度的契约；
 *  - Step AOS 对外开放走 MCP / A2A，方向是 App 把能力开放给 Amoo 调用（被调方），
 *    不是 App 调用 Amoo 的模型（调用方）。
 *
 * 接通条件（满足其一即可动手，接通后本文件的其它地方都不用改）：
 *  1. 平台上架「系统模型 / AMOO」连接器 —— 按连接器的真实能力接入
 *     （inspect_connector 拿 app_runtime 与 abilities，download_connector 并核对
 *     status=success，见 AGENTS.md §14），把 chat() 接到真实调用上；
 *  2. Step AOS 开放 App 侧模型调用 API —— 按官方契约补 chat() 与 available()。
 * ========================================================================== */

const amooSystemProvider: ChatProvider = {
  id: 'amoo-system',
  label: '系统模型 · AMOO',
  hint: 'STEPX Neo 生态内的系统模型调度，扣购机赠送的 Token Plan，不需要 Key、模型由系统指定',
  available() {
    return {
      ok: false,
      reason:
        'Step AOS 生态专用，独立 APK 版暂不支持。赠送的 Token Plan 目前只能通过 Step Studio ' +
        '生态版使用（见工程根目录 STEP_STUDIO_BRIEF.md）；本工程是通用安卓包，拿不到系统模型调用契约。',
    }
  },
  async chat() {
    throw new StepError(
      'unsupported',
      '系统模型调度尚未对独立 APK 开放，请先把接入方式切回「开放平台 API」',
    )
  },
}

const PROVIDERS: Record<ProviderId, ChatProvider> = {
  'step-plan': stepPlanProvider,
  'amoo-system': amooSystemProvider,
}

const PROVIDER_STORAGE = 'stepfun.provider'

/** 设置页「接入方式」列表的数据源（顺序即展示顺序） */
export function listProviders(): ChatProvider[] {
  return [stepPlanProvider, amooSystemProvider]
}

export function getProviderId(): ProviderId {
  const saved = storage.get<string>(PROVIDER_STORAGE, '')
  return saved === 'amoo-system' ? 'amoo-system' : 'step-plan'
}

export function setProviderId(id: ProviderId): void {
  storage.set(PROVIDER_STORAGE, id)
}

/**
 * 当前接入方式能不能立刻调用——UI 用它决定显示什么：
 * needsKey = 该去填 Key；unsupported = 这条路没接通（给原因 + 切回入口）；
 * canSearch = 联网检索可不可用（StepSearch 只认阶跃星辰的 Key）。
 */
export interface AccessStatus {
  providerId: ProviderId
  vendorId: VendorId
  ready: boolean
  needsKey: boolean
  canSearch: boolean
  /** 不可用原因（ready 为 true 时为空） */
  reason?: string
}

export function getAccessStatus(): AccessStatus {
  const provider = PROVIDERS[getProviderId()]
  const status = provider.available()
  if (status.ok) {
    return {
      providerId: provider.id,
      vendorId: getVendorId(),
      ready: true,
      needsKey: false,
      canSearch: getVendor().supportsSearch,
    }
  }
  return {
    providerId: provider.id,
    vendorId: getVendorId(),
    ready: false,
    needsKey: provider.id === 'step-plan' && getApiKey() === '',
    canSearch: false,
    reason: status.reason,
  }
}

/* ---------- 请求 ---------- */

async function requestChat(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  options: ChatOptions,
): Promise<ChatResult> {
  // baseURL 跟当前服务商走：换服务商只换这一个常量
  const url = `${getVendor().baseUrl}/chat/completions`
  const payload = {
    model,
    messages,
    temperature: options.temperature ?? 0.3,
    // 旧值 2048 对中文深度报告不够：约 2000 字就断在正文中间，
    // 而且模型不会报错（finish_reason=length），用户只看到"报告没写完"。
    // 16384 是"大多数模型都支持"的一档；真超了还有 chatStep 的续写兜底。
    max_tokens: options.maxTokens ?? 16384,
    stream: false,
  }

  if (getBridgeMode() === 'native') {
    const res = await invokeNative('request', {
      url,
      method: 'POST',
      data: payload,
      dataType: 'json',
      timeout: 60000,
      header: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
    })
    // 4xx/5xx 走成功回调，必须自己判 statusCode
    if (res.statusCode >= 400) throw mapHttpFailure(res.statusCode, res.data)
    return readCompletion(res.data, model)
  }

  // 浏览器 / 在线预览：多数服务商不带浏览器 CORS 头，直连会失败——如实报错，不做假数据
  let response: Response
  // 浏览器分支没有壳的 timeout，必须自己兜：否则网络挂起时 loading 永远转下去
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 60000)
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new StepError('network', '模型服务响应超时（60 秒），请重试')
    }
    throw new StepError(
      'network',
      '预览环境无法直连模型服务，请在真机（App 壳）中使用 AI 分析',
    )
  } finally {
    clearTimeout(timer)
  }
  if (!response.ok) throw mapHttpFailure(response.status, await response.json().catch(() => undefined))
  return readCompletion(await response.json(), model)
}

function readCompletion(data: unknown, fallbackModel: string): ChatResult {
  const payload = data as ChatCompletionResponse
  const content = payload?.choices?.[0]?.message?.content
  if (typeof content !== 'string' || content.trim() === '') {
    throw new StepError('network', '模型没有返回内容，请重试')
  }
  return {
    content: content.trim(),
    totalTokens: payload.usage?.total_tokens,
    model: payload.model ?? fallbackModel,
    // 深度报告很容易顶到 max_tokens：如实上报，别让用户以为报告本来就这么短
    truncated: payload?.choices?.[0]?.finish_reason === 'length',
  }
}

/** 调一次对话；接入方式不可用时抛出对应错误（调用方引导去设置 / 切回） */
export async function chatStep(
  messages: ChatMessage[],
  model = getModel(),
  options: ChatOptions = {},
): Promise<ChatResult> {
  const provider = PROVIDERS[getProviderId()]
  const status = provider.available()
  if (!status.ok) {
    throw new StepError(
      provider.id === 'amoo-system' ? 'unsupported' : 'no-key',
      status.reason,
    )
  }
  const first = await provider.chat(messages, model, options)
  // 没被截断、或调用方明确不续写 → 直接返回
  if (!first.truncated || options.continueOnTruncate === false) return first

  // 截断续写：把已写内容作为 assistant 历史垫回去，让模型从断点接着写。
  // 不续写的代价是报告末尾戛然而止，而用户看不出那是截断。
  const parts = [first.content]
  let latest = first
  for (let round = 0; round < MAX_CONTINUATIONS && latest.truncated; round += 1) {
    const resumed = await provider.chat(
      [
        ...messages,
        { role: 'assistant', content: parts.join('') },
        {
          role: 'user',
          content:
            '上面那份回答在中间被截断了。请**从断点处继续写**：不要重复已经写过的任何内容，' +
            '不要加"续"字或解释，直接接着最后一个字的后面往下写。' +
            (options.targetChars === undefined
              ? ''
              : `本次回答的目标篇幅约 ${options.targetChars} 字，目前已写约 ${parts.join('').length} 字——` +
                '按剩余篇幅把内容写完，不要为了赶进度删掉该有的发现，也不要注水凑字数。'),
        },
      ],
      model,
      options,
    )
    parts.push(resumed.content)
    latest = resumed
  }

  return {
    ...first,
    content: parts.join(''),
    truncated: latest.truncated,
    totalTokens: parts.reduce((sum, _, index) => sum + (index === 0 ? (first.totalTokens ?? 0) : (latest.totalTokens ?? 0)), 0),
  }
}

/** 测试连接：发一个最小请求验证 Key 与网络 */
export async function testConnection(): Promise<ChatResult> {
  return chatStep(
    [
      { role: 'system', content: '你是连接测试助手，只回复两个字：正常' },
      { role: 'user', content: '测试' },
    ],
    getModel(),
  )
}
