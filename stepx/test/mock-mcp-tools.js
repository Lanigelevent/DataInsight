/* =============================================================================
 * stepx/test/mock-mcp-tools.js —— mock MCP 桥的共用工具目录
 *
 * HTTP mock（mock-mcp-server.js）与 stdio mock（mock-mcp-stdio.js）共用这一份
 * 工具目录，保证「两种传输看到的能力面完全一致」——这正是插件侧的设计
 * （McpBridge.dispatch 同时服务 HTTP 与 stdio 两种传输）。
 *
 * 元数据（name/description/inputSchema/timeout）来自插件真实工具面快照
 * fixtures/mcp-tools.str-agent.json（插件仓金标的逐字快照，见 fixtures/README.md）；
 * 执行逻辑委托宿主 DEV 替身（口径单一事实源）。
 * ========================================================================== */
'use strict'

const path = require('node:path')

const FIXTURE = require('./fixtures/mcp-tools.str-agent.json')

/* DEV 替身只提供执行逻辑；元数据一律用插件快照，避免两套描述漂移 */
const DEV_STANDIN = {
  stragent_import_table: '../abilities/_str_agent_dev/stragent_import_table.js',
  stragent_get_column_profile: '../abilities/_str_agent_dev/stragent_get_column_profile.js',
  stragent_get_group_aggregate: '../abilities/_str_agent_dev/stragent_get_group_aggregate.js',
  stragent_list_rows: '../abilities/_str_agent_dev/stragent_list_rows.js',
}

function buildTools() {
  const contractTools = FIXTURE.tools.map((tool) => {
    const ref = DEV_STANDIN[tool.name]
    const ability = ref ? require(path.join(__dirname, ref)) : null
    return {
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      timeout: tool.timeout,
      exec: ability ? ability.exec : () => {
        throw new Error(`mock 未实现工具执行逻辑: ${tool.name}（仅用于 tools/list 形状验证）`)
      },
    }
  })
  /* 完整工具面来自最新上游 50 条快照；两条 agent 工具需要模型 Key：
   *   - 子进程环境里没有 STRAGENT_API_KEY → 报可读错误（与真插件一致）；
   *   - 有 Key → 返回一份长报告，用来验证宿主的结果规范化（截断 + 指引）。
   * 其余工具只用于 tools/list 形状验证；真实执行由真实插件 E2E 承担。 */
  const agentReport = () => ({
    report:
      '第 1 章 总览\n' +
      '本报告由 mock 生成，用于验证宿主的结果规范化策略。'.repeat(120) +
      '\n第 2 章 明细\n' +
      '每个数字都可回溯到原始行。'.repeat(120),
    engineId: 'mock-engine',
    usedWeb: false,
    truncated: false,
    totalTokens: 1234,
    actualChars: 8000,
    semanticIssues: 0,
  })
  for (const tool of contractTools) {
    if (tool.name !== 'stragent_generate_report' && tool.name !== 'stragent_ask_followup') continue
    tool.exec = () => {
      if (!process.env.STRAGENT_API_KEY) {
        throw new Error('该能力需要模型 Key（环境变量 STRAGENT_API_KEY），mock 环境未配置')
      }
      return agentReport()
    }
  }
  return contractTools
}

/** tools/list 的形状：{tools:[{name, description, inputSchema}]}（与插件一致，不含 timeout） */
function toolsListPayload(tools) {
  return {
    tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }
}

/** tools/call 的形状：{content:[{type:'text', text:<JSON 字符串>}]}（与插件一致） */
function toolsCallPayload(tool, args) {
  const output = tool.exec(args)
  return { content: [{ type: 'text', text: JSON.stringify(output) }] }
}

module.exports = { buildTools, toolsListPayload, toolsCallPayload }
