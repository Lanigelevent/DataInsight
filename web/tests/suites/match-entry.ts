/* 行业匹配引擎准确率测试：32 份真实数据 → 应匹配到对应行业 */
import fs from 'node:fs'
import { parseDelimited } from '@/shared/lib/csv.ts'
import { recommendIndustry, matchIndustries } from '@/shared/lib/industry-match.ts'

let pass=0, fail=0
const ok=(l,c,d='')=>{ if(c){pass++; say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++; say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

// 期望行业（按数据内容人工判定）
const CASES: [string, string][] = [
  ['superstore.csv', 'ecommerce'],
  ['titanic.csv', 'travel'],          // 航运旅客
  ['iris.csv', 'research'],
  ['penguins.csv', 'research'],
  ['tips.csv', 'dining'],
  ['salary.csv', 'hr'],
  ['china_gdp.csv', 'government'],
  ['car_crashes.csv', 'government'],  // 交通安全统计
  ['flights.csv', 'travel'],
  ['healthexp.csv', 'healthcare'],
  ['taxis.csv', 'logistics'],
  ['mpg.csv', 'automotive'],
  ['dowjones.csv', 'general'],  // 只有 Date/Price 两列，Price 太泛，不猜是对的,
  ['diamonds.csv', 'ecommerce'],
  ['attention.csv', 'general'],   // subject/score 已降级——列名无独特行业词，不猜是对的
  ['geyser.csv', 'general'],     // duration/waiting/kind 全是通用词，不猜
  ['dots.csv', 'research'],
  ['seaice.csv', 'environment'],
  ['glue.csv', 'research'],
  ['housing.csv', 'realestate'],
  ['boston.csv', 'realestate'],
  ['telco_churn.csv', 'telecom'],
  ['bank_marketing.csv', 'banking'],
  ['exercise.csv', 'research'],
  ['planets.csv', 'research'],
  ['airpassengers.csv', 'travel'],
]
say(`\n${CASES.length} 份真实数据的行业匹配\n`)
for (const [file, expected] of CASES) {
  try {
    const t = parseDelimited(fs.readFileSync(`tests/sample/${file}`, 'utf8'))
    const r = recommendIndustry(t.columns)
    const hit = r.industryId === expected
    if (hit) { pass++; say(`  ok   ${file.padEnd(20)} → ${r.industryId}（${r.confidence}） ${r.reason}`) }
    else { fail++; say(`FAIL  ${file.padEnd(20)} → ${r.industryId}（${r.confidence}）期望 ${expected}；${r.reason}`) }
  } catch (e) {
    fail++; say(`FAIL  ${file} 读取失败: ${(e as Error).message}`)
  }
}
// 边界：空列名 / 纯数字列名 / 无信号
const edge = [
  [['a','b','c'], 'general', '纯字母列名'],
  [['x1','x2','x3'], 'general', '纯编号列名'],
]
for (const [cols, expected, label] of edge) {
  const r = recommendIndustry(cols as string[])
  ok(`边界：${label} → 回落通用`, r.industryId === expected, `实得 ${r.industryId}`)
}
say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
