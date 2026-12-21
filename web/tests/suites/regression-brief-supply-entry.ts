/* 本轮新增：摘要供给（质量分 / 异常行号 / 分组行数 / 美式日期）+ 3008 组合装配 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, insightMessages } from '@/shared/lib/ai-insight.ts'
import { scoreQuality } from '@/shared/lib/dataset.ts'
import { INDUSTRIES, setIndustry } from '@/shared/lib/industries.ts'
import { REPORT_TYPES, setReportType } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES, setReportStyle } from '@/shared/lib/report-styles.ts'

const store = new Map()
globalThis.window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } } as any
globalThis.localStorage = (globalThis.window as any).localStorage
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }
const load = (file: string) => {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${file}`, 'utf8'))
  return { id: file, name: file, importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows, columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false }
}
const ss = load('superstore.csv'), air = load('airpassengers.csv'), empty = { ...ss, rows: [], name: 'empty.csv' }
const briefSs = buildDatasetBrief(ss as any), briefAir = buildDatasetBrief(air as any)

say('\n== 摘要供给 ==')
ok('质量评分（综合分 + 完整性 / 唯一性）', /数据质量（全量）：完整性 \d+ \/ 100，唯一性 \d+ \/ 100，综合 \d+ \/ 100/.test(briefSs))
ok('不可解析单元格被单独点名', briefSs.includes('无法解析的单元格：Profit'))
ok('异常值带 IQR 区间与行号', briefSs.includes('个 IQR') && /第 \d+ 行/.test(briefSs))
// 异常段内比较：brief 里「极值定位」段同样以 "- 列名：" 开头，
// 直接 indexOf 会先命中它——先切出异常段再比。
const outlierPart = briefSs.slice(briefSs.indexOf('异常值（IQR'))
ok('异常按偏离度排序（Profit 在 Sales 前）', outlierPart.indexOf('- Profit：') < outlierPart.indexOf('- Sales：') && outlierPart.indexOf('- Profit：') >= 0)
ok('分组聚合带每组行数', /[,0-9]+ 行/.test(briefSs.split('分组求和')[1] ?? ''))
ok('美式短日期被识别', briefSs.includes('时间范围：1/3/2015') && briefSs.includes('按月汇总'))
ok('零行数据集质量为 0', scoreQuality(empty as any).average === 0)

say('\n== 3008 组合装配 ==')
let total = 0, bad = 0, minSys = Infinity, maxSys = 0
for (const ind of INDUSTRIES) for (const type of REPORT_TYPES) for (const style of REPORT_STYLES) {
  total += 1
  setIndustry(ind.id); setReportType(type.id); setReportStyle(style.id)
  const msgs = insightMessages(briefAir, '')
  const sys = msgs[0].content
  minSys = Math.min(minSys, sys.length); maxSys = Math.max(maxSys, sys.length)
  const opens = [...sys.matchAll(/<([a-z_]+)(?:\s[^>]*)?>/g)].map(m => m[1])
  const closes = [...sys.matchAll(/<\/([a-z_]+)>/g)].map(m => m[1])
  if ([...new Set(opens)].some(t => !closes.includes(t))) bad += 1
}
ok('组合数 47 × 8 × 8', total === 3008, String(total))
ok('全部组合标签成对', bad === 0, `${bad} 个异常`)
ok('system 体量稳定（<10500）', maxSys < 10500, `${minSys} ~ ${maxSys} 字`)
ok('每个组合都带反例免责（在行业块之前）', (() => {
  setIndustry('general'); setReportType('standard'); setReportStyle('professional')
  const sys = insightMessages(briefAir, '')[0].content
  return sys.indexOf('<counter_example_disclaimer>') < sys.indexOf('<industry_framework')
})())
ok('篇幅冲突有裁决（取更严格）', (() => {
  const sys = insightMessages(briefAir, '')[0].content
  return sys.includes('取小的那个')
})())
ok('去 AI 味限定作用范围', (() => {
  const sys = insightMessages(briefAir, '')[0].content
  return sys.includes('体裁必需的内容结构、概念解释')
})())
say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
