/* =============================================================================
 * stepx/test/mock-mcp-stdio.js —— MCP **stdio** 传输的本地 mock（零依赖）
 *
 * 存在的原因：插件的真实形态是 **JVM 无头 MCP 桥进程**（str-agent 仓
 * `host/.../HostMain.kt`：`--transport stdio` 由宿主一条命令拉起，进程随宿主生死）。
 * 宿主要对接它，就得先在无插件进程的情况下把 stdio 接线验通。
 *
 * 本脚本逐条对照插件仓（只读参照）：
 *   str-agent/data/src/main/kotlin/com/stragent/data/McpStdio.kt
 *   - stdin/stdout 上**换行分隔的 JSON-RPC 2.0**（每条消息一行、行内无裸换行、UTF-8）
 *   - 与 HTTP 传输共用 dispatch，**能力面与语义逐字一致**
 *   - **不做 Bearer 校验**（进程边界即信任边界）
 *   - 通知（无 id）执行副作用但**不回响应**
 *   - 坏帧回 {code:-32700} 且**继续服务**
 *   - 读到 EOF 结束（宿主关闭 stdin 即退出）
 *
 * stdout 只写 JSON-RPC 帧，日志一律走 stderr（与插件一致）。
 * 用法：node mock-mcp-stdio.js   （由宿主作为子进程拉起）
 * ========================================================================== */
'use strict'

const { buildTools, toolsListPayload, toolsCallPayload } = require('./mock-mcp-tools')

const TOOLS = buildTools()

function handleLine(line) {
  let rpc
  try {
    rpc = JSON.parse(line)
  } catch (e) {
    return JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32700, message: `解析错误：${e.message || '非法 JSON'}` },
    })
  }
  const id = rpc.id
  const method = rpc.method || ''
  const params = rpc.params || {}
  if (id === undefined) {
    // 通知：执行副作用但不回响应
    try {
      dispatch(method, params)
    } catch {
      /* 通知失败不回响应（与插件一致） */
    }
    return null
  }
  try {
    const result = dispatch(method, params)
    return JSON.stringify({ jsonrpc: '2.0', id, result })
  } catch (e) {
    return JSON.stringify({
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: e.message || '内部错误' },
    })
  }
}

function dispatch(method, params) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'Str Agent', version: '1.0.0' },
      }
    case 'notifications/initialized':
      return undefined
    case 'tools/list':
      return toolsListPayload(TOOLS)
    case 'tools/call': {
      const name = params.name || ''
      const args = params.arguments || {}
      const tool = TOOLS.find((t) => t.name === name)
      if (!tool) throw new Error(`未知工具: ${name}（用 tools/list 查看目录）`)
      return toolsCallPayload(tool, args)
    }
    default:
      throw new Error(`未知 MCP 方法: ${method}`)
  }
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (!line) continue
    const response = handleLine(line)
    if (response !== null) process.stdout.write(response + '\n')
  }
})
process.stdin.on('end', () => process.exit(0))
process.stderr.write('mock MCP · stdio 服务器已启动\n')
