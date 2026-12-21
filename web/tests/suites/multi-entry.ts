/* 多样本全量测试：16 份真实范本数据 + 多格式变体 + 边界样本。
   每份真实数据的统计断言都用 Python 独立算出的基准值交叉验证。
   AI 调用 mock fetch（不联网、不花 token）。 */
import fs from 'node:fs'
import { parseDelimited, inferTypes, MAX_ROWS } from '@/shared/lib/csv.ts'
import { detectPasteKind, parsePasted, parseJsonTable, parseHtmlTable, parseMarkdownTable } from '@/shared/lib/table-text.ts'
import {
  analyzeQuality, scoreQuality, summarize, aggregateBy, buildSeries,
  detectAllOutliers, correlate, looksLikeIdColumn, pickDefaultColumns,
} from '@/shared/lib/dataset.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { buildExportReport } from '@/shared/lib/report-export.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setReportType } from '@/shared/lib/report-types.ts'

let pass = 0, fail = 0
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) { pass++; say(`  ok   ${label}`) }
  else { fail++; say(`FAIL  ${label}\n       got  ${JSON.stringify(actual)}\n       want ${JSON.stringify(expected)}`) }
}
const checkTrue = (label, cond, detail = '') => {
  if (cond) { pass++; say(`  ok   ${label}${detail ? ` → ${detail}` : ''}`) }
  else { fail++; say(`FAIL  ${label}${detail ? ` → ${detail}` : ''}`) }
}
const checkNear = (label, actual, expected, tol = 1e-4) => {
  const ok = Math.abs(actual - expected) <= tol
  if (ok) { pass++; say(`  ok   ${label} → ${actual}`) }
  else { fail++; say(`FAIL  ${label}\n       got  ${actual}\n       want ${expected} (±${tol})`) }
}

/* localStorage（storage 走 window.localStorage） */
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

const DIR = 'tests/sample'
const readCsv = (name) => {
  const table = parseDelimited(fs.readFileSync(`${DIR}/${name}`, 'utf8'))
  return {
    id: name, name, importedAt: Date.now(), categoryId: '',
    columns: table.columns, rows: table.rows, columnTypes: inferTypes(table.rows, table.columns.length),
    delimiter: table.delimiter, truncated: false,
  }
}

/* 通用不变量：任何数据集都必须成立 */
function invariants(label, dataset) {
  const stats = summarize(dataset)
  check(`${label}：每列都有统计`, stats.length, dataset.columns.length)
  checkTrue(`${label}：count + missing = 行数`, stats.every((s) => s.count + s.missing === dataset.rows.length),
    stats.filter((s) => s.count + s.missing !== dataset.rows.length).map((s) => s.name).join(','))
  const quality = analyzeQuality(dataset)
  checkTrue(`${label}：空值率在 0~1`, quality.emptyRate >= 0 && quality.emptyRate <= 1)
  checkTrue(`${label}：重复行数不超总行数`, quality.duplicateRows <= dataset.rows.length)
  const score = scoreQuality(dataset)
  checkTrue(`${label}：两维分在 0~100`, score.dimensions.every((d) => d.value >= 0 && d.value <= 100) && score.average >= 0 && score.average <= 100)
  checkTrue(`${label}：综合分 = 两维均值`, Math.abs(score.average - (score.dimensions[0].value + score.dimensions[1].value) / 2) < 0.05,
    `${score.average}`)
  const corr = correlate(dataset)
  checkTrue(`${label}：相关系数在 [-1,1]`, corr.every((c) => c.r >= -1 && c.r <= 1))
  checkTrue(`${label}：相关性按 |r| 降序`, corr.every((c, i, arr) => i === 0 || Math.abs(arr[i - 1].r) >= Math.abs(c.r)))
  const outliers = detectAllOutliers(dataset)
  checkTrue(`${label}：异常值都带上界判定`, outliers.every((o) => o.outliers.every((i) => i.bound === 'high' || i.bound === 'low')))
  const defaults = pickDefaultColumns(dataset)
  checkTrue(`${label}：默认数值列不是索引列`, !looksLikeIdColumn(dataset.columns[defaults.value]),
    dataset.columns[defaults.value])
  const brief = buildDatasetBrief(dataset)
  checkTrue(`${label}：AI 摘要含首列列名`, brief.includes(dataset.columns[0].slice(0, 4)) || dataset.columns[0] === '')
  /* 首列是 ID / 索引列时，摘要里它必须被压缩成一行（不给详细统计） */
  if (looksLikeIdColumn(dataset.columns[0])) {
    checkTrue(`${label}：ID 列（${dataset.columns[0]}）在摘要里被压缩`,
      brief.includes(`- ${dataset.columns[0]}（`) && brief.includes('标识列，略过统计') &&
        !brief.match(new RegExp(`- ${dataset.columns[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}（[^）]*）：有效样本`)),
      brief.split('\n').find((l) => l.startsWith(`- ${dataset.columns[0]}`)) ?? '未出现')
  }
  // 上限 14000：brief 新增第二指标分组 / 年度汇总 / 维度交叉，后又加双指标派生段（各组利润率）
  checkTrue(`${label}：AI 摘要不超 14000 字`, brief.length < 14000, `${brief.length} 字`)
  const md = buildExportReport({ dataset, projectName: '回归' })
  checkTrue(`${label}：导出四节齐全（无 AI 洞察时不出该节）`,
    ['## 数据质量', '## 列统计', '## 异常检测', '## 相关性'].every((s) => md.includes(s)) && !md.includes('## AI 洞察'))
  const withInsight = buildExportReport({ dataset, insight: '## 总体概览\n结论。', projectName: '回归',
    conversation: [{ role: 'user', content: '为什么？' }, { role: 'assistant', content: '因为。' }] })
  checkTrue(`${label}：有洞察与追问时六节齐全`,
    ['## 数据质量', '## 列统计', '## 异常检测', '## 相关性', '## AI 洞察', '## 追问记录'].every((s) => withInsight.includes(s)))
}

