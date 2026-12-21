/* =============================================================================
 * stepx/lib/mcp-client.js —— MCP Streamable HTTP（JSON-RPC 2.0）零依赖客户端
 *
 * 为什么需要它：宿主此前只有两种接入方式——进程内 ref（DEV 替身）与 STEPX
 * 风格的 /search + /exec HTTP。真实插件（str-agent）提供的**既不是 ref 也不是
 * STEPX 两段式**，而是 MCP Streamable HTTP：POST {baseUrl}{mcpPath}，请求体
 * {jsonrpc:"2.0", id, method, params}，Bearer 鉴权，tools/list 返回工具目录，
 * tools/call 返回 {content:[{type:"text", text}]}。
 *
 * 协议形状逐条对照插件仓（只读参照，本仓未修改该仓）：
 *   str-agent/data/src/main/kotlin/com/stragent/data/McpBridge.kt
 *   - 只绑 127.0.0.1:7787，路径 /mcp，Bearer token 由插件设置页生成
 *   - 方法：initialize / notifications/initialized / tools/list / tools/call
 *   - tools/list → {tools:[{name, description, inputSchema}]}
 *   - tools/call → {content:[{type:"text", text:"<JSON 字符串>"}]}
 *   - 失败回 JSON-RPC {error:{code,message}}，HTTP 仍为 200
 *
 * 约束（M3-C-006 零第三方依赖）：只用 Node 22 内置 fetch。
 * 密钥纪律：Bearer token **只从环境变量读**（transport.tokenEnv），不入库、不落盘。
 * ========================================================================== */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { transportDetail, transportTarget } = require('./error-code')

let rpcSeq = 0

/* ---------------------------------------------------------------------------
 * 发现阶段的有限截止时间（T-OBS-1 · EX-10 第 2~3 步）
 *
 * 为什么要有：注册一个 MCP 插件时，宿主必须等 `tools/list` 回来才能继续。原先这条
 * 等待**没有任何上界**——HTTP 侧 `await fetch` 不带 signal，stdio 侧把 promise 挂进
 * `pending` 后就没有然后了。对端一旦"接了连接但不回"或"进程起来了但装死"，注册就
 * 永久挂住，而且 stdio 那条还会把插件进程留在世上（宿主退出前没人管它）。
 *
 * 口径（第 2 步的原话：唯一的有限截止，**不是只 Promise.race 后把底层请求留着**）：
 *   - 一个截止时间同时贯穿 HTTP 的「建连 + 读 body」与 stdio 的「pending 等待」；
 *     HTTP 用同一个 AbortController 的 signal 交给 fetch，读 body 也在 signal 的
 *     覆盖范围内，所以超时后在途请求真的被取消（mock 服务端能观察到 aborted）；
 *   - 超时后只做本轮该做的收尾：撤销本轮请求、摘掉本轮 pending、只关**本轮自己拉起**
 *     的插件进程（有界等待退出，超时才 kill），并保留原始原因；
 *   - 绝不去"清理所有 java/node 进程"——那会伤及无辜（第 3 步的否定面）。
 *
 * 为什么 exec（tools/call）不套这个截止：能力级 `timeout` 早已由 registry 的执行守卫
 * 负责（host/registry.js 的 `ability.timeout || 15`），本卡的范围限制明确写着
 * "不改变任意有副作用 exec 的重试语义"，所以只补发现阶段，不动执行阶段。
 * ------------------------------------------------------------------------- */

/** 默认截止：8 秒。够本地回环与设备端桥建连，又远小于"永久挂住"。 */
const DEFAULT_DISCOVERY_TIMEOUT_MS = 8_000
/** 上界 60 秒：即便清单写了个荒谬的值，也保证"有限"这两个字成立。 */
const MAX_DISCOVERY_TIMEOUT_MS = 60_000
/** 收尾的两段有界等待：先给优雅退出（关 stdin → 插件读 EOF），再给 kill 后的确认。 */
const GRACEFUL_EXIT_MS = 2_000
const KILL_CONFIRM_MS = 1_000

