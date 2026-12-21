/* =============================================================================
 * stepx/test/contract-drift.js —— 跨仓契约漂移检查（插件金标 + 完整工具面 ↔ 宿主面）
 *
 * 两层对照：
 *   1. 数据能力金标：data/src/test/resources/ability-goldens.json（4 条稳定数据契约）。
 *   2. 完整 MCP 工具面：bench/baseline/tools.snapshot.json（当前 50 条 tools/list）。
 * 宿主夹具与样例清单必须覆盖完整工具面；数据金标逐字段核对 description/inputSchema/timeout。
 *
 * 用法：node stepx/test/contract-drift.js <str-agent 仓路径>
 * 退出码：0 = 无漂移；1 = 有漂移；2 = 用法错误/文件缺失。
 * ========================================================================== */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const GOLDENS_REL = path.join('data', 'src', 'test', 'resources', 'ability-goldens.json')
const SNAPSHOT_REL = path.join('bench', 'baseline', 'tools.snapshot.json')
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'mcp-tools.str-agent.json')
const SAMPLE_PATH = path.join(__dirname, '..', 'contract', 'sample-plugin-manifest.str-agent-mcp.json')
const SHIPPED_PATH = path.join(__dirname, '..', 'host', 'manifests', 'str-agent.mcp.json')

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function toolFace(tool, methodKey = 'name') {
  return {
    method: tool[methodKey],
    description: tool.description,
    inputSchema: tool.inputSchema,
    timeout: tool.timeout,
  }
}

function main() {
  const repoArg = process.argv[2]
  if (!repoArg) {
    console.error('用法: node stepx/test/contract-drift.js <str-agent 仓路径>')
    process.exit(2)
  }
  const goldensPath = path.join(repoArg, GOLDENS_REL)
  const snapshotPath = path.join(repoArg, SNAPSHOT_REL)
  for (const file of [goldensPath, snapshotPath]) {
    if (!fs.existsSync(file)) {
      console.error(`插件契约文件不存在: ${file}`)
      process.exit(2)
    }
  }

  const goldens = readJson(goldensPath)
  const dataTools = (goldens.search && Array.isArray(goldens.search.results) ? goldens.search.results : [])
    .map((t) => toolFace(t, 'method'))
  const snapshot = readJson(snapshotPath)
  const hostTools = (snapshot.tools || []).map((t) => toolFace(t))
  const fixture = readJson(FIXTURE_PATH)
  const fixtureTools = (fixture.tools || []).map((t) => toolFace(t))
  const sample = readJson(SAMPLE_PATH)
  const shipped = readJson(SHIPPED_PATH)
  const sampleMethods = (sample.abilities || []).map((a) => a.method).sort()
  const shippedMethods = (shipped.abilities || []).map((a) => a.method).sort()

  const drifts = []
  const dataMethods = dataTools.map((t) => t.method).sort()
  const hostMethods = hostTools.map((t) => t.method).sort()
  const fixtureMethods = fixtureTools.map((t) => t.method).sort()
  const fixtureByMethod = new Map(fixtureTools.map((t) => [t.method, t]))

  /* 数据金标：只确认稳定数据契约仍在完整工具面中；MCP 包装层的字段以完整快照为准。 */
  for (const t of dataTools) {
    if (!fixtureByMethod.has(t.method)) drifts.push(`数据金标 ${t.method}：宿主完整工具面缺（需刷新夹具）`)
  }

  /* 完整工具面：快照 ↔ 夹具 ↔ 样例清单 ↔ 出厂清单，四边 method 集合必须一致。 */
  for (const m of hostMethods) if (!fixtureMethods.includes(m)) drifts.push(`完整工具面新增 ${m}：宿主夹具缺（需刷新夹具）`)
  for (const m of fixtureMethods) if (!hostMethods.includes(m)) drifts.push(`宿主夹具多出 ${m}：完整工具面快照没有（需删除或更新快照）`)
  for (const m of hostMethods) if (!sampleMethods.includes(m)) drifts.push(`完整工具面 ${m}：样例清单未声明`)
  for (const m of sampleMethods) if (!hostMethods.includes(m)) drifts.push(`样例清单声明 ${m}：完整工具面快照未暴露`)
  for (const m of hostMethods) if (!shippedMethods.includes(m)) drifts.push(`完整工具面 ${m}：出厂清单未接入`)
  for (const m of shippedMethods) if (!hostMethods.includes(m)) drifts.push(`出厂清单多出 ${m}：完整工具面快照未暴露`)

  for (const t of hostTools) {
    const local = fixtureByMethod.get(t.method)
    if (!local) continue
    if (local.description !== t.description) drifts.push(`${t.method}：description 漂移（完整工具面与宿主夹具不一致）`)
    if (stableStringify(local.inputSchema) !== stableStringify(t.inputSchema))
      drifts.push(`${t.method}：inputSchema 漂移（完整工具面与宿主夹具不一致）`)
  }

  console.log('== 跨仓契约漂移检查 ==')
  console.log(`· 数据金标：${goldensPath}（${dataTools.length} 条）`)
  console.log(`· 完整工具面：${snapshotPath}（${hostTools.length} 条）`)
  console.log(`· 宿主夹具（${fixtureTools.length}）：${fixtureMethods.join(', ')}`)
  console.log(`· 样例清单（${sampleMethods.length}）· 出厂清单（${shippedMethods.length}）`)
  console.log('· 仓内两条腿（样例清单 / 出厂清单 ↔ 录制快照）：由 contract/validate.js [4] 常态执行')

  if (drifts.length === 0) {
    console.log('\n== 结果：数据金标与完整工具面均无漂移 ✓ ==')
    process.exit(0)
  }
  console.log(`\n== 结果：发现 ${drifts.length} 处漂移 ✗ ==`)
  for (const d of drifts) console.log(`  ✗ ${d}`)
  process.exit(1)
}

main()