/* ========================================================================== */
say('\n[1] 真实数据集 × 8（统计与 Python 基准交叉验证）')

/* --- 1.1 Superstore（9994 行，脏值 / 列名空格 / 空列名） --- */
{
  const d = readCsv('superstore.csv')
  check('1.1 规模', [d.rows.length, d.columns.length], [9994, 21])
  const stats = summarize(d)
  checkNear('1.1 Sales 均值', stats[17].mean, 229.858022, 1e-4)
  checkNear('1.1 Sales 合计', stats[17].sum, 2297201.07, 1e-2)
  checkNear('1.1 Sales 中位数', stats[17].median, 54.49, 1e-6)
  check('1.1 Profit 脏值按缺失', [stats[20].count, stats[20].missing], [9929, 65])
  checkNear('1.1 West 销售额', aggregateBy(d, 12, 17, 'sum')[0].value, 725457.93, 1e-2)
  check('1.1 Sales 异常数', detectAllOutliers(d).find((o) => o.column === 'Sales').outliers.length, 1167)
  const corr = correlate(d)
  checkNear('1.1 r(Sales,Profit)', corr.find((c) => [c.a, c.b].sort().join() === ['Profit', 'Sales'].join()).r, 0.484769, 1e-4)
  check('1.1 默认数值列', d.columns[pickDefaultColumns(d).value], 'Sales')
  check('1.1 默认 X 列（日期）', d.columns[pickDefaultColumns(d).x], 'Order Date')
  invariants('1.1 Superstore', d)
}

/* --- 1.2 Titanic（892 行，Age/Cabin 缺失） --- */
{
  const d = readCsv('titanic.csv')
  check('1.2 规模', [d.rows.length, d.columns.length], [891, 12])
  const stats = summarize(d)
  check('1.2 Age 缺失数（真实缺失）', stats[5].missing, 177)
  check('1.2 Cabin 缺失数', stats[10].missing, 687)
  check('1.2 Age 有效样本', stats[5].count, 714)
  checkNear('1.2 Age 均值', stats[5].mean, 29.699118, 1e-4)
  checkNear('1.2 Fare 均值', stats[9].mean, 32.204208, 1e-4)
  checkNear('1.2 Fare 最大值', stats[9].max, 512.3292, 1e-3)
  checkTrue('1.2 完整性维度被缺失拉低（ Cabin 687 个空）', scoreQuality(d).dimensions[0].value < 95,
    `${scoreQuality(d).dimensions[0].value}`)
  checkTrue('1.2 空值最多的列是 Cabin', analyzeQuality(d).worstColumns[0].column === 'Cabin',
    analyzeQuality(d).worstColumns.map((c) => c.column).join('/'))
  checkTrue('1.2 默认分类列不是全唯一的 Name/PassengerId',
    !['Name', 'PassengerId', 'Ticket'].includes(d.columns[pickDefaultColumns(d).category]),
    d.columns[pickDefaultColumns(d).category])
  invariants('1.2 Titanic', d)
}