/**
 * 解析发现截止（ms）。清单可用 `transport.discoveryTimeoutMs` 收紧或放宽，
 * 但**任何取值都会被夹成有限正数**——非数、0、负数、Infinity 一律落回默认值，
 * 于是"无限等待"这个形状在代码里无法被表达出来。
 */
function discoveryDeadlineMs(transport) {
  const raw = transport && transport.discoveryTimeoutMs
  if (raw === undefined || raw === null || raw === '') return DEFAULT_DISCOVERY_TIMEOUT_MS
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_DISCOVERY_TIMEOUT_MS
  return Math.min(Math.max(Math.floor(n), 50), MAX_DISCOVERY_TIMEOUT_MS)
}

/** 读取 Bearer token：只在 manifest 声明了 tokenEnv 时要求；缺失即抛可读错误。 */
function requireToken(transport) {
  const name = transport.tokenEnv
  if (!name) return null
  const raw = process.env[name]
  if (!raw || !raw.trim()) {
    throw new Error(
      `未设置环境变量 ${name}：MCP Bearer token 不得入库，请在插件设置页取 token 后注入该环境变量再启动宿主`,
    )
  }
  return raw.trim()
}

/**
 * 发起一次 JSON-RPC 调用，返回 result；任何失败都转成可读中文错误。
 *
 * @param {{deadlineMs?: number, phase?: string}} [options] 带 `deadlineMs` 时启用**发现阶段**
 *   的有限截止：同一个 AbortController 的 signal 同时管住建连与读 body，超时即取消在途请求。
 *   不传则维持原有语义（exec 阶段的超时由 registry 的能力级守卫负责，不在本卡范围）。
 */
async function rpc(transport, method, params, options = {}) {
  const base = String(transport.baseUrl || '').replace(/\/+$/, '')
  if (!base) throw new Error('MCP transport 缺少 baseUrl（插件 MCP 端点基地址）')
  const subPath = transport.mcpPath || '/mcp'
  const url = base + (subPath.startsWith('/') ? subPath : '/' + subPath)

  const headers = { 'content-type': 'application/json' }
  const token = requireToken(transport)
  if (token) headers.authorization = `Bearer ${token}`

  rpcSeq += 1
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: rpcSeq,
    method,
    params: params || {},
  })

  /* 截止时间只创建一次、只在这一把 timer 上生效：fetch 拿到 signal，读 body 期间
   * timer 仍在跑，所以"连上了但迟迟不发 body"同样会被取消（而不是只覆盖建连）。 */
  const deadlineMs = Number.isFinite(options.deadlineMs) && options.deadlineMs > 0 ? options.deadlineMs : 0
  let controller = null
  let timer = null
  if (deadlineMs) {
    controller = new AbortController()
    timer = setTimeout(() => controller.abort(), deadlineMs)
  }
  const phaseText = options.phase || 'tools/list'

  let res
  let text
  try {
    try {
      res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        ...(controller ? { signal: controller.signal } : {}),
      })
    } catch (e) {
      if (deadlineMs && controller && controller.signal.aborted) {
        throw discoveryTimeoutError(phaseText, deadlineMs, url, e)
      }
      /* 建连失败只交**洗过的 host:port**，不交原始 url：清单里若把 token 写在 query 或
       * userinfo 上（MCP 允许），把 url 抄进错误串就是凭据外泄——这条错误会流到界面与审计。 */
      throw new Error(
        `连接 MCP 端点失败（${targetOnly(url)}）：${e.message}${suffix(e, url)}（插件是否已启动 MCP 桥并放行该端口？）`,
      )
    }

    try {
      text = await res.text()
    } catch (e) {
      /* 读 body 阶段被截止打断也算同一种故障：请求已发出、对端不回 ⇒ 一样不能无限等 */
      if (deadlineMs && controller && controller.signal.aborted) {
        throw discoveryTimeoutError(phaseText, deadlineMs, url, e)
      }
      throw new Error(`读取 MCP 响应失败（${targetOnly(url)}）：${e.message}${suffix(e, url)}`)
    }
  } finally {
    if (timer) clearTimeout(timer)
  }

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `MCP 鉴权失败（HTTP ${res.status}）：${text}（请核对环境变量 ${
          transport.tokenEnv || '（未配置 tokenEnv）'
        } 中的 Bearer token）`,
      )
    }
    throw new Error(`MCP 端点返回 HTTP ${res.status}：${text}`)
  }

  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`MCP 响应不是合法 JSON：${text.slice(0, 200)}`)
  }
  if (parsed && parsed.error) {
    throw new Error(`MCP 调用失败（${parsed.error.code}）：${parsed.error.message}`)
  }
  if (!parsed || parsed.result === undefined) {
    throw new Error('MCP 响应缺少 result 字段（协议形状不符：应为 {jsonrpc,id,result}）')
  }
  return parsed.result
}

