/* =============================================================================
 * stepx/test/simulate-app.js —— 对「当前应用」做一次应用级测试模拟
 *
 * 与 checklist.js 的区别：checklist 验的是**能力口径**（每条能力各自的断言）；
 * 本脚本模拟的是**一次真实使用**——像调用方（人或 agent）那样：先发现能力，
 * 再按一条完整分析动线连续调用，最后收尾；并把宿主的两张脸都跑一遍：
 *   · 产品面（`server.js` 的 STEPX 两段式 HTTP：/search → /exec）；
 *   · 插件面（`HostRegistry` 经 MCP 通道对接插件，替身兜底）。
 *
 * 它回答的问题是「这个应用现在能不能被真的用起来」，而不是「某条能力对不对」。
 *
 * 用法：
 *   node stepx/test/simulate-app.js                 # 自足：产品面 + 插件替身
 *   node stepx/test/simulate-app.js --real-plugin   # 插件面走真实插件（需 STR_AGENT_PLUGIN_MANIFEST）
 *
 * 退出码：全部符合预期 0；有不符 1。
 * ========================================================================== */
'use strict'

// 数据集存储自 D3-D-021 起默认写盘：测试必须先把目录隔离到临时目录，
// 否则门禁每跑一次就往仓库留几份明文表格，且下次跑会读到上次的残留（假绿灯）。
const { dir: ISOLATED_STORE_DIR } = require('./tmp-store');
const { ensureServer: startOwnedServer } = require('./harness-server')
const path = require('node:path')
const { HostRegistry } = require('../host/registry')
/* 报告里数字的显示口径只有 lib/agent-runtime 那一份（fmtNumber）——对账时借它渲染期望值，
 * 不在测试里另抄一套四舍五入（抄了就会「实现改了、尺子还按老口径判」）。 */
const { fmtNumber } = require('../lib/agent-runtime')
let BASE = null // 服务地址由 harness-server 现场分配（验收只测自己起的进程，D5-T-013）
const REAL_PLUGIN = process.argv.includes('--real-plugin')

/* 一份有真实味道的样例：9 行、1 个空值（东店 3 月）、1 个负值（西店 3 月）——
 * 用来同时触发 missing 口径与「存在负值时 share 置 null」这条纪律。 */
const CSV = [
  '门店,月份,销售额,订单量',
  '东店,1月,1200,30',
  '东店,2月,800,20',
  '东店,3月,,15',
  '西店,1月,500,25',
  '西店,2月,1500,30',
  '西店,3月,-200,8',
  '南店,1月,900,18',
  '南店,2月,1100,22',
  '南店,3月,700,14',
].join('\n')

const steps = []
function record(ok, title, detail) {
  steps.push({ ok, title, detail })
  console.log(`  ${ok ? '✔' : '✘'} ${title}${detail ? ` — ${detail}` : ''}`)
}