/* --- 1.3 Iris（151 行，4 数值 + 1 文本） --- */
{
  const d = readCsv('iris.csv')
  check('1.3 规模', [d.rows.length, d.columns.length], [150, 5])
  const stats = summarize(d)
  checkNear('1.3 sepal_length 均值', stats[0].mean, 5.843333, 1e-4)
  checkNear('1.3 petal_width 均值', stats[3].mean, 1.199333, 1e-4)
  check('1.3 三个品种（按花萼长度降序）', aggregateBy(d, 4, 0, 'avg').map((i) => i.label), ['virginica', 'versicolor', 'setosa'])
  checkNear('1.3 setosa 花萼长度均值', aggregateBy(d, 4, 0, 'avg')[2].value, 5.006, 1e-3)
  checkTrue('1.3 三品种占比合计 = 1（按求和聚合）', Math.abs(aggregateBy(d, 4, 0, 'sum').reduce((t, i) => t + i.share, 0) - 1) < 1e-9)
  // avg 模式下 share 无意义（不同量纲的均值不能相加成占比）：数据层用 NaN 明确表达
  checkTrue('1.3 avg 模式占比标记为无意义', aggregateBy(d, 4, 0, 'avg').every((i) => Number.isNaN(i.share)))
  check('1.3 sepal_width 检出 4 个异常（真实数据里的离群株）', detectAllOutliers(d).find((o) => o.column === 'sepal_width')?.outliers.length, 4)
  checkNear('1.3 r(花萼长, 花瓣长)', correlate(d).find((c) => c.a === 'sepal_length' && c.b === 'petal_length').r, 0.871754, 1e-4)
  check('1.3 默认数值列', d.columns[pickDefaultColumns(d).value], 'sepal_length')
  invariants('1.3 Iris', d)
}

/* --- 1.4 AirPassengers（144 行，YYYY-MM 时间序列） --- */
{
  const d = readCsv('airpassengers.csv')
  check('1.4 规模', [d.rows.length, d.columns.length], [144, 2])
  const series = buildSeries(d, 0, 1)
  check('1.4 序列点数', series.length, 144)
  check('1.4 首点', series[0].x, '1949-01')
  check('1.4 末点', series[143].x, '1960-12')
  checkNear('1.4 乘客总量', summarize(d)[1].sum, 40363, 1e-6)
  checkNear('1.4 乘客均值', summarize(d)[1].mean, 280.298611, 1e-4)
  check('1.4 默认 X 列是日期列', d.columns[pickDefaultColumns(d).x], 'Month')
  invariants('1.4 AirPassengers', d)
}

/* --- 1.5 Penguins（345 行，缺失值） --- */
{
  const d = readCsv('penguins.csv')
  check('1.5 规模', [d.rows.length, d.columns.length], [344, 7])
  const stats = summarize(d)
  check('1.5 body_mass 缺失 2 个', stats[5].missing, 2)
  check('1.5 sex 缺失 11 个', stats[6].missing, 11)
  checkNear('1.5 body_mass 均值', stats[5].mean, 4201.754386, 1e-4)
  check('1.5 三个岛', aggregateBy(d, 1, 5, 'avg').map((i) => i.label).sort(), ['Biscoe', 'Dream', 'Torgersen'])
  checkTrue('1.5 Gentoo 最重', aggregateBy(d, 0, 5, 'avg')[0].label === 'Gentoo',
    `${aggregateBy(d, 0, 5, 'avg')[0].label}`)
  invariants('1.5 Penguins', d)
}

