/* 关系校验 + 字段名校验的针对性测试：必须证明它们真能抓到 */
import { verifyReport } from '@/shared/lib/report-verify.ts'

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
].join('\n')

say('\n== 关系校验：倍数 ==')
// 1000 ÷ 325 = 3.077
const rightRatio = 'A 是 C 的 3.08 倍，差距明显。'
const r1 = verifyReport(rightRatio, BRIEF)
ok('算对的不报', r1.relations.length === 0, JSON.stringify(r1.relations.map(x=>x.claimed)))
const wrongRatio = 'A 是 C 的 2.5 倍，差距明显。'
const r2 = verifyReport(wrongRatio, BRIEF)
ok('算错的抓到', r2.relations.length === 1, JSON.stringify(r2.relations.map(x=>({c:x.claimed,e:x.expected}))))
ok('报出正确值', r2.relations[0]?.expected.startsWith('3.0'), r2.relations[0]?.expected)

say('\n== 关系校验：百分比差 ==')
// (1000-700)/700 = 42.857%
const rightDiff = 'A 比 B 高 42.9%，领先优势稳定。'
const r3 = verifyReport(rightDiff, BRIEF)
ok('算对的不报', r3.relations.length === 0, JSON.stringify(r3.relations.map(x=>x.claimed)))
const wrongDiff = 'A 比 B 高 60%，领先优势稳定。'
const r4 = verifyReport(wrongDiff, BRIEF)
ok('算错的抓到', r4.relations.length === 1, JSON.stringify(r4.relations.map(x=>({c:x.claimed,e:x.expected}))))

say('\n== 关系校验：豁免 ==')
const hypo = '假设 A 是 C 的 10 倍，那么总规模会翻倍。'
const r5 = verifyReport(hypo, BRIEF)
ok('假设句不校验关系', r5.relations.length === 0, JSON.stringify(r5.relations))
const noLabels = '这份数据整体增长了 3 倍。'
const r6 = verifyReport(noLabels, BRIEF)
ok('标签对不上时不瞎报', r6.relations.length === 0, JSON.stringify(r6.relations))

say('\n== 字段名校验 ==')
const realField = '「Sales」列的均值是 20.25，中位数是 20。'
const r7 = verifyReport(realField, BRIEF)
ok('真实字段不报', r7.fields.length === 0, JSON.stringify(r7.fields.map(f=>f.field)))
const fakeField = '「Cabin」列缺失严重，影响舱位相关结论。'
const r8 = verifyReport(fakeField, BRIEF)
ok('假字段抓到', r8.fields.length === 1 && r8.fields[0].field === 'Cabin', JSON.stringify(r8.fields.map(f=>f.field)))
const fakeField2 = 'Growth Rate 字段显示增长强劲。'
const r9 = verifyReport(fakeField2, BRIEF)
ok('英文假字段也抓', r9.fields.length === 1 && r9.fields[0].field === 'Growth Rate', JSON.stringify(r9.fields.map(f=>f.field)))
const sectionName = '「## 总体概览」显示整体平稳。'
const r10 = verifyReport(sectionName, BRIEF)
ok('章节名不当字段', r10.fields.length === 0, JSON.stringify(r10.fields.map(f=>f.field)))

say('\n== 全绿报告的汇总口径 ==')
// 完全合规：派生值都带算式，关系都算对，字段都真实
const allGood = 'A 组合计 1,000 元，是 C 的 3.08 倍（算式：1,000 ÷ 325 = 3.08）；A 比 B 高 42.9%（算式：(1,000 − 700) ÷ 700 = 42.9%）。「Sales」列中位数 20。'
const r11 = verifyReport(allGood, BRIEF)
ok('无硬问题（算式内派生值只作待确认）',
   r11.unsourced.length + r11.relations.length + r11.fields.length + r11.arithmetic.length === 0,
   JSON.stringify({u:r11.unsourced.length, r:r11.relations.length, f:r11.fields.length, a:r11.arithmetic.length, formula:r11.formula.length}))
// 同样的内容但不写算式 → 立刻被标出来（这就是纪律的执行力）
const lazy = 'A 组合计 1,000 元，是 C 的 3.08 倍；A 比 B 高 42.9%。'
const r12 = verifyReport(lazy, BRIEF)
ok('省了算式就被标出', r12.unsourced.length === 2, JSON.stringify(r12.unsourced.map(i=>i.value)))

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
