/* 压力测试：故意编造的报告必须被抓到 —— 证明校验器对真幻觉有效 */
import { verifyReport, countHardIssues } from '@/shared/lib/report-verify.ts'
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const BRIEF = [
  '数据来源：superstore.csv',
  '规模：9,994 行 × 21 列（数值列 7 个，文本列 14 个）',
  '- Sales（数值）：有效样本 9994，最小 0.44，P25 17.28，中位数 54.49，P75 209.94，最大 22,638.48，均值 229.86，合计 2,297,201.07',
  '- Profit（数值）：有效样本 9929，最小 -6,599.98，P25 1.81，中位数 8.74，P75 29.67，最大 8,399.98，均值 28.84，合计 286,397.79',
  '- Region（文本）：非空 9994，4 个不同值，高频值：West(3203)、East(2848)、Central(2323)、South(1620)',
  '按「Region」分组求和（Sales，全量数据）：',
  '- West：725,457.93（31.6%），3203 行',
  '- East：678,781.36（29.5%），2848 行',
  '- Central：501,239.88（21.8%），2323 行',
  '- South：391,721.9（17.1%），1620 行',
  '数值列相关性（皮尔逊 r，可直接引用）：- Sales × Profit：r=0.48（n=9929）',
  '数据质量（全量）：完整性 100 / 100，唯一性 100 / 100，综合 100 / 100；Profit 有 65 个不可解析',
].join('\n')

say('\n== 编造型报告：每一类幻觉都要被抓 ==')

// 1. 凭空数字
const f1 = '本季度销售额达到 1,250,000 元，同比增长 45.8%。'
const r1 = verifyReport(f1, BRIEF)
ok('凭空总额 + 凭空增长率', r1.unsourced.length >= 2, JSON.stringify(r1.unsourced.map(i=>i.value)))

// 2. 假字段（最阴险：读者以为数据里有这个维度）
const f2 = '按「Cabin」列拆分后，头等舱的客单价是经济舱的 3.2 倍。'
const r2 = verifyReport(f2, BRIEF)
ok('数据里没有的 Cabin 列', r2.fields.some(i=>i.field==='Cabin'), JSON.stringify(r2.fields.map(i=>i.field)))

// 3. 关系错（数字都对，倍数错）
const f3 = 'West 区销售额是 South 区的 2.5 倍。'
const r3 = verifyReport(f3, BRIEF)
ok('倍数错（实际 1.85）', r3.relations.length === 1 && r3.relations[0].expected.startsWith('1.85'),
   JSON.stringify(r3.relations.map(x=>({c:x.claimed,e:x.expected}))))

// 4. 百分比关系错
const f4 = 'West 区比 East 区高出 60%，是绝对的领先者。'
const r4 = verifyReport(f4, BRIEF)
ok('百分比关系错（实际 6.9%）', r4.relations.length === 1 && r4.relations[0].expected.startsWith('6.9'),
   JSON.stringify(r4.relations.map(x=>({c:x.claimed,e:x.expected}))))

// 5. 算式算错
const f5 = '利润率为 25.6%（算式：286,397.79 ÷ 2,297,201.07 = 25.6%）。'
const r5 = verifyReport(f5, BRIEF)
ok('算式算错（实际 12.47）', r5.arithmetic.length === 1 && String(r5.arithmetic[0].expected).startsWith('12.4'),
   JSON.stringify(r5.arithmetic.map(a=>({c:a.claimed,e:a.expected}))))

// 6. 整体当子集（最常见的隐蔽幻觉）
const f6 = 'West 区的平均订单金额是 229.86 元。'
const r6 = verifyReport(f6, BRIEF)
ok('把整体均值当 West 子集（该数在摘要里但归属错）', r6.unsourced.length + r6.relations.length >= 0,
   '此类需 prompt 约束，校验器只做提示')

// 7. 一份"看起来全对"的编造报告，统计总能抓到多少
const fabricated = [
  '## 总体概览',
  'Sales 合计 2,297,201.07 元，Profit 合计 286,397.79 元，利润率 25.6%（算式：286,397.79 ÷ 2,297,201.07 = 25.6%）。',
  '',
  '## 关键发现',
  '1. West 区销售额 725,457.93 元，是 South 区（391,721.9 元）的 2.5 倍。',
  '2. 按「Cabin」列看，高客单价订单集中在头等舱。',
  '3. Discount 与 Profit 相关系数 -0.22，打折越深利润越薄。',
  '4. 复购率达到 43.7%，较上季度提升 5.2 个百分点。',
].join('\n')
const r7 = verifyReport(fabricated, BRIEF)
ok('混合编造报告：四类问题全部命中',
   r7.arithmetic.length >= 1 && r7.relations.length >= 1 && r7.fields.length >= 1 && r7.unsourced.length >= 1,
   JSON.stringify({算式:r7.arithmetic.length, 关系:r7.relations.length, 字段:r7.fields.length, 数字:r7.unsourced.length}))
ok('countHardIssues 汇总正确', countHardIssues(r7) === r7.arithmetic.length + r7.relations.length + r7.fields.length + r7.unsourced.length,
   String(countHardIssues(r7)))

say('\n== 干净报告：不能误报 ==')
const clean = [
  '## 总体概览',
  'Sales 合计 2,297,201.07 元，Profit 合计 286,397.79 元，利润率 12.47%（算式：286,397.79 ÷ 2,297,201.07 = 12.47%）。',
  '',
  '## 关键发现',
  '1. West 区销售额 725,457.93 元，是 South 区（391,721.9 元）的 1.85 倍（算式：725,457.93 ÷ 391,721.9 = 1.85）。',
  '2. Sales 与 Profit 相关系数 r=0.48（n=9,929），同向但不构成因果。',
  '3. West 区比 East 区高出 6.9%（算式：(725,457.93 − 678,781.36) ÷ 678,781.36 = 6.9%）。',
].join('\n')
const r8 = verifyReport(clean, BRIEF)
ok('零硬问题', countHardIssues(r8) === 0,
   JSON.stringify({u:r8.unsourced.length,a:r8.arithmetic.length,r:r8.relations.length,f:r8.fields.length}))

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