/* --- 1.6 Tips（245 行，引号包裹文本） --- */
{
  const d = readCsv('tips.csv')
  check('1.6 规模', [d.rows.length, d.columns.length], [244, 7])
  const stats = summarize(d)
  checkNear('1.6 total_bill 均值', stats[0].mean, 19.785943, 1e-4)
  checkNear('1.6 tip 合计', stats[1].sum, 731.58, 1e-2)
  check('1.6 性别两值', aggregateBy(d, 2, 0, 'avg').map((i) => i.label).sort(), ['Female', 'Male'])
  checkTrue('1.6 引号被正确剥掉', d.rows.every((r) => !r[2].includes('"')))
  invariants('1.6 Tips', d)
}

/* --- 1.7 Company/Salary（6285 行，美式日期 + 多分类列） --- */
{
  const d = readCsv('salary.csv')
  check('1.7 规模', [d.rows.length, d.columns.length], [6284, 7])
  const stats = summarize(d)
  check('1.7 EmployeeID 判数值（索引列）', d.columnTypes[0], 'number')
  check('1.7 默认数值列跳过 EmployeeID', d.columns[pickDefaultColumns(d).value], 'age')
  check('1.7 默认 X 列是日期列', d.columns[pickDefaultColumns(d).x], 'birthdate_key')
  check('1.7 日期列按文本处理', d.columnTypes[1], 'text')
  checkNear('1.7 age 均值', stats[2].mean, 45.783418, 1e-4)
  checkTrue('1.7 城市分组合理', aggregateBy(d, 3, 2, 'avg').length > 5,
    `${aggregateBy(d, 3, 2, 'avg').length} 个城市`)
  /* 驼峰 ID 列名：EmployeeID / userId / orderId 都要认出来 */
  checkTrue('1.7b 驼峰 ID 列名识别', ['EmployeeID', 'userId', 'orderId', 'ProductID', 'customer_id', 'ORDER-NO', '序号编号'].every((n) => looksLikeIdColumn(n)),
    'EmployeeID/userId/orderId/ProductID/customer_id/ORDER-NO')
  checkTrue('1.7b 中文编号词识别（子串匹配，中文无词边界）', looksLikeIdColumn('员工编号') && looksLikeIdColumn('订单号') && looksLikeIdColumn('商品代码'))
  checkTrue('1.7b 中文业务列不误判', !['销售额', '地区', '月份'].some((n) => looksLikeIdColumn(n)))
  checkTrue('1.7b 业务列名不误判', !['age', 'city_name', 'Sales', 'Region', 'body_mass_g', 'total_bill'].some((n) => looksLikeIdColumn(n)))
  invariants('1.7 Company', d)
}

/* --- 1.8 中文 GDP（31 行，中文列名与维度值） --- */
{
  const d = readCsv('china_gdp.csv')
  check('1.8 规模', [d.rows.length, d.columns.length], [31, 6])
  check('1.8 中文列名原样保留', d.columns[1], '省市')
  check('1.8 中文维度值原样保留', d.rows[0][1], '广东')
  const stats = summarize(d)
  checkNear('1.8 GDP 合计（万亿元）', stats[2].sum / 10000, 134.0282, 1e-3)
  checkNear('1.8 广东 GDP', stats[2].max, 141633.81, 1e-6)
  checkNear('1.8 西藏 GDP', stats[2].min, 2764.94, 1e-6)
  checkNear('1.8 名义增速均值', stats[3].mean, 4.308065, 1e-4)
  checkNear('1.8 实际增速均值', stats[4].mean, 4.951613, 1e-4)
  checkTrue('1.8 名义增速为负的省份（山西）', stats[3].count === 31 && Math.abs(stats[3].min + 2.14) < 1e-6, `${stats[3].min}`)
  checkTrue('1.8 序号列识别为索引列', looksLikeIdColumn(d.columns[0]), d.columns[0])
  check('1.8 默认分类列是省市', d.columns[pickDefaultColumns(d).category], '省市')
  const brief = buildDatasetBrief(d)
  checkTrue('1.8 AI 摘要含中文列名', brief.includes('省市') && brief.includes('广东'))
  const md = buildExportReport({ dataset: d, projectName: '全国 GDP' })
  checkTrue('1.8 导出含中文内容', md.includes('广东') && md.includes('省市'))
  invariants('1.8 中文 GDP', d)
}