async function post(endpoint, body) {
  const res = await fetch(BASE + endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  return res.json()
}

/* GET 只有 /health 用得到（探活 = 服务实况的唯一入口，界面状态条就靠它）。 */
async function get(endpoint) {
  const res = await fetch(BASE + endpoint)
  return res.json()
}

async function ensureServer() {
  const srv = await startOwnedServer()
  BASE = srv.base
  return srv
}

async function simulateProductSurface() {
  console.log('\n【一】产品面：能力发现（/search）')
  const all = await post('/search', {})
  record(all.ok === true && all.results.length > 0, '能力清单可发现', `${all.results?.length} 条`)

  const queries = [
    ['导入', 'insight_import_table'],
    ['异常', 'insight_scan_anomalies'],
    ['画像', 'insight_get_column_profile'],
    ['聚合', 'insight_get_group_aggregate'],
    ['交叉', 'insight_get_cross_tab'],
    ['走势', 'insight_get_group_trend'],
    ['筛选', 'insight_filter_rows'],
    ['溯源', 'insight_list_rows'],
    ['导出', 'insight_export_table'],
    ['概要', 'insight_summarize_dataset'],
  ]
  for (const [q, expect] of queries) {
    const r = await post('/search', { query: q })
    const hit = (r.results || []).some((a) => a.method === expect)
    record(hit, `关键词「${q}」命中 ${expect}`, hit ? '' : `实际命中：${(r.results || []).map((a) => a.method).join(', ') || '（无）'}`)
  }

  console.log('\n【二】产品面：一条完整分析动线（导入 → 扫异常 → 画像 → 聚合 → 交叉 → 溯源 → 导出 → 概要）')
  const imp = await post('/exec', { method: 'insight_import_table', params: { csv: CSV, name: '模拟销售明细' } })
  const dsId = imp.result?.datasetId
  record(imp.ok === true && imp.result.rows === 9 && imp.result.columns === 4, '导入：9 行 4 列', `datasetId=${dsId}`)
  const types = (imp.result?.columnList || []).map((c) => `${c.name}:${c.type}`).join(' ')
  record(
    (imp.result?.columnList || []).find((c) => c.name === '销售额')?.type === 'number' &&
      (imp.result?.columnList || []).find((c) => c.name === '门店')?.type === 'text',
    '类型推断：门店/月份=文本，销售额/订单量=数值',
    types,
  )

  const scan = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: dsId } })
  const s = scan.result || {}
  record(
    scan.ok === true &&
      s.findings.some((f) => f.kind === 'negative' && f.metric === '销售额' && f.after === -200) &&
      s.warnings.some((w) => /未做时序类检测/.test(w)),
    '异常扫描：扫出销售额负值（−200），并说明时序为什么没跑（月份不带年份）',
    `发现 ${s.summary?.total} 条 · ${s.findings?.[0]?.detail?.slice(0, 44)}`,
  )

  const prof = await post('/exec', { method: 'insight_get_column_profile', params: { datasetId: dsId, column: '销售额' } })
  const p = prof.result || {}
  record(
    p.count === 8 && p.missing === 1 && Math.abs(p.mean - 812.5) < 1e-9 && p.min === -200 && p.max === 1500,
    '列画像口径：count=8（不含空值）、missing=1、mean=6500/8=812.5、min=-200',
    `count=${p.count} missing=${p.missing} mean=${p.mean} min=${p.min} max=${p.max}`,
  )

  const agg = await post('/exec', { method: 'insight_get_group_aggregate', params: { datasetId: dsId, dimension: '门店', metric: '销售额' } })
  const a = agg.result || {}
  const south = (a.items || []).find((it) => it.label === '南店')
  record(
    south?.value === 2700 && south?.count === 3 && a.total === 3,
    '分组聚合：南店合计 2700（900+1100+700）、3 组',
    `total=${a.total} 南店=${south?.value}(count=${south?.count})`,
  )
  // 口径：share 看的是**各组的合计**，不是组内有没有负数行
  // 本表西店 = 500+1500-200 = 1800（组内有负数行，但组合计非负）→ share 仍有意义
  const west = (a.items || []).find((it) => it.label === '西店')
  record(
    Math.abs((west?.share ?? 0) - 1800 / 6500) < 1e-9,
    '组内有负数行但组合计非负 → share 仍给出（口径看组合计）',
    `西店 share=${west?.share}（期望 1800/6500）`,
  )
  // 而当有一组的**合计为负**时，share 一律 null
  const negImp = await post('/exec', {
    method: 'insight_import_table',
    params: { csv: '门店,销售额\n东店,1000\n西店,-200\n西店,100', name: '负组合计样例' },
  })
  const negAgg = await post('/exec', {
    method: 'insight_get_group_aggregate',
    params: { datasetId: negImp.result?.datasetId, dimension: '门店', metric: '销售额' },
  })
  record(
    (negAgg.result?.items || []).every((it) => it.share === null),
    '存在负的组合计 → share 全部置 null（负值互相抵消，比率没意义）',
    `西店合计=${(negAgg.result?.items || []).find((it) => it.label === '西店')?.value}`,
  )
  record(
    /组合计|各组/.test(a.denominator || ''),
    'share 口径说明写明「看的是各组合计」（口径承诺与实现一致）',
    a.denominator,
  )

  const cross = await post('/exec', {
    method: 'insight_get_cross_tab',
    params: { datasetId: dsId, dimension: '门店', secondDimension: '月份', metric: '销售额' },
  })
  const c = cross.result || {}
  const west2 = (c.items || []).find((it) => it.dimensionValue === '西店' && it.secondDimensionValue === '2月')
  record(
    west2?.value === 1500 && c.rows === 8 && c.datasetRows === 9 && Math.abs(c.baseline - 812.5) < 1e-9,
    '维度交叉：西店×2月=1500；参与统计 8 行 / 总 9 行；全体行均 812.5',
    `格子数=${c.total} rows=${c.rows} datasetRows=${c.datasetRows} baseline=${c.baseline}`,
  )
  record(c.bestYield === null, '行数不足门槛 → 不评选「行均最高」（bestYield=null）', `门槛内无格子`)

  const rows = await post('/exec', { method: 'insight_list_rows', params: { datasetId: dsId, limit: 2 } })
  record(
    rows.result?.total === 9 && rows.result?.returned === 2 && rows.result?.items?.[0]?.row === 1,
    '行级溯源：9 行、页 2 行、row 从 1 起',
    `items[0].row=${rows.result?.items?.[0]?.row} cells[0]=${rows.result?.items?.[0]?.cells?.[0]}`,
  )

  const exp = await post('/exec', { method: 'insight_export_table', params: { datasetId: dsId } })
  const csvText = exp.result?.csv || ''
  record(
    exp.ok === true && csvText.split('\n').length >= 9 && csvText.includes('南店'),
    '导出：还原为 CSV 文本（可存档）',
    `字符数=${csvText.length} 首行=${csvText.split('\n')[0]}`,
  )

  const sum = await post('/exec', { method: 'insight_summarize_dataset', params: { datasetId: dsId } })
  record(
    sum.result?.rows === 9 && sum.result?.columns === 4,
    '数据集概要：9 行 4 列 + 每列画像',
    `validRows=${sum.result?.validRows} density=${sum.result?.density}`,
  )

  // 盘点：手里没编号时找回本机数据集（排序方向 = 体量大在前，store 如实回报存储实况）
  const list = await post('/exec', { method: 'insight_list_datasets', params: { sort: 'rows' } })
  const l = list.result || {}
  const items = l.items || []
  record(
    list.ok === true &&
      l.total >= 2 &&
      items.some((it) => it.datasetId === dsId) &&
      items.length > 1 &&
      items[0].rows >= items[items.length - 1].rows &&
      typeof l.store?.dir === 'string' &&
      l.store?.datasets === l.total &&
      l.note.includes('不影响淘汰顺序'),
    '数据集盘点：列出本机数据集（含刚导入的这份）、体量大在前、存储目录与份数如实回报',
    `total=${l.total} returned=${l.returned} 首行=${items[0]?.rows}行 末行=${items[items.length - 1]?.rows}行 目录=${l.store?.dir}`,
  )

  // 探活实况：状态条在开页时就靠 /health.store 说话，不用等有人主动盘点（D3-D-023）。
  // 这一条验的是**两个出口不许分叉**——界面读的那份存储实况，必须和盘点能力报的是同一本账；
  // 顺带钉住目录确实是本次隔离出来的临时目录（否则门禁就在往仓库写用户表格）。
  const probe = await get('/health')
  const hs = probe.result?.store || {}
  record(
    probe.ok === true &&
      typeof hs.dir === 'string' &&
      hs.dir === ISOLATED_STORE_DIR &&
      probe.result.dataDir === hs.dir &&
      hs.persist === true &&
      hs.datasets === l.total &&
      hs.max >= hs.datasets &&
      hs.unreadable === hs.unreadableIds?.length &&
      hs.unreadable === 0,
    '探活实况：/health.store 与盘点同源（目录=本次隔离的临时目录、份数=盘点总数、坏文件数=编号清单长度），界面状态条不是另一本账',
    `dir=${hs.dir} datasets=${hs.datasets} 盘点 total=${l.total} 上限=${hs.max} 坏文件=${hs.unreadable}`,
  )

  console.log('\n【三】产品面：契约负例（错误必须可读、不得崩）')
  const cases = [
    ['未知能力', { method: 'insight_no_such', params: {} }, /未知能力/],
    ['缺必填参数', { method: 'insight_import_table', params: { name: '缺 csv' } }, /缺少必填参数/],
    ['类型错误', { method: 'insight_get_group_aggregate', params: { datasetId: dsId, dimension: '门店', metric: '销售额', limit: 'many' } }, /limit/],
    ['未知数据集', { method: 'insight_list_rows', params: { datasetId: 'ds_nope' } }, /数据集不存在/],
    ['空表拒绝', { method: 'insight_import_table', params: { csv: '门店,销售额\n' } }, /没有数据行/],
    ['维度列类型错', { method: 'insight_get_group_aggregate', params: { datasetId: dsId, dimension: '销售额', metric: '销售额' } }, /数值列|文本列/],
  ]
  for (const [title, payload, pattern] of cases) {
    const r = await post('/exec', payload)
    record(r.ok === false && pattern.test(r.error || ''), `负例：${title} → 可读中文错误`, r.ok ? '竟然成功了' : r.error?.slice(0, 60))
  }

  return dsId
}

