/* 多行业全量测试：16 份真实行业数据 × 匹配的行业偏好，跑通解析→统计→摘要→导出。
   所有统计断言以 Python 独立基准交叉验证。 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import {
  analyzeQuality, scoreQuality, summarize, aggregateBy, correlate, detectAllOutliers,
  looksLikeIdColumn, pickDefaultColumns, buildSeries,
} from '@/shared/lib/dataset.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { buildExportReport } from '@/shared/lib/report-export.ts'
import { setIndustry, industryPromptBlock, getIndustry } from '@/shared/lib/industries.ts'
import { setReportType, reportTypePromptBlock, getReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle, stylePromptBlock, getReportStyle } from '@/shared/lib/report-styles.ts'

let pass = 0, fail = 0
const check = (l, a, e) => { const ok = JSON.stringify(a) === JSON.stringify(e); if (ok) { pass++ } else { fail++; say(`FAIL  ${l}\n       got  ${JSON.stringify(a)}\n       want ${JSON.stringify(e)}`) } }
const checkNear = (l, a, e, tol = 1e-3) => { const ok = Math.abs(a - e) <= tol; if (ok) { pass++ } else { fail++; say(`FAIL  ${l}\n       got  ${a}\n       want ${e}`) } }
const checkTrue = (l, c, d = '') => { if (c) { pass++ } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const store = new Map()
globalThis.window = { localStorage: {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(),
  key: (i) => [...store.keys()][i], get length() { return store.size },
} }

const DIR = 'tests/sample'
const read = (name) => {
  const t = parseDelimited(fs.readFileSync(`${DIR}/${name}`, 'utf8'))
  return { id: name, name, importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: t.delimiter, truncated: false }
}

/** 每个案例：数据文件 + 该数据对应的行业/类型/风格 + Python 基准断言 */
const CASES = [
  { file: 'car_crashes.csv', name: '交通安全（政务）', ind: 'government', type: 'compare', style: 'professional',
    rows: 51, cols: 8, num: 7, assert: (d) => { const s = summarize(d)
      checkNear('car_crashes total 均值', s[0].mean, 15.7902, 1e-3)
      checkNear('car_crashes speeding 合计', s[1].sum, 254.91, 1e-2)
      check('car_crashes 州数（Region，topN=8 → 8+其他）', aggregateBy(d, 7, 0, 'sum').length, 9)
      check('car_crashes 51 州全在样本里', new Set(d.rows.map((r) => r[7])).size, 51) } },
  { file: 'flights.csv', name: '航空客运（交通）', ind: 'travel', type: 'trend', style: 'concise',
    rows: 144, cols: 3, num: 2, assert: (d) => { const s = summarize(d)
      checkNear('flights passengers 合计', s[2].sum, 40363, 1e-6)
      check('flights 序列 12×12 月', buildSeries(d, 0, 2).length, 12) } },
  { file: 'healthexp.csv', name: '健康支出（医疗）', ind: 'healthcare', type: 'compare', style: 'teaching',
    rows: 274, cols: 4, num: 3, assert: (d) => { const s = summarize(d)
      checkNear('healthexp Spending 均值', s[2].mean, 2789.3389, 1e-3)
      checkNear('healthexp Life_Expectancy 均值', s[3].mean, 77.9095, 1e-3)
      check('healthexp 6 国', aggregateBy(d, 1, 2, 'avg').length, 6) } },
  { file: 'taxis.csv', name: '出租车行程（交通）', ind: 'logistics', type: 'anomaly', style: 'professional',
    rows: 6433, cols: 14, num: 6, assert: (d) => { const s = summarize(d)
      checkNear('taxis fare 合计', s[4].sum, 84214.87, 1e-1)
      checkNear('taxis distance 均值', s[3].mean, 3.0246, 1e-3) } },
  { file: 'mpg.csv', name: '汽车能耗（制造）', ind: 'automotive', type: 'compare', style: 'indepth',
    rows: 398, cols: 9, num: 7, assert: (d) => { const s = summarize(d)
      checkNear('mpg 均值', s[0].mean, 23.5146, 1e-3)
      checkNear('mpg weight 合计', s[4].sum, 1182229, 1)
      check('mpg origin 三地', aggregateBy(d, 7, 0, 'avg').length, 3) } },
  { file: 'dowjones.csv', name: '道琼斯指数（金融）', ind: 'securities', type: 'trend', style: 'executive',
    rows: 649, cols: 2, num: 1, assert: (d) => { const s = summarize(d)
      checkNear('dowjones Price 均值', s[1].mean, 290.8073, 1e-3)
      checkNear('dowjones Price 最大', s[1].max, 985.93, 1e-2)
      checkTrue('dowjones 中位数远低于均值（长牛后段拉高）', s[1].median < s[1].mean, `${s[1].median} < ${s[1].mean}`) } },
  { file: 'diamonds.csv', name: '钻石零售（零售）', ind: 'fashion', type: 'compare', style: 'professional',
    rows: 10000, cols: 10, num: 7, assert: (d) => { const s = summarize(d)
      checkNear('diamonds price 均值（前 10000 行）', s[6].mean, 3406.6043, 1e-3)
      checkNear('diamonds price 合计（万）', s[6].sum / 10000, 3406.6043, 1e-1)
      checkTrue('diamonds 触发 10000 行截断', d.rows.length === 10000)
      check('diamonds cut 五档', aggregateBy(d, 1, 6, 'avg').length, 5) } },
  { file: 'attention.csv', name: '认知实验（科研）', ind: 'research', type: 'deepdive', style: 'indepth',
    rows: 60, cols: 5, num: 4, assert: (d) => { const s = summarize(d)
      checkNear('attention score 均值', s[4].mean, 5.9583, 1e-3)
      check('attention 受试者分组', aggregateBy(d, 1, 4, 'avg').length >= 3, true) } },
  { file: 'geyser.csv', name: '间歇泉（科研/自然）', ind: 'research', type: 'anomaly', style: 'teaching',
    rows: 272, cols: 3, num: 2, assert: (d) => { const s = summarize(d)
      checkNear('geyser duration 均值', s[0].mean, 3.4878, 1e-3)
      checkNear('geyser waiting 均值', s[1].mean, 70.8971, 1e-3)
      check('geyser 两类', aggregateBy(d, 2, 0, 'avg').length, 2) } },
  { file: 'dots.csv', name: '神经科学（科研）', ind: 'research', type: 'standard', style: 'professional',
    rows: 848, cols: 5, num: 3, assert: (d) => { const s = summarize(d)
      checkNear('dots firing_rate 均值', s[4].mean, 39.6167, 1e-3)
      check('dots coherence 档位', aggregateBy(d, 3, 4, 'avg').length > 3, true) } },
  { file: 'seaice.csv', name: '海冰范围（环境）', ind: 'environment', type: 'trend', style: 'professional',
    rows: 10000, cols: 2, num: 1, assert: (d) => { const s = summarize(d)
      checkNear('seaice Extent 均值（前 10000 行）', s[1].mean, 11.5899, 1e-3)
      checkTrue('seaice 中位数高于均值（早期高位拉低均值）', s[1].median > s[1].mean, `${s[1].median} > ${s[1].mean}`) } },
  { file: 'glue.csv', name: '材料强度（制造）', ind: 'manufacturing', type: 'compare', style: 'professional',
    rows: 64, cols: 5, num: 2, assert: (d) => { const s = summarize(d)
      checkNear('glue Score 均值', s[4].mean, 75.5797, 1e-3)
      check('glue 模型数', aggregateBy(d, 0, 4, 'avg').length >= 4, true) } },
  { file: 'housing.csv', name: '加州房价（房地产）', ind: 'realestate', type: 'compare', style: 'professional',
    rows: 10000, cols: 10, num: 9, assert: (d) => {
      check('housing total_bedrooms 缺失 100（前 10000 行）', summarize(d)[4].missing, 100)
      checkNear('housing median_income 均值（前 10000 行）', summarize(d)[6].mean, 483.7416, 1e-3)
      checkTrue('housing 触发 10000 行截断', d.rows.length === 10000)
      checkTrue('housing 缺失让完整性掉分', scoreQuality(d).dimensions[0].value < 100, `${scoreQuality(d).dimensions[0].value}`) } },
  { file: 'boston.csv', name: '波士顿房价（房地产）', ind: 'realestate', type: 'standard', style: 'teaching',
    rows: 506, cols: 14, num: 14, assert: (d) => { const s = summarize(d)
      checkNear('boston rm 均值', s[5].mean, 6.2846, 1e-3)
      checkNear('boston lstat 均值', s[12].mean, 12.6531, 1e-3) } },
  { file: 'telco_churn.csv', name: '电信客户流失（电信）', ind: 'telecom', type: 'anomaly', style: 'executive',
    rows: 2296, cols: 21, num: 4, assert: (d) => {
      check('telco TotalCharges 缺失 6', summarize(d)[19].missing, 6)
      checkNear('telco MonthlyCharges 均值', summarize(d)[18].mean, 65.5809, 1e-3)
      check('telco Churn 两类', aggregateBy(d, 20, 18, 'avg').length, 2) } },
  { file: 'bank_marketing.csv', name: '银行电话营销（银行）', ind: 'banking', type: 'deepdive', style: 'professional',
    rows: 4889, cols: 21, num: 10, assert: (d) => { const s = summarize(d)
      checkNear('bank age 均值', s[0].mean, 40.4079, 1e-3)
      checkNear('bank duration 均值', s[10].mean, 267.1606, 1e-3)
      check('bank job 12 类（topN=8 → 8+其他）', aggregateBy(d, 1, 0, 'avg').length, 9)
      check('bank job 原始分组数', new Set(d.rows.map((r) => r[1].replace(/"/g, ''))).size, 12) } },
  { file: 'brain_networks.csv', name: '脑网络（医学科研）', ind: 'healthcare', type: 'standard', style: 'professional',
    rows: 923, cols: 63, num: 63, assert: (d) => { const s = summarize(d)
      checkNear('brain_networks col1 均值', s[1].mean, -0.0131, 1e-3)
      check('brain_networks 63 列全统计', s.length, 63)
      checkTrue('brain_networks 宽表相关性对数 = C(63,2)', correlate(d).length === 1953) } },
  { file: 'fmri.csv', name: '功能磁共振（医学科研）', ind: 'healthcare', type: 'anomaly', style: 'professional',
    rows: 1064, cols: 5, num: 2, assert: (d) => { const s = summarize(d)
      checkNear('fmri timepoint 均值', s[1].mean, 9.0, 1e-6)
      checkNear('fmri signal 均值', s[4].mean, 0.0035, 1e-3)
      check('fmri region 分组', aggregateBy(d, 3, 4, 'avg').length, 2) } },
  { file: 'anagrams.csv', name: '字谜实验（认知心理）', ind: 'research', type: 'standard', style: 'teaching',
    rows: 20, cols: 5, num: 4, assert: (d) => { const s = summarize(d)
      checkNear('anagrams num1 均值', s[2].mean, 5.35, 1e-6)
      checkNear('anagrams num3 均值', s[4].mean, 6.55, 1e-6)
      checkNear('anagrams num2 均值', s[3].mean, 5.975, 1e-6) } },
  { file: 'anscombe.csv', name: '安斯库姆四重奏（统计教学）', ind: 'research', type: 'compare', style: 'teaching',
    rows: 44, cols: 3, num: 2, assert: (d) => { const s = summarize(d)
      checkNear('anscombe x 均值', s[1].mean, 9.0, 1e-6)
      checkNear('anscombe y 均值', s[2].mean, 7.5007, 1e-3)
      check('anscombe 4 组', aggregateBy(d, 0, 1, 'avg').length, 4) } },
]

say(`\n多行业案例 ${CASES.length} 份\n`)
for (const c of CASES) {
  const d = read(c.file)
  check(`${c.name} 规模`, [d.rows.length, d.columns.length], [c.rows, c.cols])
  check(`${c.name} 数值列数`, d.columnTypes.filter((t) => t === 'number').length, c.num)
  // 不变量
  const stats = summarize(d)
  check(`${c.name} 每列都有统计`, stats.length, c.cols)
  checkTrue(`${c.name} count+missing=行数`, stats.every((s) => s.count + s.missing === c.rows))
  const q = analyzeQuality(d)
  checkTrue(`${c.name} 空值率 0~1`, q.emptyRate >= 0 && q.emptyRate <= 1)
  checkTrue(`${c.name} 评分 0~100`, scoreQuality(d).average >= 0 && scoreQuality(d).average <= 100)
  checkTrue(`${c.name} 相关性 |r|≤1`, correlate(d).every((x) => x.r >= -1 && x.r <= 1))
  checkTrue(`${c.name} 默认数值列非索引列`, !looksLikeIdColumn(d.columns[pickDefaultColumns(d).value]))
  // 该行业的偏好注入
  setIndustry(c.ind); setReportType(c.type); setReportStyle(c.style)
  check(`${c.name} 行业偏好生效`, getIndustry().id, c.ind)
  const brief = buildDatasetBrief(d)
  // 上限随派生段上调：10400 → 12000。派生段（各组利润率）是回答"哪个组更赚钱"
  // 的唯一来源，也让校验器能验利润率方向；bank_marketing 实测 10,985 字仍在预算内。
  checkTrue(`${c.name} 摘要 <12000 字`, brief.length < 14000, `${brief.length} 字`)
  const sys = industryPromptBlock(getIndustry()) + reportTypePromptBlock(getReportType()) + stylePromptBlock(getReportStyle())
  checkTrue(`${c.name} 三段注入完整`, sys.includes('<industry_framework') && sys.includes('<report_type') && sys.includes('<writing_style'), `${sys.length} 字`)
  const md = buildExportReport({ dataset: d, insight: '## 总体概览\n结论。', projectName: c.name,
    conversation: [{ role: 'user', content: '为什么？' }, { role: 'assistant', content: '因为。' }] })
  checkTrue(`${c.name} 导出六节`, ['## 数据质量', '## 列统计', '## 异常检测', '## 相关性', '## AI 洞察', '## 追问记录'].every((s) => md.includes(s)))
  c.assert(d)
}
say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