/* ========================================================================== */
say('\n[2] 多格式解析（同一份真实数据，五种容器）')
{
  const csvTable = parseDelimited(fs.readFileSync(`${DIR}/iris.csv`, 'utf8'))
  const expected = { columns: csvTable.columns, rowCount: csvTable.rows.length, first: csvTable.rows[0] }

  const tsv = parseDelimited(fs.readFileSync(`${DIR}/iris.tsv`, 'utf8'))
  check('2.1 TSV 分隔符探测', tsv.delimiter, '\t')
  check('2.2 TSV 列与行一致', [tsv.columns, tsv.rows.length, tsv.rows[0]], [expected.columns, expected.rowCount, expected.first])

  const semi = parseDelimited(fs.readFileSync(`${DIR}/iris.semicolon.csv`, 'utf8'))
  check('2.3 分号分隔符探测', semi.delimiter, ';')
  check('2.4 分号解析一致', [semi.columns, semi.rows.length, semi.rows[0]], [expected.columns, expected.rowCount, expected.first])

  const jsonText = fs.readFileSync(`${DIR}/iris.json`, 'utf8')
  check('2.5 JSON 探测器识别', detectPasteKind(jsonText), 'json')
  const fromJson = parseJsonTable(jsonText)
  check('2.6 JSON 解析出同样的表', [fromJson.columns, fromJson.rows.length, fromJson.rows[0]],
    [expected.columns, expected.rowCount, expected.first])

  const mdText = fs.readFileSync(`${DIR}/iris.md`, 'utf8')
  check('2.7 Markdown 探测器识别', detectPasteKind(mdText), 'markdown')
  const fromMd = parseMarkdownTable(mdText)
  check('2.8 Markdown 解析出同样的表', [fromMd.columns, fromMd.rows.length, fromMd.rows[0]],
    [expected.columns, expected.rowCount, expected.first])

  const htmlText = fs.readFileSync(`${DIR}/iris.html`, 'utf8')
  check('2.9 HTML 探测器识别', detectPasteKind(htmlText), 'html')
  const fromHtml = parseHtmlTable(htmlText)
  check('2.10 HTML 解析出同样的表', [fromHtml.columns, fromHtml.rows.length, fromHtml.rows[0]],
    [expected.columns, expected.rowCount, expected.first])

  // DataPage 实际入口 parsePasted：JSON / Markdown / HTML 直接分流解析
  for (const [name, text] of [['json', jsonText], ['markdown', mdText], ['html', htmlText]]) {
    const t = parsePasted(text)
    check(`2.12 parsePasted(${name}) 一致`, [t.columns, t.rows.length, t.rows[0]],
      [expected.columns, expected.rowCount, expected.first])
  }
  // CSV 分支按设计抛哨兵（引号 / 分隔符探测在 csv.ts，调用方收到哨兵后转交）
  let sentinel = ''
  try { parsePasted(fs.readFileSync(`${DIR}/iris.csv`, 'utf8')) } catch (error) { sentinel = error.message }
  check('2.13 CSV 分支抛哨兵交由 parseDelimited', sentinel, '__csv__')

  // 五种格式的类型推断也必须一致
  const variants = { csv: csvTable, tsv, semi, json: fromJson, markdown: fromMd, html: fromHtml }
  for (const [name, table] of Object.entries(variants)) {
    check(`2.11 ${name} 类型推断一致`, inferTypes(table.rows, table.columns.length), csvTable.columnTypes)
  }
}