async function simulatePluginSurface() {
  console.log(`\n【四】插件面：${REAL_PLUGIN ? '真实插件（MCP 通道）' : '插件替身（进程内）'}`)
  const registry = new HostRegistry({ logger: () => {} })
  try {
    const loaded = await registry.registerAll()
    record(loaded.includes('str_agent'), '插件注册成功', `已注册：${loaded.join(', ')}`)
    const methods = registry.listPlugins()[0]?.abilities || []
    record(methods.length >= 4, '插件能力面可发现', `${methods.length} 条：${methods.join(', ')}`)

    const found = registry.search('import')
    record(
      (found || []).some((a) => a.method === 'stragent_import_table'),
      '插件能力可被检索命中（先发现后执行）',
      `search("import") 命中 ${found?.length} 条`,
    )

    const imp = await registry.exec('stragent_import_table', { csv: '门店,销售额\n东店,1200\n西店,1500', name: '模拟插件导入' })
    record(
      imp.ok === true && String(imp.result?.datasetId || '').startsWith('ds_'),
      '插件能力可真实执行（导入 → 数据集编号）',
      `datasetId=${imp.result?.datasetId} rows=${imp.result?.rows}`,
    )

    const agg = await registry.exec('stragent_get_group_aggregate', {
      datasetId: imp.result?.datasetId,
      dimension: '门店',
      metric: '销售额',
    })
    const east = (agg.result?.items || []).find((it) => it.label === '东店')
    record(agg.ok === true && east?.value === 1200, '插件跨能力分发（导入 → 分组聚合）', `东店=${east?.value}`)

    // agent 工具在插件面单独跑时的表现：**按声明分叉，不按方法名分叉**（D3-D-035）
    // · 真身（MCP 清单声明 requiresEnv=STRAGENT_API_KEY）⇒ 缺 Key 必须短路给可读错误；
    // · 规则式替身（local 清单不声明 requiresEnv，不做模型推理）⇒ 不必有 Key，但这里
    //   的进程内注册表**只有插件能力**，替身调不到宿主的 `insight_*` ⇒ 必然降级。
    //   所以这一条验的是「调不到就如实认，不假装成功」；「智能体真能无缝调用宿主能力」
    //   的证据在【五】（走 HTTP 的统一能力面），别拿这一条当那份证据。
    const transport = registry.listPlugins()[0]?.transport
    if (transport === 'mcp') {
      const saved = process.env.STRAGENT_API_KEY
      let rep
      try {
        delete process.env.STRAGENT_API_KEY
        rep = await registry.exec('stragent_generate_report', { datasetId: imp.result?.datasetId })
      } finally {
        if (saved !== undefined) process.env.STRAGENT_API_KEY = saved
      }
      record(
        rep.ok === false && /STRAGENT_API_KEY/.test(rep.error || ''),
        'agent 工具（真身 MCP）：缺模型 Key → 宿主侧短路给可读错误',
        rep.error?.slice(0, 60),
      )
    } else if (methods.includes('stragent_generate_report')) {
      const rep = await registry.exec('stragent_generate_report', { datasetId: imp.result?.datasetId })
      const report = String(rep.result?.report || '')
      record(
        rep.ok === true &&
          rep.result?.degraded === true &&
          rep.result?.failed > 0 &&
          /失败/.test(report),
        'agent 工具（规则式替身，插件面单独跑）：调不到宿主能力时如实降级、报告里写明失败，不假装成功',
        `transport=${transport} 失败 ${rep.result?.failed}/${rep.result?.calls} 步 · 报告 ${report.length} 字`,
      )
    } else {
      record(true, 'agent 工具：本次未接入真身（能力面无该能力），跳过')
    }
  } finally {
    await registry.close()
  }
}

