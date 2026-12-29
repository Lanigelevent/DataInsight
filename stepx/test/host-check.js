/* =============================================================================
 * STEPX · 宿主端到端自检（host-check）
 *
 * 证明「万物皆插件」宿主运行时可用：宿主按 manifests/ 目录里的 plugin-manifest
 * 自动发现并注册插件（等价于生产态读 capability.json.includes.plugins 注册），
 * 然后跨插件 search / exec。
 *
 * 命名空间治理：str-agent 是独立 Android 插件，自主拥有 stragent_* 命名空间
 * （互不复用宿主 insight_* 命名）；宿主运行时按插件 manifest 声明的 method 分发，
 * 因此二者并存、互不耦合。本地无原生桥时，宿主经 abilities/_str_agent_dev/ 的 DEV
 * 替身（委托宿主 insight_* 口径）真实执行 stragent_*；真机接入后由
 * transport.type:"local" 桥直达 str-agent 真机实现。
 *
 * 退出码 0 = 通过；非 0 = 失败（契约闸门）。
 *
 * 运行：
 *   node stepx/test/host-check.js
 * ============================================================================= */
// 数据集存储自 D3-D-021 起默认写盘：测试必须先把目录隔离到临时目录，
// 否则门禁每跑一次就往仓库留几份明文表格，且下次跑会读到上次的残留（假绿灯）。
require('./tmp-store');
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { HostRegistry, checkSchema } = require('../host/registry')

/* 源码锚点（变异目标）必须在**读取处**归一化行尾（M3-C-022 / D5-T-128）：
 * 本仓 `core.autocrlf=true` 且没有 .gitattributes，新克隆出来的工作树是整树 CRLF，
 * 于是"跨两行的锚点在别人的机器上永远落空"——落空的变异等于没做变异。
 * 归一化只放宽**行尾**这一件无关的事，不放宽任何判据；变异片段该跨几行还跨几行。
 * 唯一入口 = readSource()：helper 之外不许再出现未归一化的 utf8 源码读取（末尾有计数判据）。 */
