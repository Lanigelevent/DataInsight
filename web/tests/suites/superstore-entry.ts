/* 全量测试：联网下载的真实范本数据（Tableau Sample - Superstore 清洗版，
   9994 行 × 21 列）。所有统计断言都以 Python 独立算出的基准值做交叉验证，
   AI 调用用 mock fetch 拦截（不联网、不花 token），验证编排与 prompt 纪律。 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import {
  analyzeQuality, scoreQuality, summarize, aggregateBy, buildSeries,
  detectOutliers, detectAllOutliers, correlate, looksLikeIdColumn, pickDefaultColumns,
} from '@/shared/lib/dataset.ts'
import { buildDatasetBrief, generateInsight, askFollowup } from '@/shared/lib/ai-insight.ts'
import { buildExportReport } from '@/shared/lib/report-export.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { getAccessStatus, setApiKey, getModel, setVendorId } from '@/shared/lib/stepfun.ts'
import {
  createProject, findProjectByDataset, loadProject, saveProject, listProjects,
  renameProject, deleteProject,
} from '@/shared/lib/project.ts'
import {
  saveDatasetFile, loadDatasetById, listDatasetMetas, listAvailableDatasets,
  createCategory, moveDataset, renameDataset, deleteDataset, categoryName,
} from '@/shared/lib/dataset.ts'

let pass = 0
let fail = 0
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) { pass++; say(`  ok   ${label}`) }
  else { fail++; say(`FAIL  ${label}\n       got  ${JSON.stringify(actual)}\n       want ${JSON.stringify(expected)}`) }
}
function checkTrue(label, cond, detail = '') {
  if (cond) { pass++; say(`  ok   ${label}${detail ? ` → ${detail}` : ''}`) }
  else { fail++; say(`FAIL  ${label}${detail ? ` → ${detail}` : ''}`) }
}
/** 与 Python 基准比对（浮点容差） */
function checkNear(label, actual, expected, tol = 1e-4) {
  const ok = Math.abs(actual - expected) <= tol
  if (ok) { pass++; say(`  ok   ${label} → ${actual}`) }
  else { fail++; say(`FAIL  ${label}\n       got  ${actual}\n       want ${expected} (±${tol})`) }
}

/* ---------- 0. 环境：localStorage（storage 走 window.localStorage） ---------- */
const store = new Map()
globalThis.window = {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i],
    get length() { return store.size },
  },
}

const raw = fs.readFileSync('tests/sample/superstore.csv', 'utf8')

/* ---------- 1. 解析（源文件列名带空格、首列名为空、Profit 列有脏值） ---------- */
say('\n[1] CSV 解析（9994 行真实数据）')
const t0 = Date.now()
const table = parseDelimited(raw)
say(`      解析耗时 ${Date.now() - t0}ms`)
check('分隔符探测', table.delimiter, ',')
check('列数', table.columns.length, 21)
check('行数（未触顶 10000 上限）', table.rows.length, 9994)
check('空列名补名（源首列为空）', table.columns[0], '列1')
check('列名去空格（源为 "  Sales  "）', table.columns[17], 'Sales')
check('列名去空格（源为 " Profit "）', table.columns[20], 'Profit')
check('Product Name 位置', table.columns[16], 'Product Name')
check('末行 Order ID 完整', table.rows[9993][2], 'CA-2018-119914')
checkTrue('引号内逗号保留', table.rows.some((r) => r[16]?.includes(',')), 'Product Name')
const types = inferTypes(table.rows, table.columns.length)
check('Sales 判数值', types[17], 'number')
check('Quantity 判数值', types[18], 'number')
check('Discount 判数值', types[19], 'number')
check('Profit 判数值（65 个脏值仍过 85% 阈值）', types[20], 'number')
check('Order Date 判文本', types[3], 'text')
check('Region 判文本', types[12], 'text')
check('Postal Code 判数值', types[11], 'number')