/** 白名单机器码 + host:port 的归因后缀（口径来自 lib/error-code，模型通道同一份）。 */
function suffix(err, url) {
  const detail = transportDetail(err, url)
  return detail ? `；${detail}` : ''
}

/** 文案里只留 host:port：路径/query/userinfo 一概不出现（洗不出形状就宁可不说地址）。 */
function targetOnly(url) {
  const target = transportTarget(url)
  return target || '（地址无法安全呈现）'
}

/** 发现超时的可读错误：说清"多久没等到什么"，并带上洗过的归因。 */
function discoveryTimeoutError(phaseText, deadlineMs, url, cause) {
  return new Error(
    `MCP 发现超时（${deadlineMs}ms 内没有等到 ${phaseText} 的响应）：对端已接受请求但未回应，` +
      `本轮请求已取消${suffix(cause, url)}（插件进程/服务是否卡住？宿主不会无限等待）`,
  )
}

/** MCP tools/list：返回插件暴露的工具目录 [{name, description, inputSchema}]。 */
async function mcpToolsList(transport) {
  const result = await rpc(transport, 'tools/list', {}, {
    deadlineMs: discoveryDeadlineMs(transport),
    phase: 'tools/list',
  })
  const tools = result && Array.isArray(result.tools) ? result.tools : null
  if (!tools) throw new Error('MCP tools/list 未返回 tools 数组（协议形状不符）')
  return tools
}

/** MCP tools/call：调用一个工具，并把 content 里的 JSON 文本解析成对象返回。 */
async function mcpToolsCall(transport, name, args) {
  const result = await rpc(transport, 'tools/call', { name, arguments: args || {} })
  const content = result && Array.isArray(result.content) ? result.content : []
  const textItem = content.find((c) => c && c.type === 'text' && typeof c.text === 'string')
  if (!textItem) throw new Error(`MCP tools/call(${name}) 未返回文本内容（协议形状不符）`)
  try {
    return JSON.parse(textItem.text)
  } catch {
    throw new Error(`MCP tools/call(${name}) 返回的内容不是合法 JSON：${textItem.text.slice(0, 200)}`)
  }
}

/* ---------------------------------------------------------------------------
 * stdio 传输：宿主拉起插件进程，stdin/stdout 上跑换行分隔的 JSON-RPC 2.0
 *
 * 为什么要有它：插件的真实形态是 **JVM 无头 MCP 桥进程**——宿主一条命令拉起、
 * 进程随宿主生死（插件仓 host/.../HostMain.kt 的 `--transport stdio`）。
 * 这条接线不需要端口、不需要 token（进程边界即信任边界），比 HTTP 更贴合宿主场景。
 *
 * 协议形状逐条对照插件仓 McpStdio.kt（只读参照）：
 *   - 每条消息一行（行内无裸换行）、UTF-8；
 *   - 通知（无 id）不回响应；
 *   - 读到 EOF 结束 → 宿主关闭 stdin 即让插件优雅退出。
 * ------------------------------------------------------------------------- */

/**
 * 解析 stdio 启动规格。两种来源：
 *   1) `transport.command` + `args`（宿主直接写启动命令）；
 *   2) `transport.pluginManifest`（**读插件自带的插件清单**，如 str-agent 仓的
 *      `.zcode-plugin/plugin.json`）→ 取 `mcpServers` 段的启动规格，并解析
 *      `${*_ROOT}` 占位符为插件根目录。
 *
 * 为什么要有第 2 种：插件自己已经声明了「宿主该怎么拉起我」（ZCode / DSH / Claude Code
 * 通用格式）。宿主照单执行，就不必在两个仓里各抄一份启动命令——插件改了启动方式，
 * 宿主自动跟随，不会悄悄漂移。
 *
 * @param {object} transport
 * @returns {{command: string, args: string[], env: object, cwd: string, source: string}}
 */