/* 【五】这一轮重构的核心动线：选数据 → 选智能体 → 智能体自己调用能力出报告 → 追问复用。
 * 必须走 HTTP：只有 `server.js` 的 `execAny` 这条统一通路（D3-D-034）上，插件里的智能体
 * 才真的调得到宿主的 `insight_*`——【四】那份进程内注册表只有插件能力，跑不出这份证据。 */
async function simulateAgentSurface(dsId) {
  console.log('\n【五】智能体主流程：选数据 → 选智能体 → 自动出报告 → 追问复用（HTTP 统一能力面）')
  const all = await post('/search', {})
  const results = all.results || []
  const agents = all.agents || []
  const surface = new Set(results.map((a) => a.method))
  const HAS_CJK = /[\u4e00-\u9fa5]/

  // ① 界面靠声明渲染：每条能力都有中文名 + 合法落位（D3-D-034）
  const badDecl = results.filter((a) => !HAS_CJK.test(String(a.displayName || '')) || !['catalog', 'builtin', 'agent'].includes(a.surface))
  const tally = results.reduce((acc, a) => ({ ...acc, [a.surface]: (acc[a.surface] || 0) + 1 }), {})
  record(
    results.length > 0 && badDecl.length === 0,
    '能力面声明可渲染：每条能力都有中文名与落位（catalog / builtin / agent）',
    `${results.length} 条 · 落位 ${JSON.stringify(tally)}${badDecl.length ? ` · 不合格 ${badDecl.map((a) => a.method).join(', ')}` : ''}`,
  )

  // ② 数据进出四条折叠成系统内置，不再在目录里单独占位（界面冗余那条要求）
  const BUILTIN = ['insight_import_table', 'insight_list_datasets', 'insight_delete_dataset', 'insight_export_table']
  const misplaced = BUILTIN.filter((m) => results.find((a) => a.method === m)?.surface !== 'builtin')
  record(
    misplaced.length === 0,
    '数据进出四条已折叠为系统内置（能力目录里不再单独展示）',
    misplaced.length ? `落位不对：${misplaced.join(', ')}` : `${BUILTIN.length} 条 surface=builtin`,
  )

  // ③ 选智能体：档案由插件清单声明（宿主不写死），focus 里每条能力都真在能力面上
  const focusMissing = agents.flatMap((ag) => (ag.focus || []).filter((m) => !surface.has(m)))
  record(
    agents.length >= 1 && agents.every((ag) => ag.id && HAS_CJK.test(String(ag.name || ''))) && focusMissing.length === 0,
    '智能体档案可发现：中文名齐备，focus 声明的能力全部落在能力面上',
    `${agents.length} 个：${agents.map((a) => `${a.name}(${a.id})`).join('、')}`,
  )

  // ④ 选数据 → 出报告：智能体**自己**挑能力、自己填参，用户一步都没手动触发
  const agentId = agents[0]?.id
  const rep = await post('/exec', { method: 'stragent_generate_report', params: { datasetId: dsId, agentId } })
  const r = rep.result || {}
  const repSteps = r.steps || []
  const report = String(r.report || '')
  const offSurface = repSteps.filter((s) => !surface.has(s.method)).map((s) => s.method)
  record(
    rep.ok === true &&
      r.degraded === false &&
      r.failed === 0 &&
      r.calls >= 3 &&
      repSteps.every((s) => s.ok === true) &&
      offSurface.length === 0 &&
      report.length > 200,
    '智能体自动分析：自己选中并调用了宿主能力（用户没手动触发任何一条），报告非空、无失败步',
    `${r.agentName} 调用 ${r.calls} 步：${repSteps.map((s) => s.method).join(' → ')} · 报告 ${report.length} 字${offSurface.length ? ` · 能力面外 ${offSurface.join(', ')}` : ''}`,
  )

  // ⑤ 报告里的数是真算出来的：拿智能体**自己填的那份参数**独立再算一遍，逐项对进正文。
  //    尺子不许猜——猜「它一定按销售额聚合」正是上一版这条判据红的原因（实际按订单量），
  //    而猜错的判据会同时产出假红与假绿（D5-T-019 / D5-T-024 那一族）。
  const aggStep = repSteps.find((s) => s.method === 'insight_get_group_aggregate' && s.ok === true)
  const artifacts = ['[object Object]', 'undefined', 'NaN'].filter((w) => report.includes(w))
  let reconciled = false
  let reconcileNote = '本轮没有成功的分组聚合步（无从对账）'
  if (aggStep && aggStep.params) {
    const again = await post('/exec', { method: 'insight_get_group_aggregate', params: aggStep.params })
    const items = again.result?.items || []
    const missing = items.filter(
      (it) => !report.includes(String(it.label)) || !report.includes(fmtNumber(it.value)) || !fmtNumber(it.value).trim(),
    )
    reconciled = again.ok === true && items.length >= 2 && missing.length === 0
    reconcileNote = reconciled
      ? `按它自己填的参数（${aggStep.params.dimension} × ${aggStep.params.metric}）独立复算 ${items.length} 项，标签与数值逐项都在报告里`
      : `复算对不上：${missing.map((m) => `${m.label}=${fmtNumber(m.value)}`).join('、') || '（复算无项）'}`
  }
  record(
    reconciled && artifacts.length === 0,
    '报告里的数是真算出来的（按智能体自己填的参数独立复算逐项对上），没有 [object Object] / undefined / NaN',
    artifacts.length ? `出现残渣：${artifacts.join(', ')}` : reconcileNote,
  )

  // ⑥ 追问：复用上一轮分析，不重新编结论（缓存按 datasetId::agentId）
  const fu = await post('/exec', {
    method: 'stragent_ask_followup',
    params: { datasetId: dsId, agentId, question: '哪个门店卖得最好' },
  })
  const f = fu.result || {}
  const answer = String(f.answer || '')
  record(
    fu.ok === true && f.reused === true && f.rerun === false && answer.length > 20 && /南店/.test(answer),
    '追问复用上一轮分析结果作答（不重新调用能力、不重新编结论）',
    `reused=${f.reused} rerun=${f.rerun} 回答 ${answer.length} 字：${answer.replace(/\s+/g, ' ').slice(0, 60)}`,
  )
}

async function main() {
  console.log('== DataInsight 应用级模拟 ==')
  const srv = await ensureServer()
  const child = srv.child
  console.log(`· 模拟环境：mock 能力服务器 ${srv.base}（本次启动，pid ${srv.pid}）`)
  try {
    const dsId = await simulateProductSurface()
    await simulatePluginSurface()
    await simulateAgentSurface(dsId)
  } finally {
    if (child) child.kill()
  }

  const failed = steps.filter((s) => !s.ok)
  console.log(`\n== 模拟结论：${steps.length - failed.length}/${steps.length} 步符合预期 ==`)
  if (failed.length) {
    for (const f of failed) console.log(`  ✘ ${f.title} — ${f.detail || ''}`)
    process.exit(1)
  }
  console.log('  当前应用可被正常使用：能力可发现、分析动线跑通、错误可读、插件面可用。')
  process.exit(0)
}

main().catch((e) => {
  console.error(`\n❌ 模拟中断：${e.message}`)
  process.exit(1)
})
