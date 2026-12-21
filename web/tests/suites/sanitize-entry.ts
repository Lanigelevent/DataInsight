/* 净化逻辑测试：未核对内容必须被打码，且不误伤合规内容 */
import { verifyReport } from '@/shared/lib/report-verify.ts'

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

/** 与 ProjectDetailPage 里相同的净化逻辑（抽出来单测） */
function sanitize(report: string, brief: string, showRaw = false): string {
  const v = verifyReport(report, brief)
  if (showRaw) return report
  let text = report
  for (const issue of v.fields) text = text.split(issue.field).join('█'.repeat(Math.max(issue.field.length, 2)))
  for (const issue of v.unsourced) {
    if (issue.value === '') continue
    text = text.split(issue.value).join('█'.repeat(issue.value.length))
  }
  return text
}

const BRIEF = [
  '- Sales（数值）：有效样本 100，最小 1，P25 10，中位数 20，P75 30，最大 40，均值 20.25，合计 2,025',
  '- Region（文本）：非空 100，3 个不同值',
  '按「Region」分组求和（Sales，全量数据）：',
  '- A：1,000（49.4%），50 行',
  '- B：700（34.6%），30 行',
  '- C：325（16.0%），20 行',
].join('\n')

say('\n== 打码行为 ==')
const report = 'A 组合计 1,000 元，占 49.4%。本季度营收达到 8,888.8 元，同比增长 156%。'
const clean = sanitize(report, BRIEF)
ok('合规数字保留', clean.includes('1,000') && clean.includes('49.4%'), clean)
ok('凭空数字被打码', !clean.includes('8,888.8') && clean.includes('█'), clean)
ok('凭空增长率被打码', !clean.includes('156%'), clean)
ok('打码后句子仍可读', clean.includes('A 组合计'), clean)

say('\n== 假字段打码 ==')
const withFake = '按「Cabin」列拆分，头等舱占比更高。'
const cleanField = sanitize(withFake, BRIEF)
ok('假字段被打码', !cleanField.includes('Cabin') && cleanField.includes('█'), cleanField)

say('\n== 原文开关 ==')
const raw = sanitize(report, BRIEF, true)
ok('开启后完全还原', raw === report)

say('\n== 全合规报告不打码 ==')
const good = 'A 组合计 1,000 元，是 C 的 3.08 倍（算式：1,000 ÷ 325 = 3.08）。'
const cleanGood = sanitize(good, BRIEF)
ok('零打码', cleanGood === good, cleanGood)

say('\n== 打码不误伤（短数字不能吃长数字）==')
const tricky = '总计 100 元与 1,000 元并存，另有 100.5 元的中间值。'
const cleanTricky = sanitize(tricky, BRIEF)
ok('1,000 未被 "100" 的替换破坏', !cleanTricky.includes('█,000'), cleanTricky)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