function resolveStdioLaunch(transport) {
  if (transport.pluginManifest) return launchFromPluginManifest(transport)
  if (!transport.command) {
    throw new Error(
      'MCP stdio 传输缺少启动方式：给 transport.command（宿主写命令）或 transport.pluginManifest（读插件自带清单）',
    )
  }
  return {
    command: transport.command,
    args: Array.isArray(transport.args) ? transport.args.map(String) : [],
    env: { ...(transport.env || {}) },
    cwd: transport.cwd || process.cwd(),
    source: 'transport.command',
  }
}

/** 从插件自带的插件清单里取 stdio 启动规格（ZCode / DSH / Claude Code 通用形状）。 */
function launchFromPluginManifest(transport) {
  /* 清单路径本身也允许占位符（${STR_AGENT_PLUGIN_MANIFEST}）→ 仓库里不写死设备路径 */
  const rawPath = String(transport.pluginManifest).replace(/\$\{([A-Z0-9_]+)\}/g, (_m, name) => {
    const value = process.env[name]
    if (!value) {
      throw new Error(
        `transport.pluginManifest 里的占位符 \${${name}} 没有对应环境变量（宿主未设置）：` +
          `请设置该环境变量（指向插件自带清单的路径）后重试`,
      )
    }
    return value
  })
  const manifestPath = path.resolve(rawPath)
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`插件清单不存在: ${manifestPath}（transport.pluginManifest 指向的路径）`)
  }
  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch (e) {
    throw new Error(`插件清单无法解析: ${manifestPath}（${e.message}）`)
  }
  const servers = manifest.mcpServers || {}
  const name = transport.mcpServer || Object.keys(servers)[0]
  if (!name) {
    throw new Error(`插件清单 ${manifestPath} 里没有 mcpServers 段（宿主需要一条启动规格）`)
  }
  const server = servers[name]
  if (!server || !server.command) {
    throw new Error(`插件清单 ${manifestPath} 的 mcpServers.${name} 缺少 command`)
  }
  /* 插件根目录：清单通常在 <root>/.zcode-plugin/plugin.json → 根 = 清单目录的父目录 */
  const manifestDir = path.dirname(manifestPath)
  const root = path.basename(manifestDir).startsWith('.') ? path.dirname(manifestDir) : manifestDir
  /* 占位符两类：
   *   ${*_ROOT} → 插件根目录（路径推导，如插件清单里的 ${CLAUDE_PLUGIN_ROOT}）
   *   ${其他大写名} → 环境变量值（如 ${STR_AGENT_PLUGIN_MANIFEST} → 清单路径） */
  const resolve = (v) => {
    if (typeof v !== 'string') return v
    return v.replace(/\$\{([A-Z0-9_]+)\}/g, (_m, name) => {
      if (name.endsWith('ROOT')) return root
      const value = process.env[name]
      if (!value) {
        throw new Error(
          `插件清单 ${manifestPath} 里的占位符 \${${name}} 没有对应环境变量（宿主未设置）：` +
            `请设置该环境变量后重试（仓库里不写死设备路径）`,
        )
      }
      return value
    })
  }
  return {
    command: resolve(server.command),
    args: (server.args || []).map(resolve),
    env: Object.fromEntries(Object.entries(server.env || {}).map(([k, v]) => [k, resolve(v)])),
    cwd: transport.cwd || root,
    source: `${manifestPath}#mcpServers.${name}`,
  }
}

/**
 * 创建 stdio 传输的 MCP 客户端（不立即启动进程：首次调用时懒启动）。
 * @param {object} transport  支持 command/args 或 pluginManifest 两种启动来源
 * @returns {{toolsList: () => Promise<object[]>, toolsCall: (name: string, args: object) => Promise<object>, close: () => Promise<void>}}
 */
