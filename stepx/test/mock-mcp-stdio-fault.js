/* =============================================================================
 * stepx/test/mock-mcp-stdio-fault.js —— **故障形态**的 stdio 插件进程（EX-10 第 1 步）
 *
 * 存在的原因：mock-mcp-stdio.js 是"健康对面端"，它证明接线通；但 EX-10 要证明的是
 * **不健康**的插件会不会把宿主拖死——注册是否还能在有限时间内结束、失败后有没有留下
 * 一个没人管的插件进程。健康的 mock 永远测不出这两件事，所以故障必须自己造。
 *
 * 三种故障（对齐 D12 EX-10 的三类故障工具目录）：
 *   silent   进程活着、也读了 stdin，但**就是不回 tools/list** → 证明发现截止会到点，
 *            且宿主关 stdin 后它能优雅退出（本轮拉起的进程不留世）。
 *   mute     连 stdin 都不读、且握着事件循环不放（EOF 也不退）→ 证明收尾只走
 *            "有界等待 → kill 这一个进程"的兜底，而不是"等它自己死"或"扫同名进程"。
 *   missing  正常回应，但目录里**少了清单声明的那条工具** → 这是原先的泄漏点：
 *            目录取回来之后才抛错，清理路径没覆盖到它，进程留在世上。
 *   badshape 正常回应，但 result 里没有 tools 数组（协议形状不符）→ 同上，抛错在
 *            客户端解析阶段，仍属"加载事务失败"，必须一并收尾。
 *
 * 用法：node mock-mcp-stdio-fault.js <silent|mute|missing|badshape>
 *   环境变量 MOCK_MCP_FAULT_PID_FILE 指向的文件里写入自己的 PID —— 门禁据此在**宿主之外**
 *   独立确认"这个进程曾经存在、现在确实没了"，而不是相信客户端的口头保证。
 * ========================================================================== */
'use strict'

const fs = require('node:fs')

const MODE = String(process.argv[2] || 'silent')
const TOOLS = require('./mock-mcp-tools').buildTools()
/** 要摘掉的那条工具名（缺省摘最后一条）——由环境变量给，因为 tools/list 的 params 由客户端定死。 */
const DROP = String(process.env.MOCK_MCP_FAULT_DROP || '') || TOOLS[TOOLS.length - 1].name

if (process.env.MOCK_MCP_FAULT_PID_FILE) {
  fs.writeFileSync(process.env.MOCK_MCP_FAULT_PID_FILE, String(process.pid))
}

function reply(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

function lineFor(line) {
  let rpc
  try {
    rpc = JSON.parse(line)
  } catch {
    return null
  }
  const { id, method } = { id: rpc.id, method: rpc.method || '' }
  if (id === undefined) return null // 通知不回响应（与插件一致）
  if (method === 'tools/list') {
    if (MODE === 'missing') {
      return { jsonrpc: '2.0', id, result: { tools: TOOLS.filter((t) => t.name !== DROP) } }
    }
    if (MODE === 'badshape') {
      return { jsonrpc: '2.0', id, result: { note: '这里本该有 tools 数组' } }
    }
    return null // silent：收到但不回，截止必须由宿主到点
  }
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'Str Agent', version: '1.0.0' } } }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `未知方法: ${method}` } }
}

process.stdin.setEncoding('utf8')
if (MODE === 'mute') {
  /* 握着事件循环不放手，且不读 stdin：EOF 也照样活着 —— 只有 kill 能让它退出。 */
  setInterval(() => {}, 1000)
} else {
  let buffer = ''
  process.stdin.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (!line) continue
      const response = lineFor(line)
      if (response !== null) reply(response)
    }
  })
  process.stdin.on('end', () => process.exit(0))
}

/* 卫生兜底：万一某个用例（例如"摘掉截止"的变异件）根本没有收尾责任方可寻，进程也不该
 * 永久留在世上。这个自毁时长必须**显著长于门禁里任何观察窗口**（最长 6s），否则
 * "宿主没关掉进程"会被进程自杀掩盖成绿灯——那时判据测的是时钟，不是宿主的收尾。 */
setTimeout(() => process.exit(0), 20_000)

process.stderr.write(`mock MCP · stdio 故障进程已启动（mode=${MODE}）\n`)
