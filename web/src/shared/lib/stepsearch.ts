/* =============================================================================
 * StepSearch：阶跃星辰官方远程 MCP 搜索服务（与 Step API 同一个 Key）
 *
 * 契约（platform.stepfun.com/docs/zh/step-plan/integrations/search-mcp）：
 *  - URL：https://api.stepfun.com/step_plan/v1/mcp/web_search/mcp（HTTP MCP / Streamable HTTP）
 *  - Auth：Authorization: Bearer <Step API Key>（与 chat 同一个 Key）
 *  - 工具：web_search（全网检索，每次 0.04 元，走开放平台 Credit）、web_fetch（抓网页，不单独计费）
 *  - 协议：JSON-RPC 2.0（initialize → notifications/initialized → tools/call）；
 *    响应可能是 application/json 或 text/event-stream（SSE），两种都解析。
 *
 * 真机走壳 request（容器代发、无 WebView CORS 限制）；浏览器 / 在线预览直连会因
 * CORS 失败——如实报错引导真机，不做假数据兜底。
 * ========================================================================== */

import { getBridgeMode, invokeNative } from '@/shared/bridge'
import { getApiKey } from './stepfun'

const MCP_URL = 'https://api.stepfun.com/step_plan/v1/mcp/web_search/mcp'
const PROTOCOL_VERSION = '2025-03-26'

/** initialize 后服务端下发的会话（部分实现要求带 mcp-session-id） */
let sessionId: string | undefined
let rpcId = 0

export interface SearchResultItem {
  title: string
  url: string
  snippet: string
}

export interface SearchOutcome {
  /** 从工具输出里解析出的结构化结果 */
  items: SearchResultItem[]
  /** 工具原始文本（截断后进 prompt） */
  rawText: string
}

export class SearchError extends Error {
  readonly kind: 'auth' | 'quota' | 'network' | 'empty' | 'no-key'
  constructor(kind: SearchError['kind'], message: string) {
    super(message)
    this.name = 'SearchError'
    this.kind = kind
  }
}

interface JsonRpcResponse {
  result?: unknown
  error?: { code?: number; message?: string }
}

/** SSE（text/event-stream）或 JSON 都解析成 JSON-RPC 对象 */
/** 导出为测试：SSE 与 JSON 两种响应体的解析是纯函数，值得单独验 */
export function parseRpcBody(raw: unknown): JsonRpcResponse {
  if (raw && typeof raw === 'object') return raw as JsonRpcResponse
  const text = String(raw ?? '').trim()
  if (text === '') throw new SearchError('network', '搜索服务没有返回内容')
  if (text.startsWith('{')) {
    try {
      return JSON.parse(text) as JsonRpcResponse
    } catch {
      throw new SearchError('network', '搜索服务返回格式无法解析')
    }
  }
  // SSE：取最后一条完整事件的 data 行
  const dataLines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .filter((line) => line !== '' && line !== '[DONE]')
  const last = dataLines[dataLines.length - 1]
  if (!last) throw new SearchError('network', '搜索服务返回格式无法解析')
  try {
    return JSON.parse(last) as JsonRpcResponse
  } catch {
    throw new SearchError('network', '搜索服务返回格式无法解析')
  }
}

