/* 数字溯源校验器的回归测试 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport, describeVerification } from '@/shared/lib/report-verify.ts'

const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const BRIEF = [
  '数据来源：x.csv',
  '规模：100 行 × 2 列（数值列 1 个，文本列 1 个）',
  '- Sales（数值）：有效样本 100，最小 1，P25 10，中位数 20，P75 30，最大 40，均值 20.25，合计 2,025',
  '- Region（文本）：非空 100，3 个不同值，高频值：A(50)、B(30)、C(20)',
  '按「Region」分组求和（Sales，全量数据）：',
  '- A：1,000（49.4%），50 行',
  '- B：700（34.6%），30 行',
  '- C：325（16.0%），20 行',
  '数据质量（全量）：完整性 100 / 100，唯一性 100 / 100，综合 100 / 100；无空值、无重复行',
].join('\n')

say('\n== 摘要里有的数字：不报 ==')
const clean = 'Sales 合计 2,025 元，中位数 20，A 组占 49.4%（1,000 元），50 行。'
const r1 = verifyReport(clean, BRIEF)
ok('全部命中', r1.unsourced.length === 0 && r1.formula.length === 0 && r1.arithmetic.length === 0, JSON.stringify({u:r1.unsourced.length,f:r1.formula.length,a:r1.arithmetic.length}))

say('\n== 凭空数字：报出来 ==')
const fake = '销售额达到 8,888.8 元，同比增长 156%。'
const r2 = verifyReport(fake, BRIEF)
ok('两个都抓到', r2.unsourced.length === 2, JSON.stringify(r2.unsourced.map(i=>i.value)))

say('\n== 单位换算：万元 vs 元 ==')
const scaled = 'Sales 合计 0.2 万元，A 组 1,000 元。'
const r3 = verifyReport(scaled, BRIEF)
ok('0.2 万元 = 2,000 元能命中', r3.unsourced.length === 0, JSON.stringify(r3.unsourced.map(i=>i.value)))

say('\n== 派生值：有算式不报，没算式报 ==')
// 用 C 组的单行均值：325 ÷ 20 = 16.25，摘要里没有这个数
const withFormula = 'C 组单行均值 16.25 元（算式：325 ÷ 20 = 16.25）。'
const r4 = verifyReport(withFormula, BRIEF)
ok('有算式 → formula 类（待确认）', r4.unsourced.length === 0 && r4.formula.length >= 1, JSON.stringify({u:r4.unsourced.length,f:r4.formula.length}))
const noFormula = 'C 组单行均值 16.25 元，是各组最高。'
const r5 = verifyReport(noFormula, BRIEF)
ok('没算式 → unsourced（疑似）', r5.unsourced.length === 1, JSON.stringify(r5.unsourced.map(i=>i.value)))

say('\n== 算式算错：确定是错 ==')
// 100 ÷ 2,000 = 0.05，写成 8% 是错的
const wrong = '利润率 8%（算式：100 ÷ 2,000 = 8%）。'
const r6 = verifyReport(wrong, BRIEF)
ok('算错被抓到', r6.arithmetic.length === 1, JSON.stringify(r6.arithmetic.map(a=>({c:a.claimed,e:a.expected}))))
ok('期望值是百分数', r6.arithmetic[0]?.expected === 5, String(r6.arithmetic[0]?.expected))
const right = '占比 50%（算式：1,000 ÷ 2,000 = 50%）。'
const r7 = verifyReport(right, BRIEF)
ok('算对的不报', r7.arithmetic.length === 0, JSON.stringify(r7.arithmetic))

say('\n== 假设句豁免 ==')
const hypo = '假设该值真实为 500，则落回正常区间。'
const r8 = verifyReport(hypo, BRIEF)
ok('假设里的数字不校验', r8.unsourced.length === 0, JSON.stringify(r8.unsourced.map(i=>i.value)))

say('\n== 结构性数字豁免 ==')
const structural = '## 1. 总体概览\n\n2024 年 Q1 的完整度是 100 分。'
const r9 = verifyReport(structural, BRIEF)
ok('年份 / 章节号 / 100 分都不报', r9.unsourced.length === 0, JSON.stringify(r9.unsourced.map(i=>i.value)))

say('\n== 死循环防护（回归：曾经卡死 90s+） ==')
const started = Date.now()
verifyReport(fs.readFileSync('tests/sample/superstore.csv','utf8').slice(0, 5000), BRIEF)
const ms = Date.now() - started
ok('5,000 字原文秒回', ms < 1000, `${ms}ms`)

say('\n== 真实摘要 + 报告 ==')
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'s', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds as any)
const reports = ['reports-batch1.md','reports-batch2.md','reports-batch3.md']
  .flatMap(f => fs.readFileSync(`tests/reports/${f}`,'utf8').split(/(?=## [A-C]\d\.)/).filter(s => /^## [A-C]\d\./.test(s)))
let audited = 0, unsourced = 0, arithmetic = 0
for (const section of reports) {
  const body = section.split('> **自审备注**')[0]
  const r = verifyReport(body, brief)
  audited += r.checked; unsourced += r.unsourced.length; arithmetic += r.arithmetic.length
}
ok('22 份报告全部跑通', reports.length === 22, `${reports.length} 份`)
ok('核对了几百个数字', audited > 400, String(audited))
ok('算式误报为 0', arithmetic === 0, String(arithmetic))
ok('派生值无算式会被标出', unsourced > 0, `${unsourced} 个（都是没写算式的派生值）`)
say(`\n${describeVerification({ checked: audited, unsourced: [], formula: [], arithmetic: [], relations: [], fields: [], briefNumbers: 0 })}`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