/* ========================================================================== */
say('\n[3] 边界样本')
{
  /* 超 10000 行 → 截断并标记 */
  const raw = fs.readFileSync(`${DIR}/overflow.csv`, 'utf8')
  const table = parseDelimited(raw)
  check('3.1 超限行数被截到 MAX_ROWS', table.rows.length, MAX_ROWS)
  check('3.2 MAX_ROWS 是 10000', MAX_ROWS, 10000)
  const truncated = { ...readCsv('superstore.csv'), truncated: true, rows: table.rows, columns: table.columns }
  invariants('3.3 截断后', truncated)

  /* 大量重复行 → 唯一性掉分 */
  const dup = readCsv('duplicates.csv')
  check('3.4 重复行被数出来', analyzeQuality(dup).duplicateRows, 297)
  checkTrue('3.5 唯一性维度明显掉分', scoreQuality(dup).dimensions[1].value < 10,
    `${scoreQuality(dup).dimensions[1].value}`)
  checkTrue('3.6 完整性不受影响', scoreQuality(dup).dimensions[0].value === 100)

  /* 大量缺失 → 完整性掉分 */
  const miss = readCsv('missing.csv')
  const missScore = scoreQuality(miss)
  checkTrue('3.7 完整性维度掉分', missScore.dimensions[0].value < 80, `${missScore.dimensions[0].value}`)
  checkTrue('3.9 空值最多的列被点名', analyzeQuality(miss).worstColumns.length > 0,
    analyzeQuality(miss).worstColumns.map((c) => `${c.column} ${(c.emptyRate * 100).toFixed(0)}%`).join(' '))

  /* 全文本 / 全数值 / 单列 / 单行 / 空单元格 */
  const alltext = readCsv('alltext.csv')
  check('3.10 全文本无数值列', alltext.columnTypes, ['text', 'text', 'text'])
  checkTrue('3.11 全文本给高频值', (summarize(alltext)[1].topValues?.length ?? 0) > 0)
  check('3.12 全文本无相关性可算', correlate(alltext).length, 0)
  check('3.13 全文本无异常可检', detectAllOutliers(alltext).length, 0)
  check('3.14 全文本默认列不崩', alltext.columns[pickDefaultColumns(alltext).value], '姓名')

  const allnum = readCsv('allnum.csv')
  check('3.15 全数值无文本列', allnum.columnTypes, ['number', 'number', 'number'])
  check('3.16 全数值相关性 3 对', correlate(allnum).length, 3)
// 全数值表没有文本维度，兜底会找一个基数合适的数值列。
  // 但**不能是主数值列自己**（按指标自己分组，每组一行，聚合等于原值）——
  // 实测单列数据因此产出「按『值』分组」这种空章节。所以这里不断言具体是哪一列，
  // 只断言「有一个可用维度且它不是主指标列」。
  const allnumDefaults = pickDefaultColumns(allnum)
  checkTrue('3.17 全数值有默认分类列且不是主指标列',
    allnumDefaults.category >= 0 && allnumDefaults.category !== allnumDefaults.value,
    `category=${allnum.columns[allnumDefaults.category]} value=${allnum.columns[allnumDefaults.value]}`)

  const single = readCsv('single_col.csv')
  check('3.18 单列不崩', [single.columns.length, single.rows.length], [1, 3])
  check('3.19 单列无相关性', correlate(single).length, 0)
  invariants('3.20 单列', single)

  const oneRow = readCsv('single_row.csv')
  check('3.21 单行不崩', oneRow.rows.length, 1)
  checkTrue('3.22 单行 IQR 不出结论（样本 < 4）', detectAllOutliers(oneRow).length === 0)
  invariants('3.23 单行', oneRow)

  const emptyCells = readCsv('empty_cells.csv')
  check('3.24 空单元格占比（3 空 / 9 格）', analyzeQuality(emptyCells).emptyRate, 3 / 9)
  checkTrue('3.25 空值列被点名', analyzeQuality(emptyCells).worstColumns.length >= 2,
    analyzeQuality(emptyCells).worstColumns.map((c) => c.column).join('/'))

  const wide = readCsv('wide.csv')
  check('3.26 宽表 120 列', [wide.columns.length, wide.rows.length], [120, 200])
  check('3.27 宽表相关性对数 = C(120,2)', correlate(wide).length, 7140)
  /* 宽表保护：120 列不能逐列灌进 prompt */
  const wideBrief = buildDatasetBrief(wide)
  checkTrue('3.28 宽表摘要被截到上限内', wideBrief.length < 8000, `${wideBrief.length} 字`)
  checkTrue('3.28 宽表摘要说明略过了多少列', wideBrief.includes('略过'), wideBrief.match(/（共 \d+ 列[^）]*）/)?.[0])
  checkTrue('3.28 宽表样本与列清单同步收窄', wideBrief.split('```')[1].split('\n')[0].split(',').length < 40,
    `样本 ${wideBrief.split('```')[1].split('\n')[0].split(',').length} 列`)
  /* ID 列优先被略过：把宽表前几列改成 ID 名 */
  const wideWithIds = { ...wide, columns: wide.columns.map((c, i) => (i < 30 ? `ID_${i}` : c)) }
  const idBrief = buildDatasetBrief(wideWithIds)
  checkTrue('3.28 ID 列被优先略过', !idBrief.split('列清单：')[1].split('前 ')[0].includes('ID_0'), 'ID_0 不在清单里')
  invariants('3.29 宽表', wide)

  const quoted = readCsv('quoted.csv')
  check('3.29 引号内逗号保留', quoted.rows[0][0], '笔记本, 13 寸')
  check('3.30 双引号转义还原', quoted.rows[0][1], '含"三年"保修')
  check('3.31 引号内换行保留', quoted.rows[1][1], '支持\n多行备注')
  check('3.32 数值列在引号外仍判数值', quoted.columnTypes[2], 'number')
  invariants('3.33 引号转义', quoted)
}

/* ========================================================================== */
say('\n[4] 跨数据集一致性（同一函数、不同输入）')
{
  const files = ['superstore.csv', 'titanic.csv', 'iris.csv', 'airpassengers.csv', 'penguins.csv',
    'tips.csv', 'salary.csv', 'china_gdp.csv', 'exercise.csv', 'planets.csv']
  const summaries = files.map((f) => {
    const d = readCsv(f)
    const q = analyzeQuality(d)
    const s = scoreQuality(d)
    return {
      file: f, rows: q.rows, cols: q.columns,
      numeric: q.numericColumns, text: q.textColumns,
      score: s.average, empty: q.emptyRate, dup: q.duplicateRows,
    }
  })
  for (const s of summaries) {
    checkTrue(`4 ${s.file}：规模自洽`, s.rows > 0 && s.cols > 0 && s.numeric + s.text === s.cols,
      `${s.rows}×${s.cols}（数值 ${s.numeric}/文本 ${s.text}）分 ${s.score}`)
  }
  checkTrue('4 全部样本都跑通', summaries.length === 10, `${summaries.length} 份`)
  const irisScore = summaries.find((s) => s.file === 'iris.csv').score
  const titanicScore = summaries.find((s) => s.file === 'titanic.csv').score
  checkTrue('4 无缺失数据（iris/china_gdp）接近满分，缺数据（titanic/planets）明显扣分',
    irisScore >= 99 && titanicScore < 97 && summaries.find((s) => s.file === 'planets.csv').score < 95,
    `iris ${irisScore}（1 行完全重复） / titanic ${titanicScore} / planets ${summaries.find((s) => s.file === 'planets.csv').score}`)
}

/* 行业 × 类型 × 风格：三维组合都能稳定注入（不报错、体量一致） */
say('\n[5] 行业 × 类型 × 风格 × 全样本')
{
  const industries = ['general', 'ecommerce', 'finance', 'education', 'medical']
  const types = ['standard', 'bulletin', 'anomaly', 'quality']
  const styles = ['professional', 'concise', 'detective', 'friendly']
  const d = readCsv('superstore.csv')
  let n = 0
  for (const ind of industries) {
    for (const ty of types) {
      for (const st of styles) {
        setIndustry(ind)
        setReportType(ty)
        setReportStyle(st)
        const brief = buildDatasetBrief(d)
        // 上限与 BRIEF_BUDGET_MAX（15,000）对齐。此前这里写 14,000，
        // 是上一轮把 BRIEF_BUDGET_MAX 从 14,000 调到 15,000 时漏同步的那条
        //（与 budget-entry 同源）：general×anomaly×professional 下 superstore
        // 实测 14,259 就假失败了。下限 500：比这更短讲不出多维度结论。
        // 若再次失败，先查是不是又有预算外新段——修法是让新段从存量层
        // 拿额度，不是上调这条线。
        checkTrue(`5 ${ind}×${ty}×${st} 摘要稳定`, brief.length > 500 && brief.length < 15100)
        n += 1
      }
    }
  }
  checkTrue('5 覆盖 80 种三维组合', n === 80, String(n))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