async function rpc(method: string, params: unknown, apiKey: string): Promise<JsonRpcResponse> {
  const header: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    Authorization: `Bearer ${apiKey}`,
  }
  if (sessionId) header['mcp-session-id'] = sessionId

  let body: unknown
  if (getBridgeMode() === 'native') {
    const res = await invokeNative('request', {
      url: MCP_URL,
      method: 'POST',
      data: { jsonrpc: '2.0', id: (rpcId += 1), method, params },
      dataType: 'text',
      timeout: 30000,
      header,
    })
    // 会话 ID 在响应头里（大小写不敏感地找）
    const responseHeader = (res.header ?? {}) as Record<string, string>
    const lowered = Object.fromEntries(
      Object.entries(responseHeader).map(([key, value]) => [key.toLowerCase(), value]),
    )
    if (typeof lowered['mcp-session-id'] === 'string') sessionId = lowered['mcp-session-id']
    if (res.statusCode >= 400) {
      throw res.statusCode === 401 || res.statusCode === 403
        ? new SearchError('auth', 'API Key 无效或已失效，请在设置里检查后重填')
        : new SearchError('network', `搜索服务返回 ${res.statusCode}，请稍后重试`)
    }
    body = res.data
  } else {
    // 浏览器 / 在线预览：官方 MCP 端点不带浏览器 CORS 头，直连会失败
    let response: Response
    try {
      response = await fetch(MCP_URL, {
        method: 'POST',
        headers: header,
        body: JSON.stringify({ jsonrpc: '2.0', id: (rpcId += 1), method, params }),
      })
    } catch {
      throw new SearchError('network', '预览环境无法直连搜索服务，请在真机（App 壳）中使用')
    }
    if (!response.ok) {
      throw response.status === 401 || response.status === 403
        ? new SearchError('auth', 'API Key 无效或已失效，请在设置里检查后重填')
        : new SearchError('network', `搜索服务返回 ${response.status}，请稍后重试`)
    }
    body = await response.text()
  }

  const parsed = parseRpcBody(body)
  if (parsed.error) {
    const message = parsed.error.message ?? '搜索失败'
    if (/auth|token|key/i.test(message)) throw new SearchError('auth', 'API Key 无效或已失效')
    throw new SearchError('network', message)
  }
  return parsed
}

/** 握手（幂等；已握过则跳过） */
async function ensureSession(apiKey: string): Promise<void> {
  if (sessionId) return
  await rpc(
    'initialize',
    {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'shudu-analysis', version: '1.0.0' },
    },
    apiKey,
  )
  // initialized 是通知（无 id）；失败不影响后续调用
  try {
    await rpc('notifications/initialized', {}, apiKey)
  } catch {
    // 忽略：无状态实现不要求
  }
}

/** 从 MCP 工具输出里提取 URL 与上下文，整理成结构化结果 */
/** 导出为测试：从工具输出提取 URL 与标题是纯函数 */
export function extractItems(rawText: string): SearchResultItem[] {
  const items: SearchResultItem[] = []
  const urlPattern = /https?:\/\/[^\s)）\]"']+/g
  const seen = new Set<string>()
  let match = urlPattern.exec(rawText)
  while (match && items.length < 5) {
    const url = match[0].replace(/[.,;:!?。，；：]+$/, '')
    if (!seen.has(url)) {
      seen.add(url)
      // 取 URL 所在行作为标题/摘要上下文
      const line = rawText.split('\n').find((text) => text.includes(url)) ?? url
      const title = line.replace(urlPattern, '').replace(/^[\s\-*#>|：:]+/, '').trim()
      items.push({
        title: title === '' ? url : title.slice(0, 60),
        url,
        snippet: line.trim().slice(0, 120),
      })
    }
    match = urlPattern.exec(rawText)
  }
  return items
}

/** 导出为测试：工具输出的三种异常（isError / 空 / 缺 content）要分别报对 */
export function readToolText(payload: JsonRpcResponse): string {
  const result = payload.result as { content?: { type?: string; text?: string }[]; isError?: boolean } | undefined
  if (result?.isError) {
    throw new SearchError('network', '搜索服务返回了错误，请稍后重试')
  }
  const text = (result?.content ?? [])
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('\n')
  if (text.trim() === '') throw new SearchError('empty', '没有搜索到相关内容，换个检索词试试')
  return text
}

/** 执行一次全网搜索 */
export async function webSearch(query: string): Promise<SearchOutcome> {
  const apiKey = getApiKey()
  if (apiKey === '') throw new SearchError('no-key', '还没有配置 Step API Key')
  await ensureSession(apiKey)
  const payload = await rpc('tools/call', { name: 'web_search', arguments: { query } }, apiKey)
  const rawText = readToolText(payload)
  return { items: extractItems(rawText), rawText: rawText.slice(0, 4000) }
}

/** 切换 Key 后重置会话（新 Key 需要重新握手） */
export function resetSearchSession(): void {
  sessionId = undefined
}