function createStdioMcpClient(transport) {
  const launch = resolveStdioLaunch(transport)
  const command = launch.command
  const args = launch.args
  const cwd = launch.cwd
  const env = { ...process.env, ...launch.env }

  let child = null
  let stdoutBuf = ''
  let stderrBuf = ''
  /** @type {Map<number, {resolve: Function, reject: Function}>} */
  const pending = new Map()
  let closed = false

  function failAll(reason) {
    for (const [, entry] of pending) entry.reject(new Error(reason))
    pending.clear()
  }

  /**
   * 取 stderr 末尾做诊断，但**带凭据特征就整段不要**（宁缺毋滥，不做原地打码）：
   * 插件日志里出现 Authorization/Bearer/cookie/token 时，把片断抄进错误串就等于
   * 把凭据带进界面与审计——这是本仓的错误文案卫生，不是诊断能力的损失。
   */
  function diagnosticTail() {
    const tail = stderrBuf.trim().slice(-400)
    if (!tail) return ''
    if (/(authorization|bearer|cookie|token|password|sessionid)/i.test(tail)) {
      return '（插件 stderr 含凭据特征，已隐去内容）'
    }
    return tail
  }

  function ensureStarted() {
    if (child) return child
    // Windows 上 .bat/.cmd 不能直接 exec —— 交给 cmd.exe 跑
    const isWin = process.platform === 'win32'
    const isBatch = /\.(bat|cmd)$/i.test(command)
    const file = isWin && isBatch ? process.env.ComSpec || 'cmd.exe' : command
    const argv = isWin && isBatch ? ['/d', '/s', '/c', command, ...args] : args

    child = spawn(file, argv, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk
      let index
      while ((index = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, index).trim()
        stdoutBuf = stdoutBuf.slice(index + 1)
        if (!line) continue
        let message
        try {
          message = JSON.parse(line)
        } catch {
          continue // 非 JSON 行：忽略（插件 stdout 只应出现 JSON-RPC 帧）
        }
        const entry = pending.get(message.id)
        if (!entry) continue
        pending.delete(message.id)
        if (message.error) entry.reject(new Error(`MCP 调用失败（${message.error.code}）：${message.error.message}`))
        else entry.resolve(message.result)
      }
    })
    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk
      // stderr 是插件日志通道（MCP stdio 规定 stdout 只走协议帧），保留最近片段便于诊断
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-2000)
    })
    /* 文案里只交命令的**文件名**，不交路径：启动失败的归因需要知道"哪个可执行文件跑不起来"，
     * 但绝对路径进错误串就违反了本仓的凭据/路径卫生（同一条错误会流到界面与审计）。 */
    child.on('error', (e) =>
      failAll(`插件进程启动失败（${path.basename(command)}）：${e.message}`))
    child.on('exit', (code, signal) => {
      const tail = diagnosticTail()
      failAll(
        `插件进程已退出（code=${code} signal=${signal || '无'}），未完成的调用失败` +
          (tail ? `。插件 stderr 末尾：${tail}` : ''),
      )
      child = null
      closed = true
    })
    return child
  }

  async function send(method, params, options = {}) {
    if (closed) throw new Error('插件进程已退出，无法再调用（需重新注册）')
    const proc = ensureStarted()
    rpcSeq += 1
    const id = rpcSeq
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} })
    const deadlineMs = Number.isFinite(options.deadlineMs) && options.deadlineMs > 0 ? options.deadlineMs : 0
    return new Promise((resolve, reject) => {
      let timer = null
      /* 落地一次即撤表：resolve/reject 都经过这层包装，所以任何一条响应回来（正常回帧、
       * 进程退出 failAll、写失败）都不会再被超时定时器二次触发。 */
      const settle = (fn) => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        fn()
      }
      pending.set(id, {
        resolve: (value) => settle(() => resolve(value)),
        reject: (error) => settle(() => reject(error)),
      })
      if (deadlineMs) {
        timer = setTimeout(() => {
          /* 只有还在等的请求才收尾：应答已到（哪怕晚了几毫秒）就不算超时 */
          if (!pending.has(id)) return
          pending.delete(id)
          reject(
            new Error(
              `MCP 发现超时（${deadlineMs}ms 内没有等到 ${method} 的响应）：插件进程已拉起但不回应，` +
                '本轮请求已取消（宿主不会无限等待）',
            ),
          )
          /* 收尾放在 reject 之后发起：超时原因先成立，收尾失败只作为补充说明追加，
           * 不会把"没等到响应"替换成"关不掉进程"这类误导的归因。 */
          void closeOwnedChildOnTimeout(method)
        }, deadlineMs)
      }
      proc.stdin.write(payload + '\n', (err) => {
        if (err) {
          pending.delete(id)
          settle(() => reject(new Error(`写入插件进程失败：${err.message}`)))
        }
      })
    })
  }

  /** 超时后只关"本轮自己拉起的这个子进程"；不去遍历/杀掉同名进程（第 3 步的否定面）。 */
  async function closeOwnedChildOnTimeout(method) {
    try {
      const outcome = await close()
      if (outcome && outcome.status !== 'exited' && outcome.status !== 'killed') {
        console.error(
          `MCP 发现超时后收尾未确认（${method}）：status=${outcome && outcome.status} pid=${
            outcome && outcome.pid
          }`,
        )
      }
    } catch (e) {
      /* 收尾异常不改写已上抛的超时归因，只留一行本地诊断（不含路径与凭据） */
      console.error(`MCP 发现超时后收尾失败（${method}）：${e.message}`)
    }
  }

  /**
   * 收尾：先关 stdin 让插件按 MCP stdio 语义优雅退出（读到 EOF 即结束），
   * 有界等待退出；到点仍未退出才 kill 这一个进程，并再给一小段确认窗口。
   * @returns {Promise<{status: 'exited'|'killed'|'unconfirmed'|'absent', pid: number|null}>}
   */
  async function close() {
    if (!child) {
      closed = true
      return { status: 'absent', pid: null }
    }
    const proc = child
    const pid = proc.pid ?? null
    closed = true
    // 关闭 stdin → 插件读到 EOF 后优雅退出（与插件 McpStdioServer.serve 的语义一致）
    try {
      proc.stdin.end()
    } catch {
      /* 进程可能已退出 */
    }
    const graceful = await waitForExit(proc, GRACEFUL_EXIT_MS)
    if (graceful) {
      child = null
      return { status: 'exited', pid }
    }
    let killed = false
    try {
      proc.kill()
      killed = true
    } catch {
      /* 已经没了 */
    }
    const confirmed = killed ? await waitForExit(proc, KILL_CONFIRM_MS) : true
    child = null
    return { status: confirmed ? 'killed' : 'unconfirmed', pid }
  }

  /** 有界等待子进程退出（返回是否确认退出）；不无限挂起，也不碰别的进程。 */
  function waitForExit(proc, ms) {
    return new Promise((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        resolve(true)
        return
      }
      const timer = setTimeout(() => {
        proc.off('exit', done)
        resolve(false)
      }, ms)
      function done() {
        clearTimeout(timer)
        resolve(true)
      }
      proc.once('exit', done)
    })
  }

  return {
    async toolsList() {
      const result = await send('tools/list', {}, {
        deadlineMs: discoveryDeadlineMs(transport),
      })
      const tools = result && Array.isArray(result.tools) ? result.tools : null
      if (!tools) throw new Error('MCP tools/list 未返回 tools 数组（协议形状不符）')
      return tools
    },
    async toolsCall(name, args) {
      const result = await send('tools/call', { name, arguments: args || {} })
      const content = result && Array.isArray(result.content) ? result.content : []
      const textItem = content.find((c) => c && c.type === 'text' && typeof c.text === 'string')
      if (!textItem) throw new Error(`MCP tools/call(${name}) 未返回文本内容（协议形状不符）`)
      try {
        return JSON.parse(textItem.text)
      } catch {
        throw new Error(`MCP tools/call(${name}) 返回的内容不是合法 JSON：${textItem.text.slice(0, 200)}`)
      }
    },
    close,
  }
}

module.exports = {
  mcpToolsList,
  mcpToolsCall,
  createStdioMcpClient,
  resolveStdioLaunch,
  discoveryDeadlineMs,
  DEFAULT_DISCOVERY_TIMEOUT_MS,
  MAX_DISCOVERY_TIMEOUT_MS,
}