function normalizeEol(text) {
  return String(text).replace(/\r\n/g, '\n')
}
function readSource(...parts) {
  return normalizeEol(fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8'))
}
const SOURCES = {
  'host/registry.js': () => readSource('host', 'registry.js'),
  'lib/mcp-client.js': () => readSource('lib', 'mcp-client.js'),
  'lib/error-code.js': () => readSource('lib', 'error-code.js'),
}

/**
 * 造一份"改坏一处"的同级依赖影子树并加载它（EX-10 第 8 步的负向对照）。
 *
 * 为什么要影子树而不是原地改文件：registry 在 require 期就读 `../contract/*.json` 与
 * `../lib/*`，把变异件丢进临时目录就得把那几份一起搬过去——否则变异件根本装不起来，
 * 等于没做对照（同 D5-T-128 里"变异件的同级模块也得有一份"的教训）。
 * 清单随被变异模块的**真实依赖**扩容，不是放宽任何判据。
 */
function withSourceMutation(file, from, to) {
  if (!SOURCES[file]) throw new Error(`没有登记的可变异源文件：${file}`)
  if (from === to) throw new Error('变异没有改动任何东西：这是自欺，不是对照')
  const source = SOURCES[file]()
  if (!source.includes(from)) {
    throw new Error(`变异落空（找不到目标片段）：${from.slice(0, 40)}…——改不动的变异等于没做变异`)
  }
  const root = path.join(require('./tmp-store').dir, `mut-${path.basename(file, '.js')}-${Math.random().toString(36).slice(2)}`)
  for (const dir of ['host', 'lib', 'contract']) fs.mkdirSync(path.join(root, dir), { recursive: true })
  for (const name of ['runtime-shared.js', 'mcp-client.js', 'error-code.js', 'liveness.js']) {
    fs.copyFileSync(path.join(__dirname, '..', 'lib', name), path.join(root, 'lib', name))
  }
  for (const name of ['ability.schema.json', 'plugin-manifest.schema.json']) {
    fs.copyFileSync(path.join(__dirname, '..', 'contract', name), path.join(root, 'contract', name))
  }
  const target = path.join(root, file)
  fs.writeFileSync(target, source.replace(from, to))
  return { module: require(target), file: target, root }
}

/** 模块级引用：失败时也要能收掉拉起的插件子进程（否则 node 事件循环不空 → 脚本挂住） */
let registry = null

async function main() {
  registry = new HostRegistry()

  // —— 透明展示两条生产态权威来源（登记机制已落地）——
  const capDeclared = registry.declaredPluginIds() // web/capability.json（冻结 web/ 内，当前为空）
  const projectDeclared = registry.declaredProjectPluginIds() // 仓库根 DataInsight.capability.json（宿主工程生产态槽位）
  console.log(`· 生产态声明（web/capability.json.includes.plugins）：${JSON.stringify(capDeclared)}`)
  console.log(`· 生产态声明（DataInsight.capability.json）：${JSON.stringify(projectDeclared)}`)
  console.log(
    capDeclared.length || projectDeclared.length
      ? '  ✓ 生产态插件登记机制已落地：宿主按声明 id 从 manifests/ 解析并注册真实实现。'
      : '  ⚠ 两条生产态槽位均为空：当前由开发期 manifests/ 自动发现演示同一机制。',
  )

  // —— 统一登记入口：优先生产态声明，回退开发期自动发现 ——
  const loaded = await registry.registerAll()
  assert.ok(loaded.includes('str_agent'), `应注册 str_agent，实际 ${JSON.stringify(loaded)}`)
  assert.ok(registry.activePluginIds().includes('str_agent'), 'str_agent 应处于「已注册可发现」状态')
  const srcLabel = capDeclared.length
    ? 'web/capability.json'
    : projectDeclared.length
      ? 'DataInsight.capability.json'
      : 'manifests/ 自动发现'
  console.log(`· 宿主经 registerAll() 注册插件：${loaded.join(', ')}（来源：${srcLabel}）`)
  console.log(`· 插件 str_agent 提供能力：${registry.listPlugins()[0].abilities.join(', ')}`)

  // —— str-agent 自主命名空间：仅暴露 stragent_*（不占用宿主 insight_*）——
  const pluginMethods = registry.listPlugins()[0].abilities
  assert.ok(pluginMethods.every((m) => m.startsWith('stragent_')), `插件应仅暴露 stragent_*，实际 ${pluginMethods}`)
  assert.ok(!pluginMethods.some((m) => m.startsWith('insight_')), '插件不应暴露宿主 insight_* 命名空间')
  console.log('· 命名空间分离验证：插件仅暴露 stragent_*，不占用宿主 insight_* ✓')

  // —— search 跨插件发现（命中插件的 stragent_*）——
  const found = registry.search('import')
  assert.ok(found.some((a) => a.method === 'stragent_import_table'), 'search("import") 应命中 stragent_import_table')
  console.log(`· search("import") 命中 ${found.length} 条，含 stragent_import_table ✓`)

  // —— exec 真实执行（传 CSV，走真实统计代码；DEV 替身委托宿主 insight_* 口径）——
  const execRes = await registry.exec('stragent_import_table', {
    csv: '门店,销售额\n东店,1200\n西店,1500\n南店,900',
    name: '10月销售明细',
  })
  assert.strictEqual(execRes.ok, true, `exec 应成功，实际 ${JSON.stringify(execRes)}`)
  assert.ok(typeof execRes.result.datasetId === 'string' && execRes.result.datasetId.startsWith('ds_'), '应返回 ds_ 前缀 datasetId')
  assert.strictEqual(execRes.pluginId, 'str_agent', 'exec 应标注归属插件 str_agent')
  console.log(`· exec stragent_import_table 真实执行 → datasetId=${execRes.result.datasetId}, rows=${execRes.result.rows} ✓`)

  // —— exec 缺必填参数：应返回 {ok:false,error} ——
  const missRes = await registry.exec('stragent_import_table', {})
  assert.strictEqual(missRes.ok, false, '缺 csv 应失败')
  assert.ok(/缺少必填参数/.test(missRes.error), `错误应提示缺参，实际 ${missRes.error}`)
  console.log(`· exec 缺必填参数 → ok:false（${missRes.error}）✓`)

  // —— exec 未知 method：应返回 {ok:false,error} ——
  const unkRes = await registry.exec('stragent_does_not_exist', {})
  assert.strictEqual(unkRes.ok, false, '未知能力应失败')
  console.log(`· exec 未知 method → ok:false（${unkRes.error}）✓`)

  // —— exec 跨能力分发：列画像 ——
  const profRes = await registry.exec('stragent_get_column_profile', {
    datasetId: execRes.result.datasetId,
    column: '销售额',
  })
  assert.strictEqual(profRes.ok, true, `列画像应成功，实际 ${JSON.stringify(profRes)}`)
  console.log(`· exec stragent_get_column_profile 跨能力分发 → ok:true ✓`)

  // —— exec 跨能力分发：分组聚合 ——
  const grpRes = await registry.exec('stragent_get_group_aggregate', {
    datasetId: execRes.result.datasetId,
    dimension: '门店',
    metric: '销售额',
  })
  assert.strictEqual(grpRes.ok, true, `分组聚合应成功，实际 ${JSON.stringify(grpRes)}`)
  console.log(`· exec stragent_get_group_aggregate 跨能力分发 → ok:true ✓`)

  // —— exec 跨能力分发：行级溯源 ——
  const rowRes = await registry.exec('stragent_list_rows', {
    datasetId: execRes.result.datasetId,
    limit: 2,
  })
  assert.strictEqual(rowRes.ok, true, `行溯源应成功，实际 ${JSON.stringify(rowRes)}`)
  assert.strictEqual(rowRes.result.returned, 2, `应返回 2 行，实际 ${rowRes.result.returned}`)
  console.log(`· exec stragent_list_rows 跨能力分发 → ok:true, 返回 ${rowRes.result.returned} 行 ✓`)

  // —— 智能体档案：档案由插件清单声明，宿主不写死 ——
  const profiles = registry.listAgents()
  assert.ok(profiles.length >= 1, `插件清单应声明智能体档案，实际 ${profiles.length}`)
  for (const p of profiles) {
    assert.ok(typeof p.id === 'string' && p.id, '档案应有 id')
    assert.ok(typeof p.name === 'string' && p.name.trim(), `档案 ${p.id} 应有中文名`)
    assert.ok(Array.isArray(p.focus) && p.focus.length > 0, `档案 ${p.id} 应声明会调用的能力`)
  }
  console.log(`· 智能体档案（插件声明）：${profiles.map((p) => `${p.name}(${p.id})`).join('、')}`)

  // —— 智能体自主调用：ctx.call 走同一条通路，报告里带调用轨迹 ——
  const reportRes = await registry.exec('stragent_generate_report', {
    datasetId: execRes.result.datasetId,
    agentId: profiles[0].id,
  })
  assert.strictEqual(reportRes.ok, true, `生成报告应成功，实际 ${JSON.stringify(reportRes).slice(0, 200)}`)
  assert.ok(typeof reportRes.result.report === 'string', '报告应有正文')
  assert.ok(Array.isArray(reportRes.result.steps) && reportRes.result.steps.length > 0, '报告应带调用轨迹')
  const calledByAgent = reportRes.result.steps.map((s) => s.method)
  assert.ok(
    calledByAgent.includes('insight_get_column_profile'),
    `智能体应自己调宿主能力，实际调了 ${calledByAgent.join('、')}`,
  )
  assert.ok(/调用轨迹/.test(reportRes.result.report), '报告正文应含调用轨迹小节')
  console.log(`· 智能体自主调用宿主能力：${calledByAgent.join(' → ')} ✓`)

  /* —— 档案声明分家（D3-D-047）：tools 是权威、focus 是派生展示、自述字段真的生效 ——
   * 这一族判据拦的是同一个复发根因：`focus` 原先一字段三职（界面展示 / 规则替身执行序列 /
   * 模型工具目录），升级出 `tools` 之后若没人钉死「谁优先、谁派生、schema 的边界谁执行」，
   * 新字段就会退化成又一处「写进声明却没人执行」（D3-D-036 那一类）或「同一事实两处权威」
   * （M3-C-025 那一类）。每条判据都直接指向一个可分叉的点，不是装饰。 */
  const { agentTools, agentToolsDeclared } = require('../lib/runtime-shared')
  const pluginSchema = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'contract', 'plugin-manifest.schema.json'), 'utf8'),
  )
  const agentSchemaProps = pluginSchema.properties.agents.items.properties
  const builtinManifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'host', 'manifests', 'str-agent.json'), 'utf8'))

  // ① 内置清单对**自己**严：四条档案全部显式声明 tools/kind/systemPrompt/maxSteps
  //    （对外宽只写在 validate.js：老清单只写 id/name/focus 仍合法；这两档不对称是 D-047 定的）
  for (const a of builtinManifest.agents) {
    assert.ok(Array.isArray(a.tools) && a.tools.length > 0, `内置档案 ${a.id} 必须显式声明 tools，不留兼容位`)
    assert.ok(typeof a.kind === 'string' && a.kind.trim(), `内置档案 ${a.id} 必须声明 kind`)
    assert.ok(typeof a.systemPrompt === 'string' && a.systemPrompt.trim(), `内置档案 ${a.id} 必须声明 systemPrompt`)
    assert.ok(Number.isInteger(a.maxSteps) && a.maxSteps > 0, `内置档案 ${a.id} 必须声明正整数 maxSteps`)
  }
  console.log(`· 内置档案 ${builtinManifest.agents.length} 条全部显式声明 tools/kind/systemPrompt/maxSteps ✓`)

  // ② 出口：focus 只能等于 tools（派生），并如实标注来源；自述字段一个都不许在出口消失
  for (const p of profiles) {
    assert.ok(Array.isArray(p.tools) && p.tools.length > 0, `出口档案 ${p.id} 的 tools 应非空`)
    assert.deepStrictEqual(p.focus, p.tools, `出口档案 ${p.id} 的 focus 应由 tools 派生，实际 ${JSON.stringify(p.focus)} vs ${JSON.stringify(p.tools)}`)
    assert.strictEqual(p.focusSource, 'derived-from-tools', `声明了 tools 的档案应标 focusSource=derived-from-tools，实际 ${p.focusSource}`)
    for (const key of ['kind', 'systemPrompt', 'model', 'temperature', 'maxSteps', 'tools', 'focusSource'])
      assert.ok(Object.prototype.hasOwnProperty.call(p, key), `出口档案 ${p.id} 缺字段 ${key}（缺省也要交出显式值，不能靠消费方兜底）`)
    assert.strictEqual(typeof p.model, 'string', `档案 ${p.id} 的 model 缺省应为空串，实际 ${JSON.stringify(p.model)}`)
    assert.ok(p.temperature === null || typeof p.temperature === 'number', `档案 ${p.id} 的 temperature 应为数值或 null`)
    assert.ok(JSON.parse(JSON.stringify(p)).hasOwnProperty('temperature'), `档案 ${p.id} 的 temperature 应能在 JSON 里看到（null 也算声明位存在）`)
  }
  console.log(`· 出口 focus 全部由 tools 派生并标注来源（${profiles.length} 条档案）✓`)

  // ③ 唯一权威 agentTools()：tools 优先 → 退回 focus → 都没有才空（含去重与保序）
  assert.deepStrictEqual(agentTools({ tools: ['b', 'a', 'b'], focus: ['z'] }), ['b', 'a'], 'tools 声明了就以 tools 为准（去重保声明顺序），focus 不参与')
  assert.deepStrictEqual(agentTools({ focus: ['c', 'd'] }), ['c', 'd'], '只写 focus 的老清单仍以其为准（兼容位）')
  assert.deepStrictEqual(agentTools({}), [], '两者都没声明时返回空数组——由调用方决定缺省，本函数不替档案编工具面')
  assert.deepStrictEqual(agentTools({ tools: ['a', 1, '', 'a'] }), ['a'], '非字符串与空串条目应被清洗掉')
  assert.strictEqual(agentToolsDeclared({ tools: ['x'], focus: ['y'] }), true, 'tools 非空数组即视为已声明')
  assert.strictEqual(agentToolsDeclared({ focus: ['y'] }), false, '只写 focus 不算声明 tools（出口应标 declared-focus）')
  console.log('· agentTools() 三态与清洗：tools 优先 / 退回 focus / 空面不编造 ✓')

  // ④ schema 声明的边界**真的被执行**（registry.checkSchema 是执行者，validate.js 是镜像）
  const agentsProbe = (patch, label) => {
    const probe = {
      ...builtinManifest,
      agents: [{ ...builtinManifest.agents[0], ...patch }],
    }
    const errs = checkSchema(probe, pluginSchema)
    assert.ok(errs.length > 0, `${label}：schema 边界应判红，实际放行了`)
    assert.ok(
      errs.some((e) => Object.keys(patch)[0] && e.includes(Object.keys(patch)[0])),
      `${label}：错误应点名越界字段，实际 ${JSON.stringify(errs)}`,
    )
  }
  agentsProbe({ maxSteps: 13 }, 'maxSteps 越过宿主上限')
  agentsProbe({ maxSteps: 0 }, 'maxSteps 为 0')
  agentsProbe({ maxSteps: 2.5 }, 'maxSteps 非整数')
  agentsProbe({ temperature: 2.5 }, 'temperature 越上界')
  agentsProbe({ temperature: -0.1 }, 'temperature 越下界')
  agentsProbe({ tools: ['a', 'a'] }, 'tools 重复项')
  agentsProbe({ tools: [] }, 'tools 空数组（空 tools 比不写更糟：等于宣告没有工具面）')
  agentsProbe({ focus: [] }, 'focus 空数组')
  agentsProbe({ kind: 'magic' }, 'kind 不在枚举内')
  agentsProbe({ systemPrompt: '' }, 'systemPrompt 空串')
  const minimalProbe = { ...builtinManifest, agents: [{ id: 'legacy_min', name: '最小老清单' }] }
  assert.deepStrictEqual(checkSchema(minimalProbe, pluginSchema), [], '只写 id/name 的老档案应放行（对外宽）')
  console.log('· agents 段边界逐项判红：maxSteps 1–12 / temperature 0–2 / 不重复 / 枚举 / 非空串（合法最小档案放行）✓')

  // ⑤ 注册链路确实消费这份 schema——否则④只是拿着没人调的函数自娱自乐
  assert.throws(
    () => new HostRegistry().registerPlugin({ ...builtinManifest, agents: [{ ...builtinManifest.agents[0], maxSteps: 99 }] }, []),
    /maxSteps/,
    '注册时应拦下越界的 maxSteps（schema 边界进入注册路径）',
  )
  console.log('· registerPlugin() 确实按 schema 拦清单：越界 maxSteps 注册当场抛错 ✓')

  // ⑥ 数字对齐：schema 的上限**就是**宿主硬上限，两处不许各写各的（数字从两边现取，不手抄）
  const abilitySrc = readSource('abilities', '_str_agent_dev', 'stragent_generate_report.js')
  const hostCap = Number((/const MODEL_MAX_STEPS\s*=\s*(\d+)/.exec(abilitySrc) || [])[1])
  assert.ok(Number.isInteger(hostCap) && hostCap > 0, `应能从能力源码现取宿主步数上限，实际 ${abilitySrc.match(/MODEL_MAX_STEPS[^;]*/)}`)
  assert.strictEqual(agentSchemaProps.maxSteps.maximum, hostCap, `schema 的 maxSteps 上限 ${agentSchemaProps.maxSteps.maximum} 应等于宿主上限 ${hostCap}（否则「声明合法却跑不到」）`)
  assert.strictEqual(agentSchemaProps.maxSteps.minimum, 1, 'schema 的 maxSteps 下限应为 1')
  for (const a of builtinManifest.agents)
    assert.ok(a.maxSteps <= hostCap, `内置档案 ${a.id} 声明的 maxSteps=${a.maxSteps} 越出宿主上限 ${hostCap}`)
  console.log(`· 步数上限单一口径：schema ${agentSchemaProps.maxSteps.minimum}–${agentSchemaProps.maxSteps.maximum} 与宿主 MODEL_MAX_STEPS=${hostCap} 对齐 ✓`)

  // ⑦ 白名单不是装饰品：这一轮规则替身实际调用的能力，越不出「档案 tools ∪ 摸底项」
  const scoutMethods = ['insight_get_column_profile', 'insight_summarize_dataset']
  const allowedMethods = new Set([...profiles[0].tools, ...scoutMethods])
  const outsideWhitelist = calledByAgent.filter((m) => !allowedMethods.has(m))
  assert.deepStrictEqual(outsideWhitelist, [], `规则替身越出档案 tools 调了能力：${outsideWhitelist.join('、')}`)
  console.log(`· 执行序列受 tools 约束：${[...new Set(calledByAgent)].join('、')} 全在白名单内 ✓`)

  // —— MCP 通道：对接「插件真实接口」的忠实 mock ——
  // 协议形状逐条对照插件仓 data/.../McpBridge.kt（只读参照），mock 见 mock-mcp-server.js。
  // 这一段证明：宿主不依赖 Android 原生桥，也能按插件真实 MCP 接口完成发现与执行。
  const { startMockMcpServer } = require('./mock-mcp-server')
  const mcpToken = 'hostcheck-token-0123456789abcdef'
  process.env.STR_AGENT_MCP_TOKEN = mcpToken
  const mock = await startMockMcpServer({ token: mcpToken })
  try {
    const mcpManifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'contract', 'sample-plugin-manifest.str-agent-mcp.json'), 'utf8'),
    )
    const recordedToolCount = JSON.parse(
      fs.readFileSync(path.join(__dirname, 'fixtures', 'mcp-tools.str-agent.json'), 'utf8'),
    ).toolCount
    const mockMethods = new Set(['stragent_import_table', 'stragent_get_column_profile', 'stragent_get_group_aggregate', 'stragent_list_rows'])
    mcpManifest.abilities = mcpManifest.abilities.filter((a) => mockMethods.has(a.method))
    const bareRows = mcpManifest.abilities.find((a) => a.method === 'stragent_list_rows')
    if (bareRows) delete bareRows.surface
    mcpManifest.transport.baseUrl = mock.url
    const mcpRegistry = new HostRegistry()
    const mcpPluginId = await mcpRegistry.registerPluginFromManifest(mcpManifest)
    assert.strictEqual(mcpPluginId, 'str_agent', 'MCP 通道应注册 str_agent')
    console.log(`· MCP 通道注册插件：${mcpPluginId}（transport=mcp → ${mock.url}/mcp）`)

    const mcpMethods = mcpRegistry.listPlugins()[0].abilities
    assert.strictEqual(mcpMethods.length, 4, `MCP 通道应暴露 4 条能力，实际 ${mcpMethods}`)
    assert.ok(mcpMethods.every((m) => m.startsWith('stragent_')), `插件能力应仅 stragent_*，实际 ${mcpMethods}`)
    console.log(`· MCP 通道经 tools/list 映射出能力：${mcpMethods.join(', ')}`)

    const mcpFound = mcpRegistry.search('import')
    assert.ok(
      mcpFound.some((a) => a.method === 'stragent_import_table'),
      'MCP 通道 search 应命中 stragent_import_table',
    )
    console.log(`· MCP 通道 search("import") 命中 ${mcpFound.length} 条 ✓`)

    /* 界面声明必须跨通道带出来（D3-D-036）：MCP 的 tools/list 只交出 name / description /
     * inputSchema，中文名与落位只能由**清单**声明。宿主若在这里把它们丢掉，真身可达时
     * 安卓端就会把卡片标题退回成英文 method 名、把智能体工具错摆进能力目录——不报错，
     * 只是界面变哑（与 D5-T-008 颜色声明被静默丢弃同族）。
     * 清单没声明落位的那条，由宿主出口按契约默认值补成显式 catalog：消费方只读不猜。 */
    const mcpDecl = mcpRegistry.describe('stragent_import_table')
    assert.strictEqual(
      mcpDecl.displayName,
      '智能体·导入表格',
      `MCP 通道应带出清单声明的中文名，实际 ${JSON.stringify(mcpDecl.displayName)}`,
    )
    assert.strictEqual(
      mcpDecl.surface,
      'builtin',
      `MCP 通道应带出清单声明的落位，实际 ${JSON.stringify(mcpDecl.surface)}`,
    )
    assert.deepStrictEqual(
      mcpDecl.keywords,
      ['导入', '表格导入', '数据集', 'CSV', '导入表格'],
      `MCP 通道应带出清单声明的发现词，实际 ${JSON.stringify(mcpDecl.keywords)}`,
    )
    const mcpBare = mcpRegistry.describe('stragent_list_rows')
    assert.strictEqual(
      mcpBare.surface,
      'catalog',
      `清单未声明落位时出口应补契约默认值 catalog，实际 ${JSON.stringify(mcpBare.surface)}`,
    )
    assert.strictEqual(typeof mcpDecl.exec, 'undefined', '公开形状里不该带出实现（exec）')
    console.log('· MCP 通道带出界面声明（中文名 / 落位 / 发现词），未声明者出口补默认落位 ✓')

    const impRes = await mcpRegistry.exec('stragent_import_table', {
      csv: '门店,销售额\n东店,1200\n西店,1500',
      name: 'MCP 通道冒烟',
      confirm: true,
    })
    assert.strictEqual(impRes.ok, true, `MCP 通道 exec 应成功，实际 ${JSON.stringify(impRes)}`)
    assert.ok(
      typeof impRes.result.datasetId === 'string' && impRes.result.datasetId.startsWith('ds_'),
      'MCP 通道应返回 ds_ 前缀 datasetId',
    )
    console.log(`· MCP 通道 exec stragent_import_table 真实执行 → datasetId=${impRes.result.datasetId}, rows=${impRes.result.rows} ✓`)

    const grpMcp = await mcpRegistry.exec('stragent_get_group_aggregate', {
      datasetId: impRes.result.datasetId,
      dimension: '门店',
      metric: '销售额',
    })
    assert.strictEqual(grpMcp.ok, true, `MCP 通道跨能力分发应成功，实际 ${JSON.stringify(grpMcp)}`)
    console.log('· MCP 通道跨能力分发 stragent_get_group_aggregate → ok:true ✓')

    // 纪律：清单声明了插件没暴露的能力 → 直接报错，不静默降级
    const mismatchManifest = {
      ...mcpManifest,
      abilities: [...mcpManifest.abilities, { method: 'stragent_export_table' }],
    }
    await assert.rejects(
      () => new HostRegistry().registerPluginFromManifest(mismatchManifest),
      /未暴露/,
      '清单声明插件未暴露的能力时应报错',
    )
    console.log('· MCP 通道：清单声明插件未暴露的能力 → 报错不静默降级 ✓')

    // 鉴权失败 / 缺少 token 环境变量 → 都要是可读中文错误
    process.env.STR_AGENT_MCP_WRONG_TOKEN = 'wrong-token'
    await assert.rejects(
      () =>
        new HostRegistry().registerPluginFromManifest({
          ...mcpManifest,
          transport: { ...mcpManifest.transport, tokenEnv: 'STR_AGENT_MCP_WRONG_TOKEN' },
        }),
      /鉴权失败/,
      'token 不匹配时应报鉴权失败',
    )
    await assert.rejects(
      () =>
        new HostRegistry().registerPluginFromManifest({
          ...mcpManifest,
          transport: { ...mcpManifest.transport, tokenEnv: 'STR_AGENT_MCP_TOKEN_ABSENT' },
        }),
      /未设置环境变量/,
      '缺少 token 环境变量时应报未设置',
    )
    console.log('· MCP 通道：token 不匹配 / 缺环境变量 → 可读中文错误 ✓')

    // —— MCP 通道 · stdio：宿主一条命令拉起插件进程（进程随宿主生死，无需 token）——
    // 这一段对齐插件真实形态：JVM 无头 MCP 桥进程（--transport stdio）。
    const stdioRegistry = new HostRegistry()
    const stdioManifest = {
      pluginId: 'str_agent_stdio',
      name: 'DataInsight·智能体（stdio 通道）',
      version: '1.0.0',
      host: 'DataInsight',
      transport: {
        type: 'mcp',
        mode: 'stdio',
        command: process.execPath,
        args: [path.join(__dirname, 'mock-mcp-stdio.js')],
      },
      abilities: mcpManifest.abilities,
    }
    const stdioPluginId = await stdioRegistry.registerPluginFromManifest(stdioManifest)
    assert.strictEqual(stdioPluginId, 'str_agent_stdio', 'stdio 通道应注册 str_agent_stdio')
    const stdioMethods = stdioRegistry.listPlugins()[0].abilities
    assert.strictEqual(stdioMethods.length, 4, `stdio 通道应暴露 4 条能力，实际 ${stdioMethods}`)
    // 纪律：远端完整工具面以样例清单为准，宿主只暴露清单声明的 4 条
    const { createStdioMcpClient } = require('../lib/mcp-client')
    const probe = createStdioMcpClient(stdioManifest.transport)
    const remoteTools = await probe.toolsList()
    assert.strictEqual(remoteTools.length, recordedToolCount, `mock 远端工具面应为 ${recordedToolCount} 条，实际 ${remoteTools.length}`)
    await probe.close()
    assert.ok(
      !stdioMethods.includes('stragent_generate_report'),
      `宿主不应自动暴露插件多出来的 agent 工具，实际 ${stdioMethods}`,
    )
    console.log(`· MCP 通道（stdio）：远端 ${recordedToolCount} 条工具 → 宿主只 opt-in 清单声明的 4 条 ✓`)
    const stdioImp = await stdioRegistry.exec('stragent_import_table', {
      csv: '门店,销售额\n东店,1200\n西店,1500',
      name: 'stdio 通道冒烟',
      confirm: true,
    })
    assert.strictEqual(stdioImp.ok, true, `stdio 通道 exec 应成功，实际 ${JSON.stringify(stdioImp)}`)
    assert.ok(
      typeof stdioImp.result.datasetId === 'string' && stdioImp.result.datasetId.startsWith('ds_'),
      'stdio 通道应返回 ds_ 前缀 datasetId',
    )
    console.log(`· MCP 通道（stdio）：宿主拉起子进程并完成 tools/list + tools/call → datasetId=${stdioImp.result.datasetId} ✓`)

    // 进程收尾：宿主关闭时子进程应退出（进程随宿主生死）
    await stdioRegistry.close()
    console.log('· MCP 通道（stdio）：宿主收尾时子进程优雅退出 ✓')

    // —— MCP 通道（stdio）：宿主读**插件自带清单**（ZCode/DSH 通用形状）拉起进程 ——
    // 意义：插件自己声明「宿主该怎么拉起我」，宿主照单执行 → 插件改了启动方式，
    // 宿主自动跟随，两仓不必各抄一份命令。
    const pkgRegistry = new HostRegistry()
    const pkgManifest = {
      pluginId: 'str_agent_pkg',
      name: 'DataInsight·智能体（读插件自带清单）',
      version: '1.0.0',
      host: 'DataInsight',
      transport: {
        type: 'mcp',
        mode: 'stdio',
        pluginManifest: path.join(__dirname, 'fixtures', 'plugin-pkg', '.zcode-plugin', 'plugin.json'),
      },
      abilities: mcpManifest.abilities,
    }
    const pkgId = await pkgRegistry.registerPluginFromManifest(pkgManifest)
    assert.strictEqual(pkgId, 'str_agent_pkg', '读插件清单的通道应注册 str_agent_pkg')
    const pkgImp = await pkgRegistry.exec('stragent_import_table', {
      csv: '门店,销售额\n东店,1200',
      name: '插件清单通道冒烟',
      confirm: true,
    })
    assert.strictEqual(pkgImp.ok, true, `读插件清单的通道 exec 应成功，实际 ${JSON.stringify(pkgImp)}`)
    console.log('· MCP 通道（stdio）：宿主读插件自带清单并按其 mcpServers 段拉起进程 ✓')
    await pkgRegistry.close()

    // 清单路径也走环境变量 → 仓库里不写死任何设备路径
    const envRegistry = new HostRegistry()
    process.env.STR_AGENT_PLUGIN_MANIFEST = path.join(
      __dirname,
      'fixtures',
      'plugin-pkg',
      '.zcode-plugin',
      'plugin.json',
    )
    const envManifest = {
      pluginId: 'str_agent_pkg_env',
      name: 'DataInsight·智能体（清单路径来自环境变量）',
      version: '1.0.0',
      host: 'DataInsight',
      transport: { type: 'mcp', mode: 'stdio', pluginManifest: '${STR_AGENT_PLUGIN_MANIFEST}' },
      abilities: mcpManifest.abilities,
    }
    await envRegistry.registerPluginFromManifest(envManifest)
    const envImp = await envRegistry.exec('stragent_import_table', {
      csv: '门店,销售额\n东店,1200',
      name: '环境变量路径冒烟',
      confirm: true,
    })
    assert.strictEqual(envImp.ok, true, `环境变量路径的通道 exec 应成功，实际 ${JSON.stringify(envImp)}`)
    console.log('· MCP 通道（stdio）：插件清单路径可由环境变量提供（仓库不写死设备路径）✓')
    delete process.env.STR_AGENT_PLUGIN_MANIFEST
    await envRegistry.close()

    /* =========================================================================
     * EX-10 · MCP 发现的有界性、失败收尾与网络红可归因（D12 EX-10 第 1/3/4/5/6/8 步）
     *
     * 三类故障对面端**全部自建**（stdio 故障进程 + 故障 mock HTTP），不依赖真实插件。
     * 要证的不是"报什么错"，而是两件原先没人管的事：
     *   ① 注册会不会无限挂住（对端接了请求却不回）；
     *   ② 失败后有没有留下一个没人认领的插件进程（原清理路径只盖住 toolsList 一步，
     *      "清单声明了插件未暴露的能力"在目录取回**之后**才抛错 ⇒ 进程留在世上，
     *      而 registry 的 stdioClients 里根本没有它，连"谁负责关"都说不清）。
     *
     * 进程生死由**故障进程自己写下的 PID 文件**在宿主之外独立确认：客户端说"我关掉了"
     * 不算数，操作系统说"这个 PID 不在了"才算数。
     * ======================================================================= */
    const { discoveryDeadlineMs, DEFAULT_DISCOVERY_TIMEOUT_MS, MAX_DISCOVERY_TIMEOUT_MS } = require('../lib/mcp-client')
    const { spawnSync } = require('node:child_process')
    const FAULT_SCRIPT = path.join(__dirname, 'mock-mcp-stdio-fault.js')
    const tmpRoot = require('./tmp-store').dir
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const isAlive = (pid) => {
      if (!pid) return false
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    }
    async function waitGone(pid, budgetMs) {
      const t0 = Date.now()
      while (Date.now() - t0 < budgetMs) {
        if (!isAlive(pid)) return true
        await sleep(50)
      }
      return !isAlive(pid)
    }
    /* 观察法自证：PID 探针必须既能报"活着"也能报"没了"，否则后面每一条"进程没留下"
     * 都只是在测一个恒真的函数（M3-C-023：判据先要有牙，再谈结论）。 */
    assert.strictEqual(isAlive(process.pid), true, 'PID 探针自证①：本进程必须被判为活着')
    const probeChild = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true })
    assert.ok(probeChild.pid > 0, 'PID 探针自证②：对照子进程要真的起来过')
    assert.strictEqual(await waitGone(probeChild.pid, 3000), true, 'PID 探针自证③：已退出的进程必须被判为没了')
    assert.strictEqual(isAlive(0), false, 'PID 探针自证④：无 PID 不得算活着')

    /** 用故障形态的 stdio 插件进程走一次完整注册，回报观察到的事实（不回报"应该"）。 */
    async function registerStdioFault(mode, opts = {}) {
      const tag = opts.tag || mode
      const pidFile = path.join(tmpRoot, `fault-${tag}.pid`)
      try {
        fs.unlinkSync(pidFile)
      } catch {
        /* 上一次运行的残留 */
      }
      const reg = new HostRegistry()
      const manifest = {
        pluginId: opts.pluginId || `fault_${tag}`,
        name: `故障·${mode}`,
        version: '1.0.0',
        host: 'DataInsight',
        transport: {
          type: 'mcp',
          mode: 'stdio',
          command: process.execPath,
          args: [FAULT_SCRIPT, mode],
          discoveryTimeoutMs: opts.discoveryTimeoutMs ?? 3000,
          env: {
            MOCK_MCP_FAULT_PID_FILE: pidFile,
            ...(opts.dropTool ? { MOCK_MCP_FAULT_DROP: opts.dropTool } : {}),
          },
        },
        abilities: mcpManifest.abilities,
      }
      const t0 = Date.now()
      let error = null
      try {
        await reg.registerPluginFromManifest(manifest)
      } catch (e) {
        error = e
      }
      return {
        ms: Date.now() - t0,
        error,
        message: error ? error.message : '',
        pid: fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8')) : null,
        owned: reg.stdioClients.size,
        exposed: reg.listPlugins()[0] ? reg.listPlugins()[0].abilities.length : 0,
        close: () => reg.close(),
      }
    }
    /** 健康通道的对照探针：故障用例之后仍要拿到完整工具面，否则"没伤及无辜"是空话。 */
    async function mcpProbeHealthy(baseUrl, tokenEnv) {
      const { mcpToolsList } = require('../lib/mcp-client')
      return (await mcpToolsList({ type: 'mcp', mode: 'http', baseUrl, ...(tokenEnv ? { tokenEnv } : {}) })).length
    }

    // —— ① 截止值本身必须"有限"：任何清单写法都表达不出"无限等待" ——
    assert.strictEqual(discoveryDeadlineMs({}), DEFAULT_DISCOVERY_TIMEOUT_MS, '未声明时走默认截止')
    assert.strictEqual(DEFAULT_DISCOVERY_TIMEOUT_MS, 8000, '默认截止 8 秒（够本机/设备端桥建连，又远短于挂死）')
    assert.strictEqual(discoveryDeadlineMs({ discoveryTimeoutMs: 300 }), 300, '清单收紧到 300ms 应被尊重')
    assert.strictEqual(
      discoveryDeadlineMs({ discoveryTimeoutMs: 10_000_000 }),
      MAX_DISCOVERY_TIMEOUT_MS,
      '荒谬的大值必须被夹到上界，不能变成"实际上无限等待"',
    )
    for (const bad of [Infinity, 0, -1, NaN, 'abc', '', null, undefined]) {
      const v = discoveryDeadlineMs({ discoveryTimeoutMs: bad })
      assert.ok(Number.isFinite(v) && v > 0, `非数/越界取值 ${JSON.stringify(bad)} 必须落回有限正数，实际 ${v}`)
    }
    console.log('· 发现截止是"唯一的有限值"：默认 8s / 可收紧 / 大值夹上界 / 非数落回默认（写不出无限等待）✓')

    // —— ② stdio 永不响应：本轮进程先证明"真的活着"，再证明"真的被收掉了" ——
    {
      const client = require('../lib/mcp-client').createStdioMcpClient({
        type: 'mcp',
        mode: 'stdio',
        command: process.execPath,
        args: [FAULT_SCRIPT, 'silent'],
        discoveryTimeoutMs: 600,
        env: { MOCK_MCP_FAULT_PID_FILE: path.join(tmpRoot, 'fault-client-silent.pid') },
      })
      const t0 = Date.now()
      let message = ''
      try {
        await client.toolsList()
        assert.fail('永不回应的插件进程不应让 toolsList 成功')
      } catch (e) {
        message = e.message
      }
      const elapsed = Date.now() - t0
      const pid = Number(fs.readFileSync(path.join(tmpRoot, 'fault-client-silent.pid'), 'utf8'))
      /* "它没回话"这件事本身就要求它当时在运行；再叠加 reject 瞬间仍活着 + 随后消失，
       * 才构成"进程起来过、宿主把它收了"的完整证据链（否则测的是空集）。 */
      assert.ok(isAlive(pid), `超时 reject 当场插件进程应仍在世上（证明它真的起来过），pid=${pid}`)
      assert.ok(/发现超时/.test(message), `应报"发现超时"，实际 ${message}`)
      assert.ok(elapsed < 5000, `截止 600ms 却等了 ${elapsed}ms —— 有界性不成立`)
      assert.ok(elapsed >= 550, `只等了 ${elapsed}ms 就报超时，截止没真的生效（600ms）`)
      assert.strictEqual(await waitGone(pid, 4000), true, '本轮拉起的插件进程必须被收掉，不得留下')
      console.log(`· stdio 永不响应：${elapsed}ms 到点报错，进程先确认存在、再确认消失（无一漏网）✓`)
    }

    // —— ③ 缺少声明工具：原先的泄漏点（目录取回后才抛错，清理路径没盖住它）——
    {
      const seen = await registerStdioFault('missing', {
        tag: 'missing',
        dropTool: 'stragent_import_table',
      })
      assert.ok(seen.error, '清单声明了插件没暴露的能力必须报错（不静默少暴露）')
      assert.ok(/未暴露/.test(seen.message), `报错要点名"未暴露"，实际 ${seen.message}`)
      assert.strictEqual(seen.exposed, 0, '失败注册不得留下半个能力面')
      assert.strictEqual(seen.owned, 0, '失败注册不得把客户端移交进 stdioClients（所有权只在成功时移交）')
      assert.ok(seen.pid, '故障插件进程应被拉起过（否则"没留下进程"是空话）')
      assert.strictEqual(
        await waitGone(seen.pid, 4000),
        true,
        `缺工具这条支路也必须收掉本轮插件进程（pid=${seen.pid} 仍活着就是泄漏）`,
      )
      assert.ok(seen.ms < 8000, `注册失败应在有限时间内返回，实际 ${seen.ms}ms`)
      await seen.close()
      console.log('· 缺少声明工具（stdio）：当场报错、所有权不移交、进程被收掉 —— 原泄漏点已封 ✓')
    }

    // —— ④ 坏形状：目录回来了但没有 tools 数组，同样属"加载事务失败" ——
    {
      const seen = await registerStdioFault('badshape', { tag: 'badshape' })
      assert.ok(seen.error, '坏形状必须报错')
      assert.ok(/协议形状不符/.test(seen.message), `应报协议形状不符，实际 ${seen.message}`)
      assert.strictEqual(seen.owned, 0, '坏形状同样不得把客户端移交进 stdioClients')
      assert.strictEqual(seen.exposed, 0, '坏形状不得留下半个能力面')
      assert.ok(seen.pid, '坏形状的插件进程应被拉起过')
      assert.strictEqual(await waitGone(seen.pid, 4000), true, '坏形状同样要收掉本轮进程（清理路径盖住解析阶段）')
      await seen.close()
      console.log('· 坏形状目录（stdio）：解析失败也算加载事务失败，一样收尾不留进程 ✓')
    }

    // —— ⑤ 连 EOF 都不退的进程：只走"有界等待 → kill 这一个"的兜底 ——
    {
      const before = Date.now()
      const seen = await registerStdioFault('mute', { tag: 'mute', discoveryTimeoutMs: 500 })
      assert.ok(/发现超时/.test(seen.message), `mute 进程同样要触发截止，实际 ${seen.message}`)
      assert.ok(seen.pid, 'mute 进程应被拉起过')
      assert.strictEqual(
        await waitGone(seen.pid, 6000),
        true,
        `关 stdin 无效时必须 kill **这一个**进程收尾（pid=${seen.pid} 仍在）`,
      )
      const cost = Date.now() - before
      assert.ok(
        cost < 8000,
        `兜底必须是有界的（截止 500ms + 优雅 2s + kill 确认 1s ≈ 3.5s），实际 ${cost}ms —— 超过就是"等它自己死"`,
      )
      /* 只关自己：宿主本进程与已注册的健康通道都必须照常可用 */
      assert.strictEqual(isAlive(process.pid), true, '收尾不得伤及宿主自身进程')
      assert.strictEqual(seen.owned, 0, 'mute 超时同样不得把客户端移交进 stdioClients')
      const stillAlive = await mcpProbeHealthy(mock.url, 'STR_AGENT_MCP_TOKEN')
      assert.strictEqual(stillAlive, recordedToolCount, `故障收尾后健康 HTTP 通道应照常（实际 ${stillAlive} 条工具）`)
      await seen.close()
      console.log(`· mute 进程（EOF 也不退）：${cost}ms 内有界兜底收掉，宿主自身 PID/端口无恙 ✓`)
    }

    // —— ⑥ HTTP 永不响应：截止贯穿"建连 + 读 body"，且对端真的看到连接被取消 ——
    {
      const never = await startMockMcpServer({ fault: 'never' })
      try {
        const t0 = Date.now()
        let message = ''
        try {
          await require('../lib/mcp-client').mcpToolsList({
            type: 'mcp',
            mode: 'http',
            baseUrl: never.url,
            discoveryTimeoutMs: 700,
          })
          assert.fail('对端不回时 toolsList 不应成功')
        } catch (e) {
          message = e.message
        }
        const elapsed = Date.now() - t0
        assert.ok(/发现超时/.test(message), `HTTP 侧也要报发现超时，实际 ${message}`)
        assert.ok(elapsed < 4000, `HTTP 侧截止未生效，等了 ${elapsed}ms`)
        /* G-11（2026-12-29）：等对端统计到 aborted=1 再读计数（条件轮询，最多 2s），
         * 不用固定 sleep 赌调度——断言失败只应在"取消真的没发生"时出现。 */
        const abortDeadline = Date.now() + 2000
        while (never.stats.aborted !== 1 && Date.now() < abortDeadline) await sleep(10)
        assert.strictEqual(never.stats.byMethod['tools/list'], 1, '请求应真的到达对面端（否则 aborted 是空话）')
        assert.strictEqual(
          never.stats.aborted,
          1,
          '超时后**底层请求必须真被取消**（对端观察到连接关闭），不是只 Promise.race 后把请求留着',
        )
        assert.ok(/cause=AbortError/.test(message), `错误应带白名单机器码归因，实际 ${message}`)
        assert.ok(message.includes(`目标=127.0.0.1:${never.port}`), `错误应带洗过的 host:port，实际 ${message}`)
        console.log(`· HTTP 永不响应：${elapsed}ms 到点，对面端确认 aborted=1（取消是真的，不是遮眼）✓`)
      } finally {
        await never.close()
      }
    }

    // —— ⑦ HTTP 缺工具 / 坏形状：注册当场失败，不静默少暴露（无进程面，但仍要有界）——
    {
      const miss = await startMockMcpServer({ fault: 'missing', dropTool: 'stragent_list_rows' })
      const bad = await startMockMcpServer({ fault: 'badshape' })
      try {
        const missReg = new HostRegistry()
        await assert.rejects(
          () =>
            missReg.registerPluginFromManifest({
              ...mcpManifest,
              pluginId: 'str_agent_fault_missing',
              transport: { ...mcpManifest.transport, baseUrl: miss.url, discoveryTimeoutMs: 1500 },
            }),
          /未暴露/,
          'HTTP 侧缺工具应报错不静默降级',
        )
        assert.strictEqual(missReg.stdioClients.size, 0, 'HTTP 通道不该出现任何进程客户端')
        await assert.rejects(
          () =>
            new HostRegistry().registerPluginFromManifest({
              ...mcpManifest,
              pluginId: 'str_agent_fault_badshape',
              transport: { ...mcpManifest.transport, baseUrl: bad.url, discoveryTimeoutMs: 1500 },
            }),
          /协议形状不符/,
          'HTTP 侧坏形状应报协议形状不符',
        )
        console.log('· HTTP 缺工具 / 坏形状：各自当场判红，能力面一条都不暴露 ✓')
      } finally {
        await miss.close()
        await bad.close()
      }
    }

    // —— ⑧ 错误消毒：凭据与路径一概不进文案（T-OBS-1 的否定面）——
    {
      const SECRET = 'FAKE_TOKEN_9b3f_never_log_me'
      const dirty = {
        type: 'mcp',
        mode: 'http',
        /* 故意把凭据写在 userinfo 与 query 上：MCP 清单允许这种写法，所以文案里
         * 绝不能原样回显 url——否则这条错误会一路流到界面、诊断与审计。 */
        baseUrl: `http://127.0.0.1:1/secretpath?access_token=${SECRET}`,
        mcpPath: '',
        discoveryTimeoutMs: 800,
      }
      let message = ''
      try {
        await require('../lib/mcp-client').mcpToolsList(dirty)
        assert.fail('端口 1 无服务，应报错')
      } catch (e) {
        message = e.message
      }
      assert.ok(!message.includes(SECRET), `文案泄漏 query 里的 token：${message}`)
      assert.ok(!message.includes('secretpath'), `文案泄漏路径：${message}`)
      assert.ok(/目标=127\.0\.0\.1:1\b/.test(message), `应只交 host:port，实际 ${message}`)
      const { transportDetail, transportCauseCode, transportTarget, TRANSPORT_CAUSE_CODES } = require('../lib/error-code')
      assert.strictEqual(transportCauseCode({ code: 'EVIL_WITH_PATH_/etc/passwd' }), '', '白名单外的 code 一律不交')
      assert.strictEqual(transportCauseCode({ cause: { cause: { code: 'ECONNRESET' } } }), 'ECONNRESET', 'cause 链三层内可取到')
      assert.strictEqual(
        transportDetail({ code: 'ECONNREFUSED' }, 'http://u:p@h.example/x?k=1'),
        'cause=ECONNREFUSED 目标=h.example:80',
        '只交白名单码与 host:port，userinfo/query 一概不见',
      )
      assert.strictEqual(transportTarget('not-a-url'), '', '洗不出形状就宁可不给地址')
      assert.ok(TRANSPORT_CAUSE_CODES.every((c) => /^[A-Z0-9_]+$/.test(c)), '白名单只收大写机器码，杜绝带路径的取值')
      const { transportDetail: washedDetail } = require('../lib/model-studio')
      assert.strictEqual(
        washedDetail({ code: 'ECONNREFUSED' }, 'wss://studio-api.stepx.com/ws'),
        'cause=ECONNREFUSED 目标=studio-api.stepx.com:443',
        '两条通道必须给出同一形状（口径只有 lib/error-code 那一份）',
      )
      console.log('· 错误消毒：token/路径/userinfo 零出现，只交白名单 cause 与 host:port（模型通道同一口径）✓')
    }

    // —— ⑨ 真身故障 → 替身兜底，且原因可见、宿主仍可用（卡⑤）——
    {
      const dir = path.join(tmpRoot, 'manifests-fault')
      fs.mkdirSync(dir, { recursive: true })
      /* 故障真身：永不回应的 stdio 插件进程（真身优先，会先被尝试）*/
      const pidFile = path.join(tmpRoot, 'fault-fallback-real.pid')
      try {
        fs.unlinkSync(pidFile)
      } catch {
        /* 残留 */
      }
      fs.writeFileSync(
        path.join(dir, 'str-agent.fault-mcp.json'),
        JSON.stringify(
          {
            ...mcpManifest,
            transport: {
              type: 'mcp',
              mode: 'stdio',
              command: process.execPath,
              args: [FAULT_SCRIPT, 'silent'],
              discoveryTimeoutMs: 600,
              env: { MOCK_MCP_FAULT_PID_FILE: pidFile },
            },
          },
          null,
          2,
        ),
      )
      /* 替身：仓库里那份 local 清单原样搬进来（ref 由宿主 abilities/ 解析，与目录无关）*/
      fs.copyFileSync(path.join(__dirname, '..', 'host', 'manifests', 'str-agent.json'), path.join(dir, 'str-agent.local.json'))

      const warnings = []
      const reg = new HostRegistry({ logger: (m) => warnings.push(m) })
      const t0 = Date.now()
      const loaded = await reg.registerFromManifests(dir)
      const cost = Date.now() - t0
      assert.ok(loaded.includes('str_agent'), `真身故障时注册整体仍应完成（退到替身），实际 ${JSON.stringify(loaded)}`)
      assert.ok(cost < 6000, `故障真身把整批注册拖到 ${cost}ms —— 有界性不成立`)
      assert.ok(
        warnings.some((w) => /退到下一候选/.test(w) && /发现超时/.test(w)),
        `降级原因必须可见（点名"发现超时"），实际 ${JSON.stringify(warnings)}`,
      )
      const pid = Number(fs.readFileSync(pidFile, 'utf8'))
      assert.strictEqual(await waitGone(pid, 4000), true, '退到替身时故障真身的进程也要收掉（不能"换个候选"就把旧的丢世上）')
      const execRes = await reg.exec('stragent_import_table', { csv: '门店,销售额\n东店,1200', name: 'EX-10 兜底' })
      assert.strictEqual(execRes.ok, true, `替身兜底后宿主应照常可用，实际 ${JSON.stringify(execRes)}`)
      assert.strictEqual(isAlive(process.pid), true, '宿主自身进程不受影响（只收尾本轮插件进程）')
      await reg.close()
      console.log(`· 真身故障 → 替身：${cost}ms 完成注册，原因点名"发现超时"，替身 exec 正常，进程无残留 ✓`)
    }

    // —— ⑩ 负向对照：去 close / 去 deadline / 去 cause 分别红（判据真的有牙）——
    {
      /* 变异①「去 close」：清理路径**形状还在**（照样走 catch、照样"确认"退出），
       * 只是没人真的关进程 —— 只有把生死观察放在宿主之外（PID 文件）才抓得住这种谎报。 */
      const mutClose = withSourceMutation(
        'host/registry.js',
        '          const outcome = await client.close()',
        "          const outcome = { status: 'exited', pid: null } /* 变异：摘掉真正的 close */",
      )
      const pidFile = path.join(tmpRoot, 'fault-mut-close.pid')
      try {
        fs.unlinkSync(pidFile)
      } catch {
        /* 残留 */
      }
      const mutReg = new mutClose.module.HostRegistry()
      let mutError = null
      try {
        await mutReg.registerPluginFromManifest({
          pluginId: 'fault_mut_close',
          name: '变异·去 close',
          version: '1.0.0',
          host: 'DataInsight',
          transport: {
            type: 'mcp',
            mode: 'stdio',
            command: process.execPath,
            args: [FAULT_SCRIPT, 'missing'],
            discoveryTimeoutMs: 3000,
            env: { MOCK_MCP_FAULT_PID_FILE: pidFile, MOCK_MCP_FAULT_DROP: 'stragent_import_table' },
          },
          abilities: mcpManifest.abilities,
        })
      } catch (e) {
        mutError = e
      }
      const leakedPid = fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8')) : null
      assert.ok(mutError, '变异件仍应先报"未暴露"（否则对照测的不是同一条支路）')
      assert.ok(leakedPid, '变异件也应真的拉起进程')
      assert.strictEqual(
        await waitGone(leakedPid, 2500),
        false,
        '变异「去 close」必须让进程留在世上——它若也能收干净，说明第 ③/④ 步的判据在测自己',
      )
      /* 收尾：把变异件留下的进程关掉，别污染后续用例（走的是它自己的 registry.close，
       * 而 stdioClients 在失败支路里是空的 → 只能就地由 PID 兜底）。 */
      try {
        process.kill(leakedPid)
      } catch {
        /* 已经自己退了（故障件有 20s 自毁，远长于上面的观察窗口） */
      }
      console.log('· 变异①「去 close」：缺工具支路进程残留被逮住（PID 外部观察，不信客户端自述）✓')

      /* 变异②「去 deadline」：摘掉 stdio 侧的截止传递 ⇒ 注册永久挂住。
       * 用例本身带看门狗，所以这里红的是"没有到点"，而不是把整道门禁拖死。 */
      const mutNoDeadline = withSourceMutation(
        'lib/mcp-client.js',
        "      const result = await send('tools/list', {}, {\n        deadlineMs: discoveryDeadlineMs(transport),\n      })",
        "      void discoveryDeadlineMs\n      const result = await send('tools/list', {}, {\n        deadlineMs: 0,\n      })",
      )
      const hungPidFile = path.join(tmpRoot, 'fault-mut-hang.pid')
      try {
        fs.unlinkSync(hungPidFile)
      } catch {
        /* 残留 */
      }
      const hungClient = mutNoDeadline.module.createStdioMcpClient({
        type: 'mcp',
        mode: 'stdio',
        command: process.execPath,
        args: [FAULT_SCRIPT, 'silent'],
        discoveryTimeoutMs: 600,
        env: { MOCK_MCP_FAULT_PID_FILE: hungPidFile },
      })
      const outcome = await Promise.race([
        hungClient.toolsList().then(() => 'ok', () => 'rejected'),
        sleep(2500).then(() => 'HANG'),
      ])
      assert.strictEqual(
        outcome,
        'HANG',
        '变异「去 deadline」必须让注册挂住——它若照样到点报错，说明有界性判据没牙',
      )
      /* 变异件挂住的调用没有收尾责任方可寻（registry 还没拿到客户端），
       * 这里按 PID 兜底把它收掉——不留给宿主事件循环，也不靠 20s 自毁拖住门禁。 */
      const hungPid = fs.existsSync(hungPidFile) ? Number(fs.readFileSync(hungPidFile, 'utf8')) : null
      assert.ok(hungPid, '变异件的挂住用例也应真的拉起进程（否则 HANG 是空话）')
      try {
        process.kill(hungPid)
      } catch {
        /* 已经退了 */
      }
      console.log('· 变异②「去 deadline」：摘掉截止后 2.5s 仍在等，被看门狗逮住（有界性判据不是自证）✓')

      /* 变异③「去 cause」：摘掉白名单机器码的透传 ⇒ 归因文案退化成"连不上"一句空话。 */
      const mutNoCause = withSourceMutation(
        'lib/error-code.js',
        '  const code = transportCauseCode(err);\n  if (code) parts.push(`cause=${code}`);',
        '  void transportCauseCode(err)',
      )
      const washed = mutNoCause.module.transportDetail({ code: 'ECONNREFUSED' }, 'http://127.0.0.1:7787/mcp')
      assert.ok(!/cause=/.test(washed), `变异「去 cause」后仍带 cause= 说明这条判据不依赖那段代码：${washed}`)
      assert.strictEqual(washed, '目标=127.0.0.1:7787', '摘掉 cause 不该连 host:port 一起丢（两处归因各自独立）')
      console.log('· 变异③「去 cause」：归因里的 cause= 消失被逮住，且不影响目标片段（各自有牙）✓')
    }

    // —— ⑪ 行尾归一化的牙齿（T-128 泛化）：源码锚点只走 readSource 一个入口 ——
    {
      const own = normalizeEol(fs.readFileSync(__filename, 'utf8')).split('\n')
      /* 计数判据：本文件里"直接 readFileSync 一份 **.js 源码**再当锚点"的行必须为 0——
       * 源码锚点都必须经 readSource() 归一化行尾。在新克隆出的整树 CRLF 工作树上，
       * 裸读取会让跨行变异锚点静默落空（落空本身由 withSourceMutation 抛错拦住），
       * 这一条防的是"将来有人再加一处裸读取、并把落空当成对照做过了"。
       * 清单/schema 那几处读的是 JSON，parse 后按字段判读，行尾不参与结论，不在此列。 */
      const bareNeedle = ['fs.read', "FileSync(path.join(__dirname, '..', '"].join('')
      const bare = own.map((line, i) => ({ n: i + 1, line })).filter(({ line }) => line.includes(bareNeedle) && /\.js'/.test(line))
      assert.strictEqual(bare.length, 0, `源码锚点只许走 readSource 单入口，实际有 ${bare.length} 处裸读取：第 ${bare.map((x) => x.n).join(', ')} 行`)
      const helperIdx = own.findIndex((line) => /^function readSource\(/.test(line))
      assert.ok(helperIdx > -1, 'readSource 必须存在且是模块级函数')
      assert.ok(
        /normalizeEol\(fs\.readFileSync/.test(own[helperIdx + 1] || ''),
        `readSource 必须在**读取处**归一化行尾，实际 ${own[helperIdx + 1]}`,
      )
      /* 行为判据（与 D5-T-128 同形）：跨行锚点在归一化文本上必须命中；再用"把本文件逐行
       * 换成 CRLF"模拟新克隆的整树工作树，现场证明**原文落空、归一化命中**——本机是 LF
       * 也跑得到这一条，不靠"恰好碰上 CRLF 机器"才算数。 */
      const crossAnchor = "function readSource(...parts) {\n  return normalizeEol(fs.readFileSync("
      const rawSelf = fs.readFileSync(__filename, 'utf8')
      assert.ok(normalizeEol(rawSelf).includes(crossAnchor), '跨行锚点在归一化文本上必须命中（否则变异件永远造不出来）')
      const simulated = normalizeEol(rawSelf).replace(/\n/g, '\r\n')
      assert.ok(simulated.includes('\r\n'), '模拟整树 CRLF 工作树这一步必须真的产出 CRLF 文本，否则下面两条在测空气')
      assert.ok(!simulated.includes(crossAnchor), '整树 CRLF 下跨行锚点必须"原文落空"（不落空＝这条判据只是在测自己）')
      assert.ok(normalizeEol(simulated).includes(crossAnchor), '同一份 CRLF 文本经 normalizeEol 必须命中（归一化确实在救锚点，不是装饰）')
      if (rawSelf.includes('\r\n')) {
        assert.ok(!rawSelf.includes(crossAnchor), '真实 CRLF 工作树上：跨行锚点也必须"原文落空、归一化命中"')
      }
      console.log('· 源码锚点只走 readSource 单入口 + 归一化在读取处生效（跨行变异锚点保留）✓')
    }

    // —— agent 工具的 opt-in 与 Key 降级 ——
    // 默认生产登记只含 4 条数据契约；agent 工具（需模型 Key）要显式 opt-in 才进能力面。
    const agentRegistry = new HostRegistry()
    const agentManifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'contract', 'sample-plugin-manifest.str-agent-agent-tools.json'), 'utf8'),
    )
    await agentRegistry.registerPluginFromManifest(agentManifest)
    const agentMethods = agentRegistry.listPlugins()[0].abilities
    assert.strictEqual(agentMethods.length, 6, `opt-in 清单应暴露 6 条能力，实际 ${agentMethods}`)
    assert.ok(agentMethods.includes('stragent_generate_report'), 'opt-in 后应含 agent 工具')
    console.log('· agent 工具 opt-in：清单声明 6 条 → 宿主暴露 6 条 ✓')

    // 无模型 Key：宿主调用前短路，报可读中文错误（不去打扰插件，也不假装成功）
    const savedKey = process.env.STRAGENT_API_KEY
    delete process.env.STRAGENT_API_KEY
    const noKey = await agentRegistry.exec('stragent_generate_report', { datasetId: 'ds_x' })
    assert.strictEqual(noKey.ok, false, '缺模型 Key 时应失败')
    assert.ok(
      /STRAGENT_API_KEY/.test(noKey.error) && /环境变量/.test(noKey.error),
      `缺 Key 的错误应点名环境变量，实际 ${noKey.error}`,
    )
    assert.strictEqual(noKey.code, 'needs_login', `缺 Key 必须回 needs_login（该问用户，不该重试），实际 ${noKey.code}`)
    console.log(`· agent 工具缺模型 Key → 宿主侧短路：${noKey.error.slice(0, 48)}… ✓`)

    /* 跨通道一致（D3-D-043）：同一个触发条件——清单声明了 requiresEnv 而环境里没有——
     * 在 **local 通道**上必须给出与 MCP 通道**同一个 code**。这条为什么值得单独立判据：
     * requiresEnv 原先只在 MCP 那份 loader 里自查，local 清单声明了也没人执行，
     * 于是"两条通道结论一致"不是被守住的性质，而是碰巧。现在预检挪到通道分叉之前，
     * 这里就把"碰巧"变成"钉住"。 */
    const localRegistry = new HostRegistry()
    const localManifest = {
      pluginId: 'code_parity',
      name: 'code 一致性夹具',
      version: '1.0.0',
      host: 'DataInsight',
      transport: { type: 'local' },
      abilities: [{ method: 'parity_needs_key', requiresEnv: ['DI_PARITY_MISSING_KEY'] }],
    }
    localRegistry.registerPlugin(localManifest, [{
      method: 'parity_needs_key',
      description: '验通道无关的失败码。返回 {ok}',
      inputSchema: { type: 'object', properties: {}, required: [] },
      timeout: 5,
      exec: () => ({ ok: true }),
    }])
    delete process.env.DI_PARITY_MISSING_KEY
    const localNoKey = await localRegistry.exec('parity_needs_key', {})
    assert.strictEqual(localNoKey.ok, false, 'local 通道缺 requiresEnv 变量时也必须失败')
    assert.strictEqual(localNoKey.code, 'needs_login', `local 通道应回 needs_login，实际 ${JSON.stringify(localNoKey.code)}`)
    assert.strictEqual(localNoKey.code, noKey.code, '同一触发条件在两条通道上必须同一个 code')
    assert.ok(
      /DI_PARITY_MISSING_KEY/.test(localNoKey.error) && /环境变量/.test(localNoKey.error),
      `local 通道的可读中文必须点名环境变量，实际 ${localNoKey.error}`,
    )
    assert.strictEqual(localNoKey.error, noKey.error.replace(/stragent_generate_report/, 'parity_needs_key').replace(/STRAGENT_API_KEY/, 'DI_PARITY_MISSING_KEY'),
      '两条通道的措辞必须出自同一份写法（文案分叉＝界面与日志会说出两种话）')
    // 反向：变量补齐后必须真的放行到实现里（否则这条预检可能是"永远拒绝"的假守门）
    process.env.DI_PARITY_MISSING_KEY = 'set-for-parity'
    const localWithKey = await localRegistry.exec('parity_needs_key', {})
    assert.strictEqual(localWithKey.ok, true, `补齐环境变量后应放行到实现，实际 ${JSON.stringify(localWithKey).slice(0, 120)}`)
    delete process.env.DI_PARITY_MISSING_KEY
    console.log('· 跨通道一致：requiresEnv 缺失在 local 与 mcp 上给出同一个 needs_login ✓')
    await agentRegistry.close()

    // 有 Key：Key 在**拉起插件进程之前**注入（子进程继承宿主环境）→ 报告能跑出来，
    // 且长报告被宿主的结果规范化截断（守住「扁平 JSON」约定）
    process.env.STRAGENT_API_KEY = 'test-key-not-a-real-secret'
    const keyedRegistry = new HostRegistry()
    const keyedManifest = {
      ...agentManifest,
      abilities: agentManifest.abilities.map((ab) =>
        ab.method === 'stragent_generate_report'
          ? { ...ab, resultPolicy: { maxChars: 200, overflowHint: '报告全文已由插件保存，可用 stragent_ask_followup 继续追问' } }
          : ab,
      ),
    }
    await keyedRegistry.registerPluginFromManifest(keyedManifest)
    const report = await keyedRegistry.exec('stragent_generate_report', { datasetId: 'ds_x' })
    assert.strictEqual(report.ok, true, `配了 Key 后报告应跑出来，实际 ${JSON.stringify(report)}`)
    assert.ok(typeof report.result.report === 'string', '报告应返回文本字段')
    assert.ok(
      report.result.report.length < 400 && /已按宿主策略截断/.test(report.result.report),
      `长报告应被宿主截断并注明，实际长度 ${report.result.report.length}`,
    )
    assert.ok(
      /stragent_ask_followup/.test(report.result.report),
      `截断应附指引（全文已由插件保存，可继续追问），实际尾部：${report.result.report.slice(-80)}`,
    )
    console.log(`· agent 工具配了 Key → 报告跑出来并被宿主截断（${report.result.report.length} 字）+ 指引 ✓`)
    delete process.env.STRAGENT_API_KEY
    if (savedKey !== undefined) process.env.STRAGENT_API_KEY = savedKey
    await keyedRegistry.close()

    // —— 产品级降级：真身不可达 → 退到替身，宿主照常可用 ——
    // 生产槽位声明了 str_agent；清单目录里同时有「真身（MCP）」与「替身（local）」两份清单，
    // 真身优先、真身不可达则退到替身。
    delete process.env.STRAGENT_PLUGIN_MANIFEST
    const fallbackWarnings = []
    const fallbackRegistry = new HostRegistry({ logger: (m) => fallbackWarnings.push(m) })
    const fallbackLoaded = await fallbackRegistry.registerAll()
    assert.ok(fallbackLoaded.includes('str_agent'), `应注册 str_agent，实际 ${fallbackLoaded}`)
    const fallbackMethods = fallbackRegistry.listPlugins()[0].abilities
    assert.strictEqual(
      fallbackMethods.length,
      6,
      `真身不可达时应退到替身的 6 条能力（4 条数据契约 + 报告 + 追问），实际 ${fallbackMethods}`,
    )
    assert.ok(
      fallbackMethods.includes('stragent_generate_report') && fallbackMethods.includes('stragent_ask_followup'),
      `替身应也兜住 agent 工具（本地规则替身），实际 ${fallbackMethods.join('、')}`,
    )
    assert.ok(
      fallbackWarnings.some((m) => /退到下一候选|暂不可用|已跳过/.test(m)),
      `降级应有警告说明（为什么退到替身），实际 ${JSON.stringify(fallbackWarnings)}`,
    )
    const fallbackExec = await fallbackRegistry.exec('stragent_import_table', { csv: '门店,销售额\n东店,1200' })
    assert.strictEqual(fallbackExec.ok, true, `降级后替身能力仍应可用，实际 ${JSON.stringify(fallbackExec)}`)
    console.log('· 产品级降级：真身不可达 → 退到替身（6 条，含 agent 工具），宿主其余能力照常可用 ✓')
    await fallbackRegistry.close()

    // —— 真身优先：可用时用真身（能力面含 agent 工具）——
    process.env.STR_AGENT_PLUGIN_MANIFEST = path.join(
      __dirname,
      'fixtures',
      'plugin-pkg',
      '.zcode-plugin',
      'plugin.json',
    )
    const realRegistry = new HostRegistry({ logger: () => {} })
    const realLoaded = await realRegistry.registerAll()
    assert.ok(realLoaded.includes('str_agent'), `应注册 str_agent，实际 ${realLoaded}`)
    const realMethods = realRegistry.listPlugins()[0].abilities
    assert.strictEqual(realMethods.length, recordedToolCount, `真身可用时应暴露完整 ${recordedToolCount} 条能力，实际 ${realMethods.length}`)
    assert.ok(realMethods.includes('stragent_generate_report'), '真身可用时应含 agent 工具')
    console.log(`· 真身优先：真身可用 → 直接用真身（完整 ${recordedToolCount} 条，含 agent 工具），不落替身 ✓`)
    delete process.env.STR_AGENT_PLUGIN_MANIFEST
    await realRegistry.close()

    /* —— 档案面（agents[]）消费侧就绪证明（D3-D-048 / D7-T-XREPO-1）——
     * 今天的实况是真身清单**一条档案都没声明**（替身声明 4 条），体检 5b 把这条分叉登记在账。
     * 本段证明的是另一半：**本仓侧已经就绪**——只要插件仓把 agents[] 补进真身清单，
     * registry → listAgents → /search.agents → 档案 tools 指向真身 method 这条链立刻就能消费，
     * 宿主不用再改一行。做法：把真身清单在**内存里**补一条档案（不落盘、不动仓库里的清单，
     * 本仓不替插件仓承诺声明），经 mock MCP 真身通道注册，逐字段核对出口。 */
    const standInPrimaryProfile = {
      id: 'data_analyst',
      name: '数据分析师（真身自述）',
      kind: 'report',
      summary: '真身通道下这张卡片应原样交出插件自己的自述。',
      systemPrompt: '你是数据分析师：只写算出来的事实。',
      tools: ['stragent_get_column_profile', 'stragent_list_rows'],
      maxSteps: 8,
      reportMethod: 'stragent_generate_report',
      followupMethod: 'stragent_ask_followup',
    }
    const primaryWithAgents = { ...mcpManifest, agents: [standInPrimaryProfile] }
    const primaryReg = new HostRegistry({ logger: () => {} })
    try {
      await primaryReg.registerPluginFromManifest(primaryWithAgents)
      const agents = primaryReg.listAgents()
      assert.strictEqual(agents.length, 1, `真身声明 1 条档案时出口应交出 1 条，实际 ${agents.length}`)
      const [primaryAgent] = agents
      assert.strictEqual(primaryAgent.transport, 'mcp', `档案应标明自己来自真身通道，实际 ${primaryAgent.transport}`)
      assert.strictEqual(primaryAgent.pluginId, 'str_agent', '档案应带出所属插件 id（界面与诊断要靠它定位来源）')
      assert.strictEqual(primaryAgent.name, standInPrimaryProfile.name, '真身自述的中文名必须原样交出，不套替身的名字')
      assert.strictEqual(primaryAgent.summary, standInPrimaryProfile.summary, 'summary 必须逐字带出')
      assert.strictEqual(primaryAgent.systemPrompt, standInPrimaryProfile.systemPrompt, 'systemPrompt 必须逐字带出（模型路径要靠它建 system）')
      assert.strictEqual(primaryAgent.kind, 'report', 'kind 必须逐字带出')
      assert.strictEqual(primaryAgent.maxSteps, 8, 'maxSteps 必须带出（档案可收窄宿主上限，D3-D-047）')
      assert.strictEqual(primaryAgent.temperature, null, '未声明的数值字段交 null，不编默认值')
      assert.strictEqual(primaryAgent.model, '', '未声明的字符串字段交空串，不编默认值')
      assert.deepStrictEqual(primaryAgent.tools, standInPrimaryProfile.tools, 'tools 必须逐字等于真身声明的工具序列')
      assert.deepStrictEqual(primaryAgent.focus, primaryAgent.tools, '出口 focus 必须由 tools 派生（逐字等值）')
      assert.strictEqual(primaryAgent.focusSource, 'derived-from-tools', 'focus 是派生值时必须注明来源')
      /* 档案点的工具必须真的在这条通道的能力面上——否则"真身可达时卡片在、点开就报错"。
       * （真身通道只 opt-in 了 4 条能力，这里挑的两条都在其中；换成 generate_report 就会红。） */
      const primaryMethods = new Set(primaryReg.search('').map((a) => a.method))
      for (const method of primaryAgent.tools) {
        assert.ok(primaryMethods.has(method), `档案 ${primaryAgent.id} 声明的工具 ${method} 不在真身能力面里（声明与实现对不上）`)
      }
      assert.deepStrictEqual(primaryReg.agentShadowReport(), [], '只有一份档案时不该有任何"被盖住"的记录')
      console.log('· 档案面消费侧：真身清单一旦声明 agents[]，出口即按真身自述交出（tools 逐字、focus 派生、来源可追） ✓')

      /* 同 id 档案的确定性去重：与注册顺序无关。把替身清单换个 pluginId 也带上同 id 档案，
       * 两种注册顺序各建一个 registry，结论必须完全一致（真身那份赢、替身那份被记账）。 */
      const standInShadow = {
        id: 'data_analyst',
        name: '数据分析师（进程内替身自述）',
        kind: 'report',
        summary: '替身那份：不该被消费，但必须被看得见。',
        systemPrompt: '替身提示词。',
        tools: ['insight_get_column_profile'],
      }
      const shadowManifest = {
        ...JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'host', 'manifests', 'str-agent.json'), 'utf8')),
        pluginId: 'str_agent_alt',
        agents: [standInShadow],
      }
      const orderMatters = (first, second) => {
        const reg = new HostRegistry({ logger: () => {} })
        const queue = [first, second]
        return queue
          .reduce((chain, manifest) => chain.then(() => reg.registerPluginFromManifest(manifest)), Promise.resolve())
          .then(() => {
            const list = reg.listAgents()
            const result = {
              ids: list.map((a) => a.id),
              names: list.map((a) => a.name),
              transports: list.map((a) => a.transport),
              shadows: reg.agentShadowReport().map((s) => `${s.id}/${s.pluginId}/${s.transport}`),
            }
            return reg.close().then(() => result)
          })
      }
      const primaryFirst = await orderMatters(primaryWithAgents, shadowManifest)
      const shadowFirst = await orderMatters(shadowManifest, primaryWithAgents)
      assert.deepStrictEqual(primaryFirst, shadowFirst, '同 id 档案的归属必须与注册顺序无关（否则"默认智能体换人"说不清原因）')
      assert.deepStrictEqual(primaryFirst.names, [standInPrimaryProfile.name], `同名档案应由真身那份胜出，实际 ${JSON.stringify(primaryFirst.names)}`)
      assert.deepStrictEqual(primaryFirst.transports, ['mcp'], `胜出的档案必须来自真身通道，实际 ${JSON.stringify(primaryFirst.transports)}`)
      assert.strictEqual(primaryFirst.shadows.length, 1, `被盖住的那份必须落进记录（不静默丢弃），实际 ${JSON.stringify(primaryFirst.shadows)}`)
      assert.ok(primaryFirst.shadows[0].includes('str_agent_alt'), `记录要点名被盖住的是哪份，实际 ${primaryFirst.shadows[0]}`)
      console.log('· 档案面去重：同 id 两份 ⇒ 真身那份赢、另一种注册顺序结论逐字相同、被盖住的那份有记录 ✓')

      /* 判据自证（M3-C-023）：去重函数必须有牙——五种形状各判一次，
       * 其中"平手保留先注册的那份"与"无 id 的档案不静默吞掉"这两条不报出来就是证书没牙。 */
      const { dedupeAgentProfiles } = require('../lib/runtime-shared')
      const p = (over) => ({ id: 'x', pluginId: 'a', transport: 'local', name: 'n', ...over })
      const ids = (r) => r.agents.map((a) => `${a.pluginId}:${a.transport}`)
      assert.deepStrictEqual(ids(dedupeAgentProfiles([p({ transport: 'local' }), p({ transport: 'mcp', pluginId: 'b' })])), ['b:mcp'], '自证①：真身必须盖过替身')
      assert.deepStrictEqual(ids(dedupeAgentProfiles([p({ transport: 'mcp', pluginId: 'b' }), p({ transport: 'local' })])), ['b:mcp'], '自证②：与入参顺序无关')
      assert.deepStrictEqual(ids(dedupeAgentProfiles([p({ pluginId: 'a' }), p({ pluginId: 'b' })])), ['a:local'], '自证③：同等级平手保留先出现的那份')
      assert.strictEqual(dedupeAgentProfiles([p({ pluginId: 'a' }), p({ pluginId: 'b' })]).shadowed.length, 1, '自证④：平手也要落进 shadowed（不是"没问题"）')
      assert.strictEqual(dedupeAgentProfiles([p({}), p({ id: 'y' })]).agents.length, 2, '自证⑤：不同 id 互不影响（不会把清单压成一条）')
      assert.strictEqual(dedupeAgentProfiles([{ name: '没有 id' }, p({})]).shadowed.length, 1, '自证⑥：没有 id 的档案必须被报出来，不静默吞掉')
      const posTest = dedupeAgentProfiles([p({ id: 'first' }), p({ id: 'second', transport: 'mcp', pluginId: 'b' }), p({ id: 'first', transport: 'mcp', pluginId: 'c' })])
      assert.deepStrictEqual(posTest.agents.map((a) => a.id), ['first', 'second'], '自证⑦：胜者占该 id 首次出现的位置（默认档案=清单第一个 的既有语义不变）')
      assert.strictEqual(posTest.agents[0].pluginId, 'c', '自证⑧：位置保留 ≠ 内容保留，内容仍按通道择优')
      console.log('· 档案面去重判据自证：八种形状全部命中 ✓')
    } finally {
      await primaryReg.close()
    }
  } finally {
    delete process.env.STR_AGENT_MCP_TOKEN
    delete process.env.STR_AGENT_MCP_WRONG_TOKEN
    await mock.close()
    /* 收尾：关掉本脚本拉起的插件进程（真身可达时 registerAll 会拉起它）。
     * 不关的话子进程一直活着 → node 事件循环不空 → 脚本挂住不退出。 */
    await registry.close()
  }

  console.log('\n✅ host-check 全部通过：宿主运行时可自动发现 str-agent 插件（stragent_* 命名空间）并跨插件 search/exec。')
}

main().catch(async (e) => {
  console.error(`\n❌ host-check 失败：${e.message}`)
  if (registry) {
    try {
      await registry.close()
    } catch {
      /* 忽略收尾异常 */
    }
  }
  process.exit(1)
})
