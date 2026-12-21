/* =============================================================================
 * stepx/test/real-plugin-check.js —— 对接**真实插件进程**的端到端自检
 *
 * 与 host-check.js 的区别：host-check 用 mock（证明协议形状对），
 * 本脚本直接拉起 **str-agent 真实发行包**（JVM 无头 MCP 桥），证明宿主与
 * 真实插件之间真的通。
 *
 * 插件形态（str-agent 仓 AD-020 / host 文档）：JVM 插件库 + 无头 MCP 桥进程，
 * 两条接线：stdio（宿主一条命令拉起，进程随宿主生死）/ http（长驻服务 + Bearer）。
 * 本脚本默认走 stdio（更贴近宿主场景：无需端口、无需 token）。
 *
 * 用法（路径随设备而异，从命令行传入，不写死）：
 *   node stepx/test/real-plugin-check.js <插件发行包 bin 路径>          # stdio 通道（宿主自己写命令）
 *   node stepx/test/real-plugin-check.js --plugin-manifest <清单路径>    # stdio 通道（读插件自带清单）
 *   node stepx/test/real-plugin-check.js --http                         # http 通道（对着已在跑的真实插件）
 * 例：
 *   node stepx/test/real-plugin-check.js ../agent/str-agent/host/build/install/str-agent-mcp/bin/str-agent-mcp.bat
 *   node stepx/test/real-plugin-check.js --plugin-manifest ../agent/str-agent/.zcode-plugin/plugin.json
 *
 * 前置条件：
 *   1) stdio 模式：插件已构建出发行包（插件仓：gradlew :host:installDist），
 *      且启动脚本能找到 JDK —— 宿主进程继承的 JAVA_HOME 即可；
 *   2) http 模式：真实插件已在跑（默认 http://127.0.0.1:7787/mcp），且 Bearer token
 *      在环境变量 STR_AGENT_MCP_TOKEN 里（token 只从环境读，不入库）。
 *
 * 退出码：0 = 全通；1 = 失败。
 * ========================================================================== */
'use strict'

// 数据集存储自 D3-D-021 起默认写盘：测试必须先把目录隔离到临时目录，
// 否则门禁每跑一次就往仓库留几份明文表格，且下次跑会读到上次的残留（假绿灯）。
require('./tmp-store');
const assert = require('node:assert')
const path = require('node:path')
const { HostRegistry } = require('../host/registry')

const SHIPPED_MANIFEST = require('../host/manifests/str-agent.mcp.json')
const PLUGIN_METHODS = SHIPPED_MANIFEST.abilities.map((a) => a.method)

const SAMPLE_CSV = ['门店,月份,销售额', '东店,1月,1200', '东店,2月,800', '西店,1月,1500'].join('\n')