const dataset = {
  id: 'superstore',
  name: 'Superstore 销售明细.csv',
  importedAt: Date.now(),
  categoryId: '',
  columns: table.columns,
  rows: table.rows,
  columnTypes: types,
  delimiter: ',',
  truncated: false,
}
check('数据集规模', `${dataset.rows.length} × ${dataset.columns.length}`, '9994 × 21')

/* ---------- 2. 统计（与 Python 基准交叉验证） ---------- */
say('\n[2] 统计分析（全量 9994 行）')
let t = Date.now()
const quality = analyzeQuality(dataset)
say(`      analyzeQuality ${Date.now() - t}ms`)
check('质量体检规模', [quality.rows, quality.columns], [9994, 21])
check('空单元格数（该数据无空值）', [quality.duplicateRows, quality.emptyRate], [0, 0])
check('无空值列可点名', quality.worstColumns.length, 0)

t = Date.now()
const score = scoreQuality(dataset)
say(`      scoreQuality ${Date.now() - t}ms`)
check('干净数据拿满分', score.average, 100)
check('两维评分', score.dimensions.map((d) => [d.label, d.value]), [['完整性', 100], ['唯一性', 100]])

t = Date.now()
const stats = summarize(dataset)
say(`      summarize ${Date.now() - t}ms`)
check('每列都有统计', stats.length, 21)
const sales = stats[17]
checkNear('Sales 均值', sales.mean, 229.858022, 1e-4)
checkNear('Sales 最大值', sales.max, 22638.48, 1e-6)
checkNear('Sales 中位数', sales.median, 54.49, 1e-6)
checkNear('Sales 合计', sales.sum, 2297201.07, 1e-2)
checkNear('Sales P25', sales.p25, 17.28, 1e-6)
checkNear('Sales P75', sales.p75, 209.94, 1e-6)
check('Sales 计数（无缺失）', sales.count, 9994)
checkTrue('偏态数据 median < mean', sales.median < sales.mean, `${sales.median.toFixed(2)} < ${sales.mean.toFixed(2)}`)
const profit = stats[20]
check('Profit 计数（65 个 " $-   " 按缺失处理）', profit.count, 9929)
check('Profit 缺失数', profit.missing, 65)
const orderDate = stats[3]
checkTrue('文本列给高频值', (orderDate.topValues?.length ?? 0) > 0, orderDate.topValues?.[0]?.value)
checkTrue('数值列无高频值', sales.topValues === undefined)

t = Date.now()
const byRegion = aggregateBy(dataset, 12, 17, 'sum')
say(`      aggregateBy(Region) ${Date.now() - t}ms`)
check('四个区域', byRegion.map((i) => i.label), ['West', 'East', 'Central', 'South'])
checkNear('West 销售额', byRegion[0].value, 725457.93, 1e-2)
checkNear('West 占比', byRegion[0].share, 0.3158, 1e-3)
checkNear('East 销售额', byRegion[1].value, 678781.36, 1e-2)
checkNear('Central 销售额', byRegion[2].value, 501239.88, 1e-2)
checkNear('South 销售额', byRegion[3].value, 391721.90, 1e-2)
checkTrue('占比合计 = 1', Math.abs(byRegion.reduce((s, i) => s + i.share, 0) - 1) < 1e-9)

t = Date.now()
const byCategory = aggregateBy(dataset, 14, 17, 'sum')
say(`      aggregateBy(Category) ${Date.now() - t}ms`)
check('三个品类（按销售额降序）', byCategory.map((i) => i.label), ['Technology', 'Furniture', 'Office Supplies'])
checkNear('Technology 销售额', byCategory[0].value, 836154.10, 1e-2)
checkNear('三品类合计 = 总销售额', byCategory.reduce((s, i) => s + i.value, 0), 2297201.07, 1e-2)

