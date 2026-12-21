/* =============================================================================
 * stepx/test/mock-mcp-server.js —— 忠实复刻插件 MCP 桥的本地 mock（零依赖）
 *
 * 存在的意义：宿主新增了 `transport.type = "mcp"` 通道，而**真实插件跑在 Android
 * 设备上**（插件仓 T-009 真机验证被 BIOS VT-x 阻塞）。要在本机证明宿主能按插件
 * 的真实接口完成 search/exec，就必须有一个**协议形状完全一致**的对面端。
 *
 * 本文件逐条对照插件仓（只读参照）：
 *   str-agent/data/src/main/kotlin/com/stragent/data/McpBridge.kt
 *   - 只绑 127.0.0.1；单一路径 /mcp；仅 POST
 *   - Bearer 鉴权：Authorization 必须等于 "Bearer <token>"，否则 401 + {error}
 *   - JSON-RPC 2.0：initialize / notifications/initialized / tools/list / tools/call
 *   - tools/list → {tools:[{name, description, inputSchema}]}
 *   - tools/call → {content:[{type:"text", text:"<JSON 字符串>"}]}
 *   - 未知工具 / 执行异常 → HTTP 200 + {jsonrpc, error:{code:-32603, message}}
 *   - notifications/initialized（无 id）→ 204 无内容
 *
 * 工具目录的元数据（method/description/inputSchema/timeout）取自插件仓金标快照
 * fixtures/mcp-tools.str-agent.json；执行逻辑委托给宿主 DEV 替身（口径单一事实源）。
 * ========================================================================== */
'use strict'

const http = require('node:http')
const { buildTools, toolsListPayload, toolsCallPayload } = require('./mock-mcp-tools')

const TOOLS = buildTools()

/**
 * 启动 mock MCP 服务。
 * @param {{token?: string, port?: number, fault?: ('never'|'missing'|'badshape'), missingTool?: string, dropTool?: string}} options
 *   token 为空时不校验鉴权（本地免鉴权场景）；
 *   `fault` 用于 EX-10 的三类故障工具目录（正常形态之外的三种对面端行为）：
 *     'never'    —— 收到 tools/list 后**故意不回应**（对端接了连接但装死），用来证明
 *                   宿主的发现截止真的会到点、且到点后在途请求被取消（stats.aborted +1）；
 *     'missing'  —— 目录里少一条清单声明的工具（真身与清单不一致的常见形状）；
 *     'badshape' —— 回一个没有 tools 数组的 result（协议形状不符）。
 *   `dropTool` 配合 'missing' 指定要摘掉哪条（默认摘最后一条）。
 * @returns {Promise<{url: string, port: number, stats: {requests: number, aborted: number, byMethod: object}, close: () => Promise<void>}>}
 */
function startMockMcpServer(options = {}) {
  const token = options.token || null
  const port = options.port || 0
  const fault = options.fault || null
  const dropTool = options.dropTool || TOOLS[TOOLS.length - 1].name
  /** 服务端计数：证明"请求真的到了对面"与"超时后连接真的被取消"，不是只靠宿主自说自话。 */
  const stats = { requests: 0, aborted: 0, byMethod: {} }

  const server = http.createServer((req, res) => {
    const send = (code, obj) => {
      res.statusCode = code
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      if (obj === undefined) {
        res.end()
        return
      }
      res.end(JSON.stringify(obj))
    }

    if (req.url !== '/mcp') {
      return send(404, { error: '未知端点（仅 /mcp）' })
    }
    if (token) {
      const auth = req.headers.authorization
      if (auth !== `Bearer ${token}`) {
        return send(401, { error: 'Unauthorized（请在Str Agent设置页获取 MCP token）' })
      }
    }
    if (req.method !== 'POST') {
      return send(405, { error: '仅支持 POST（MCP Streamable HTTP）' })
    }

    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
    })
    req.on('end', () => {
      let rpc
      try {
        rpc = JSON.parse(raw)
      } catch (e) {
        return send(200, {
          jsonrpc: '2.0',
          error: { code: -32700, message: `请求体无法解析: ${e.message}` },
        })
      }
      const id = rpc.id
      const method = rpc.method || ''
      const params = rpc.params || {}
      stats.requests += 1
      stats.byMethod[method] = (stats.byMethod[method] || 0) + 1

      /* 故障①「永不响应」：只挂住 tools/list，其余方法照常。请求已到达（计数已加），
       * 但不写响应——宿主的发现截止必须到点，且到点要取消这条在途请求（aborted 计数
       * 由连接关闭事件给出，用来区分"客户端只是不再等"与"底层请求真的被取消"）。 */
      if (fault === 'never' && method === 'tools/list') {
        res.on('close', () => {
          if (!res.writableEnded) stats.aborted += 1
        })
        return
      }
      try {
        const result = handle(method, params, { fault, dropTool })
        if (result === undefined) {
          // notifications/initialized：204 无内容
          res.statusCode = 204
          return res.end()
        }
        const body = { jsonrpc: '2.0' }
        if (id !== undefined) body.id = id
        body.result = result
        return send(200, body)
      } catch (error) {
        return send(200, {
          jsonrpc: '2.0',
          ...(id !== undefined ? { id } : {}),
          error: { code: -32603, message: error.message || '内部错误' },
        })
      }
    })
  })

  return new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(port, '127.0.0.1', () => {
      const actual = server.address().port
      resolve({
        url: `http://127.0.0.1:${actual}`,
        port: actual,
        stats,
        close: () =>
          new Promise((done) => {
            server.close(() => done())
          }),
      })
    })
  })
}

function handle(method, params, opts = {}) {
  const fault = opts.fault || null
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
      /* 故障②「缺少声明工具」：目录少一条 ⇒ 宿主必须报错并收尾，不得静默少暴露；
       * 故障③「坏形状」：result 里没有 tools 数组 ⇒ 客户端按协议形状不符报错。 */
      if (fault === 'badshape') return { note: '这里本该有 tools 数组' }
      if (fault === 'missing') {
        return toolsListPayload(TOOLS.filter((t) => t.name !== opts.dropTool))
      }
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

module.exports = { startMockMcpServer }