async function main() {
  const httpMode = process.argv[2] === '--http'
  const pkgMode = process.argv[2] === '--plugin-manifest'
  const withAgents = process.argv.includes('--with-agent-tools')
  const bin = httpMode || pkgMode ? process.argv[3] : process.argv[2]
  if (!httpMode && !pkgMode && !bin) {
    console.error('用法: node stepx/test/real-plugin-check.js <插件发行包 bin 路径>')
    console.error('      node stepx/test/real-plugin-check.js --plugin-manifest <插件自带清单路径>')
    console.error('      node stepx/test/real-plugin-check.js --http   （对着已在跑的真实插件）')
    console.error('（路径随设备而异，从命令行传入；插件需先执行 :host:installDist）')
    process.exit(2)
  }

  const manifest = {
    pluginId: 'str_agent_real',
    name: 'DataInsight·智能体（真实插件进程）',
    version: '1.0.0',
    host: 'DataInsight',
    transport: httpMode
      ? {
          type: 'mcp',
          mode: 'http',
          baseUrl: process.env.STR_AGENT_MCP_BASE_URL || 'http://127.0.0.1:7787',
          mcpPath: '/mcp',
          tokenEnv: 'STR_AGENT_MCP_TOKEN',
        }
      : pkgMode
        ? { type: 'mcp', mode: 'stdio', pluginManifest: path.resolve(bin) }
        : {
            type: 'mcp',
            mode: 'stdio',
            command: path.resolve(bin),
            args: ['--transport', 'stdio'],
          },
    abilities: SHIPPED_MANIFEST.abilities,
  }

  const registry = new HostRegistry()
  try {
    console.log(`== 真实插件端到端（${httpMode ? 'http' : pkgMode ? 'stdio · 读插件自带清单' : 'stdio'} 通道） ==`)
    console.log(
      `· 插件入口：${
        httpMode
          ? `${manifest.transport.baseUrl}${manifest.transport.mcpPath}（Bearer 来自环境变量 ${manifest.transport.tokenEnv}）`
          : pkgMode
            ? `插件自带清单 ${manifest.transport.pluginManifest}`
            : `${manifest.transport.command} ${manifest.transport.args.join(' ')}`
      }`,
    )

    const pluginId = await registry.registerPluginFromManifest(manifest)
    assert.strictEqual(pluginId, 'str_agent_real', '应注册 str_agent_real')

    const exposed = registry.listPlugins()[0].abilities
    console.log(`· 真实插件暴露的能力（宿主按清单 opt-in 后）：${exposed.join(', ')}`)
    for (const method of PLUGIN_METHODS) {
      assert.ok(exposed.includes(method), `真实插件应暴露 ${method}，实际 ${exposed}`)
    }

    assert.strictEqual(exposed.length, PLUGIN_METHODS.length, `真实插件应暴露完整 ${PLUGIN_METHODS.length} 条工具，实际 ${exposed.length}`)
    for (const method of PLUGIN_METHODS) {
      assert.ok(exposed.includes(method), `真实插件应暴露 ${method}，实际 ${exposed}`)
    }

    /* agent 工具需要模型 Key：宿主在调用前短路，给可读中文错误（不去打扰真实插件）。 */
    const savedKey = process.env.STRAGENT_API_KEY
    delete process.env.STRAGENT_API_KEY
    const noKey = await registry.exec('stragent_generate_report', { datasetId: 'ds_x' })
    assert.strictEqual(noKey.ok, false, '缺模型 Key 时应失败')
    assert.ok(/STRAGENT_API_KEY/.test(noKey.error), `缺 Key 的错误应点名环境变量，实际 ${noKey.error}`)
    console.log(`· 真实插件的 agent 工具已接入；缺模型 Key → 宿主侧短路：${noKey.error.slice(0, 46)}… ✓`)
    if (savedKey !== undefined) process.env.STRAGENT_API_KEY = savedKey

    const found = registry.search('import')
    assert.ok(
      found.some((a) => a.method === 'stragent_import_table'),
      'search 应命中 stragent_import_table',
    )
    console.log(`· search("import") 命中 ${found.length} 条 ✓`)

    const imp = await registry.exec('stragent_import_table', { csv: SAMPLE_CSV, name: '真实插件冒烟', confirm: true })
    assert.strictEqual(imp.ok, true, `导入应成功，实际 ${JSON.stringify(imp)}`)
    assert.ok(
      typeof imp.result.datasetId === 'string' && imp.result.datasetId.startsWith('ds_'),
      `应返回 ds_ 前缀 datasetId，实际 ${JSON.stringify(imp.result)}`,
    )
    console.log(`· exec stragent_import_table → datasetId=${imp.result.datasetId}, rows=${imp.result.rows} ✓`)

    const grp = await registry.exec('stragent_get_group_aggregate', {
      datasetId: imp.result.datasetId,
      dimension: '门店',
      metric: '销售额',
    })
    assert.strictEqual(grp.ok, true, `分组聚合应成功，实际 ${JSON.stringify(grp)}`)
    const east = (grp.result.items || []).find((it) => it.label === '东店')
    assert.ok(east && east.value === 2000, `东店合计应为 2000，实际 ${JSON.stringify(east)}`)
    console.log('· exec stragent_get_group_aggregate → 东店合计 2000（真实插件算出来的）✓')

    const rows = await registry.exec('stragent_list_rows', {
      datasetId: imp.result.datasetId,
      limit: 2,
    })
    assert.strictEqual(rows.ok, true, `行溯源应成功，实际 ${JSON.stringify(rows)}`)
    assert.strictEqual(rows.result.returned, 2, `应返回 2 行，实际 ${rows.result.returned}`)
    console.log('· exec stragent_list_rows → 返回 2 行 ✓')

    const overview = await registry.exec('stragent_session_overview', { datasetId: imp.result.datasetId })
    assert.strictEqual(overview.ok, true, `会话概况应成功，实际 ${JSON.stringify(overview)}`)
    console.log('· exec stragent_session_overview → 真实进程返回数据概况 ✓')

    const audit = await registry.exec('stragent_session_audit_report', {
      datasetId: imp.result.datasetId,
      report: '## 概览\n销售额合计 2700。',
    })
    assert.strictEqual(audit.ok, true, `报告自检应成功，实际 ${JSON.stringify(audit)}`)
    console.log('· exec stragent_session_audit_report → 真实进程完成确定性数字溯源 ✓')

    const provenance = await registry.exec('stragent_provenance', { datasetId: imp.result.datasetId })
    assert.strictEqual(provenance.ok, true, `溯源清单应成功，实际 ${JSON.stringify(provenance)}`)
    console.log('· exec stragent_provenance → 真实进程交回可复核溯源 ✓')

    console.log('\n✅ 真实插件端到端全通：宿主经 stdio 通道对接 str-agent 真实进程。')
  } finally {
    await registry.close()
  }
}

main().catch((e) => {
  console.error(`\n❌ 真实插件端到端失败：${e.message}`)
  process.exit(1)
})