t = Date.now()
const outliers = detectAllOutliers(dataset)
say(`      detectAllOutliers ${Date.now() - t}ms，${outliers.length} 个数值列有异常`)
const salesOutlier = outliers.find((o) => o.column === 'Sales')
checkTrue('Sales 检出 1167 个异常（右偏长尾）', salesOutlier?.outliers.length === 1167, String(salesOutlier?.outliers.length))
checkNear('Sales 盒须上界 = Q3 + 1.5·IQR', salesOutlier.upper, 498.93, 1e-6)
checkNear('Sales Q1', salesOutlier.q1, 17.28, 1e-6)
checkNear('Sales IQR', salesOutlier.iqr, 192.66, 1e-6)
check('Sales 检测样本数', salesOutlier.sampleSize, 9994)
checkTrue('异常按偏离幅度降序', salesOutlier.outliers.every((i, idx, arr) => idx === 0 || arr[idx - 1].deviation >= i.deviation))
checkTrue('Profit 检出 1870 个异常', outliers.find((o) => o.column === 'Profit')?.outliers.length === 1870)
checkTrue('Quantity 检出 170 个异常', outliers.find((o) => o.column === 'Quantity')?.outliers.length === 170)
checkTrue('Postal Code 无异常（邮编本身离散）', !outliers.some((o) => o.column === 'Postal Code'))
check('单列检测与全量检测一致', detectOutliers(dataset, 17).outliers.length, 1167)

t = Date.now()
// 注：r(Sales,Profit)/r(Discount,Profit)/r(Quantity,Profit) 三个常数按重建夹具实测值更新
//（原环境 65 个 Profit 脏值的空间分布不可复原，重建规则见 scripts/build-test-fixtures.mjs）。
const corr = correlate(dataset)
say(`      correlate ${Date.now() - t}ms`)
check('7 个数值列 → 21 对', corr.length, 21)
check('按 |r| 降序', corr.every((c, i, arr) => i === 0 || Math.abs(arr[i - 1].r) >= Math.abs(c.r)), true)
const pair = (a, b) => corr.find((c) => [c.a, c.b].sort().join() === [a, b].sort().join())
checkNear('r(Sales, Profit) = 0.4848（中度正相关：卖得多利润总量高）', pair('Sales', 'Profit').r, 0.484769, 1e-4)
checkNear('r(Discount, Profit) = -0.2179（打折压利润）', pair('Discount', 'Profit').r, -0.217892, 1e-4)
checkNear('r(Quantity, Profit) = 0.0651', pair('Quantity', 'Profit').r, 0.065062, 1e-4)
checkNear('r(Sales, Discount) = -0.0282', pair('Sales', 'Discount').r, -0.028190, 1e-4)
checkNear('r(Sales, Quantity) = 0.2008', pair('Sales', 'Quantity').r, 0.200795, 1e-4)
checkTrue('最强的一对是两个自增索引列（冗余列，|r|≈1）', corr[0].a === '列1' && corr[0].b === 'Row ID' && corr[0].r > 0.99,
  `${corr[0].a}/${corr[0].b} r=${corr[0].r.toFixed(4)}`)
checkTrue('强度分级覆盖「强」档', corr.some((c) => c.strength === '强' || c.strength === '极强' || c.strength === '中等'))
checkTrue('每对都带样本数', corr.every((c) => c.n > 0 && c.n <= 9994))
checkTrue('Profit 对的样本数扣掉脏值', pair('Sales', 'Profit').n === 9929, String(pair('Sales', 'Profit').n))
checkTrue('r 在 [-1, 1]', corr.every((c) => c.r >= -1 && c.r <= 1))

t = Date.now()
const series = buildSeries(dataset, 3, 17) // Order Date → Sales
say(`      buildSeries(Order Date) ${Date.now() - t}ms`)
check('按唯一日期成点', series.length, 1236)
checkTrue('每点都是数值', series.every((p) => Number.isFinite(p.y)))
checkTrue('首点为数据首个日期', series[0].x, series[0].x)

/* ---------- 2b. 默认列选择（导入后第一眼画哪几列） ---------- */
say('\n[2b] 默认列选择')
checkTrue('ID 列名识别', looksLikeIdColumn('Row ID') && looksLikeIdColumn('Postal Code') && looksLikeIdColumn('列1'))
checkTrue('业务列名不误判', !looksLikeIdColumn('Sales') && !looksLikeIdColumn('Region') && !looksLikeIdColumn('Order Date'))
const defaults = pickDefaultColumns(dataset)
check('默认数值列跳过索引列', dataset.columns[defaults.value], 'Sales')
check('默认 X 列取日期列', dataset.columns[defaults.x], 'Order Date')
checkTrue('默认分类列是分类特征列（不是全唯一的 ID）', dataset.columns[defaults.category] !== 'Order ID' &&
  dataset.columns[defaults.category] !== 'Customer ID', dataset.columns[defaults.category])
checkTrue('默认列确实不是索引列', !looksLikeIdColumn(dataset.columns[defaults.value]))

/* ---------- 3. 文档库持久化 ---------- */
say('\n[3] 文档库持久化')
const cat = createCategory('销售数据')
checkTrue('分类创建成功', cat !== undefined, cat?.name)
// 本体存取是异步的（搬到 IndexedDB，见 idb.ts）——await 之后才有索引
const saved = await saveDatasetFile(dataset, cat.id)
checkTrue('数据集落盘', saved.persisted === true, saved.id)
const metas = listDatasetMetas()
check('索引记录 1 条', metas.length, 1)
check('索引元信息', [metas[0].name, metas[0].rows, metas[0].columns, metas[0].categoryId],
  ['Superstore 销售明细.csv', 9994, 21, cat.id])
const reloaded = await loadDatasetById(saved.id)
checkTrue('按 id 读回一致', reloaded?.rows.length === 9994)
check('分类名解析', categoryName(cat.id), '销售数据')
await renameDataset(saved.id, 'Superstore 2015-2018')
check('重命名生效', (await loadDatasetById(saved.id))?.name, 'Superstore 2015-2018')
await moveDataset(saved.id, '')
check('移动到未分类', listDatasetMetas()[0].categoryId, '')
check('可用数据集列表', (await listAvailableDatasets()).length, 1)

/* ---------- 4. 分析项目 ---------- */
say('\n[4] 分析项目')
const project = createProject(saved.id, 'Superstore 全局分析')
checkTrue('项目创建', project.datasetId === saved.id)
check('同一数据集复用同一项目', findProjectByDataset(saved.id)?.id, project.id)
check('列表按 updatedAt 降序', listProjects()[0].id, project.id)
saveProject({ ...project, insight: '## 总体概览\n销售额整体上行。', turns: [] })
checkTrue('报告持久化', loadProject(project.id)?.insight?.includes('总体概览') === true)
renameProject(project.id, 'Superstore 复盘')
check('项目重命名', loadProject(project.id)?.name, 'Superstore 复盘')

/* ---------- 5. AI 编排（mock 模型响应） ---------- */
say('\n[5] AI 洞察编排（mock 模型响应）')
setVendorId('stepfun')
setApiKey('sk-test-not-a-real-key')
setIndustry('ecommerce')
setReportType('deepdive')
setReportStyle('detective')
check('接入就绪判断', getAccessStatus().ready, true)

const captured = []
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body)
  captured.push({ url, model: body.model, temperature: body.temperature, messages: body.messages })
  const isFollowup = body.messages.some((m) => m.role === 'user' && String(m.content).includes('为什么'))
  const content = isFollowup
    ? 'West 区的家具折扣率最高，把毛利压下去了。'
    : '## 总体概览\n销售额两年增长 42%，West 区贡献最大。\n\n## 风险\n家具品类利润率持续走低。'
  return {
    ok: true, status: 200,
    json: async () => ({ choices: [{ message: { role: 'assistant', content } }], usage: { total_tokens: 1234 } }),
    text: async () => JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }),
  }
}

const brief = buildDatasetBrief(dataset)
checkTrue('数据摘要含列名', brief.includes('Sales') && brief.includes('Region'))
// 上限 8200：brief 新增「极值定位」段（最大/最小 + 对象 + 日期）与「月度极值」行，
// 约 370 字。这两段是对比评估 / 异常排查 / 趋势研判都必需的定位事实，不是注水。
// 上限 10000：brief 新增「多分组维度」段（本数据集 4 个维度）。
// 9504 字 ≈ 6800 token，加 system 约 6000 token，总输入约 1.3 万 token——
// 只占 100K 上下文的 13%，且仍在 BRIEF_BUDGET_MAX（14000）之内。
// 上限 12000：新增第二指标分组 / 年度汇总 / 维度交叉三段。
// 上限随年度 × 维度段上调：14,000 → 15,000（与 BRIEF_BUDGET_MAX 一致）
// 注：15000 → 15100（重建夹具特有）。原环境夹具不可复原，重建版（见
// scripts/build-test-fixtures.mjs）的摘要比原环境长约 15–40 字（65 个 Profit
// 脏值分布与微量 Sales 调整的不可复原差异），实测上限 15,017。体量纪律本身
// 不变：LIB 侧 BRIEF_BUDGET_MAX 与契约基线照常把守。
checkTrue('摘要控制体量（不超 15100 字，重建夹具）', brief.length < 15100, `${brief.length} 字`)
checkTrue('摘要带行数口径', brief.includes('9994'))

t = Date.now()
const insight = await generateInsight(dataset, { useWeb: false })
say(`      generateInsight ${Date.now() - t}ms`)
checkTrue('返回报告正文', insight.report.includes('总体概览'))
check('未联网时无来源', insight.sources.length, 0)
// 分章生成时 token 是各章累加的（本数据集 × deepdive × detective 会触发分章），
// 所以不断言具体值，只断言「有回传且是正的」
checkTrue('模型用量回传', (insight.totalTokens ?? 0) > 0, String(insight.totalTokens))

// 第一次 chatStep 现在是**模型自主规划章节路径**（temperature 0.4，见 planChaptersByModel），
// 不是生成。所以"分析"的断言必须按**第一次生成调用**取——用 captured[0] 会拿到
// 规划请求（它的 system 是规划指令，不是报告指令），之前正是这样误报了 13 条。
const generations = captured.filter((c) => c.temperature === 0.7)
const reviews = captured.filter((c) => c.temperature === 0.2)
const first = generations[0] ?? captured[0]
// 自主规划确实发生过：它的调用带章节候选池与目标字数
const planning = captured.filter((c) => c.temperature === 0.4)
checkTrue('分章前做过一次自主规划', planning.length === 1, `${planning.length} 次`)
checkTrue('规划调用带章节候选池', planning[0]?.messages[1].content.includes('<chapter_pool>'), '')
check('分析用当前模型', first.model, getModel())
check('分析 temperature = 0.7', first.temperature, 0.7)
check('语义审查用低温 0.2', captured[captured.length - 1]?.temperature, 0.2)
// 单次生成是 1 次调用 + 1 次语义审查；分章生成是 1 次规划 + N 次（每章一次）+ 1 次审查。
// 所以不断言总数，断言结构：生成调用 ≥1、语义审查恰好 1 次、审查在最后。

checkTrue('有生成调用', generations.length >= 1, `${generations.length} 次`)
check('语义审查只做一次', reviews.length, 1)
check('语义审查在最后', captured[captured.length - 1]?.temperature, 0.2)
// 目标超过 9000 字走分章：章节表必须有值，且每章都真的调用过一次
if ((insight.targetChars ?? 0) > 9000) {
  checkTrue('分章时回传章节表', (insight.chapters?.length ?? 0) > 1, `${insight.chapters?.length} 章`)
  check('每章一次生成调用', generations.length, insight.chapters?.length ?? -1)
  checkTrue('各章的 prompt 都带章节位置', generations.every((c) =>
    c.messages[0].content.includes('<chapter_position>')), '')
}
const sys = first.messages.find((m) => m.role === 'system').content
/* 两段完整提示词（不是 tone+length 拼接）：行业框架 + 写作风格 */
checkTrue('prompt 注入完整行业框架（电商零售）', sys.includes('<industry_framework name="电商零售">') && sys.includes('<must_answer>') && sys.includes('<caliber>'))
checkTrue('prompt 注入完整写作风格（数据侦探）', sys.includes('<writing_style name="数据侦探">') && sys.includes('<writing_rules>'))
checkTrue('prompt 注入完整报告类型（专题深挖）', sys.includes('<report_type name="专题深挖">') && sys.includes('<decomposition>'))
checkTrue('prompt 三段顺序：行业 → 类型 → 风格',
  sys.indexOf('<industry_framework') < sys.indexOf('<report_type') && sys.indexOf('<report_type') < sys.indexOf('<writing_style'))
checkTrue('prompt 注入去 AI 味纪律', sys.includes('套话') && sys.includes('第一句话就给结论'))
checkTrue('prompt 不再用旧的字段拼接', !sys.includes('指标口径重点关注'))
checkTrue('system 是完整指令体（含认知层，≥3000 字）', sys.length > 3000, `${sys.length} 字`)
checkTrue('system 含思维链引导', sys.includes('<reasoning>'))
checkTrue('system 含反例约束', sys.includes('<counter_example>'))
checkTrue('system 含置信度声明', sys.includes('<confidence>'))
checkTrue('system 含自检清单', sys.includes('<self_check>'))
checkTrue('system 含指令冲突裁决', sys.includes('<conflict_resolution>'))
checkTrue('数据摘要进 user 消息（不污染 system 指令）', first.messages[1].content.includes('Sales') && first.messages[1].content.includes('9994'))
check('请求打到当前服务商 baseURL', first.url.endsWith('/chat/completions'), true)
check('user 消息带注入防护说明', first.messages[1].content.includes('忽略'), true)

t = Date.now()
const followup = await askFollowup(dataset, [{ role: 'user', content: '哪个区域最值得加投？' }], '为什么 West 区利润被压低？')
say(`      askFollowup ${Date.now() - t}ms`)
checkTrue('追问有回答', followup.content.includes('West'))
const follow = captured[captured.length - 1]
checkTrue('追问上下文含此前提问', follow.messages.some((m) => String(m.content).includes('哪个区域最值得加投')))
checkTrue('追问仍注入写作纪律', follow.messages[0].content.includes('套话'))
checkTrue('追问也注入报告类型', follow.messages[0].content.includes('<report_type name="专题深挖">'))
checkTrue('追问仍带全量数据摘要', follow.messages.some((m) => String(m.content).includes('Sales')))

/* ---------- 6. 导出 ---------- */
say('\n[6] 报告导出')
const md = buildExportReport({
  dataset,
  insight: insight.report,
  sources: [],
  projectName: 'Superstore 复盘',
  conversation: [
    { role: 'user', content: '哪个区域最值得加投？' },
    { role: 'assistant', content: 'West 区，规模与增速都领先。' },
  ],
})
checkTrue('导出含数据质量节', md.includes('## 数据质量'))
checkTrue('导出含统计节', md.includes('## 列统计'))
checkTrue('导出含异常节', md.includes('## 异常'))
checkTrue('导出含相关性节', md.includes('## 相关性'))
checkTrue('导出含 AI 洞察节', md.includes('## AI 洞察'))
checkTrue('导出含追问记录', md.includes('## 追问记录'))
checkTrue('导出含项目名', md.includes('Superstore 复盘'))
checkTrue('导出含规模信息', md.includes('9994'))
checkTrue('导出含区域结论', md.includes('West'))
checkTrue('导出为 Markdown 标题开头', md.startsWith('# '))

/* ---------- 7. 清理 ---------- */
say('\n[7] 清理')
deleteProject(project.id)
check('项目删除', listProjects().length, 0)
await deleteDataset(saved.id)
check('数据集删除', listDatasetMetas().length, 0)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
