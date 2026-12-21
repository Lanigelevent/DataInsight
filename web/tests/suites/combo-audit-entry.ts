/* 3008 组合的离线一致性审查：检查"类型要求"与"行业约束/摘要供给"的冲突 */
import { INDUSTRIES } from '@/shared/lib/industries.ts'
import { REPORT_TYPES } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES } from '@/shared/lib/report-styles.ts'
import { humanWritingBlock } from '@/shared/lib/writing-rules.ts'

interface Finding { rule: string; detail: string }

function audit(industryPrompt: string, typePrompt: string, stylePrompt: string, industryLabel: string, typeLabel: string, styleLabel: string): Finding[] {
  const out: Finding[] = []
  const has = (text: string, re: RegExp) => re.test(text)

  // R1 篇幅：类型给了硬字数，风格给的篇幅更长 → 类型优先，但风格会拉扯
  const typeLimit = /(\d{3,4})\s*字/.exec(typePrompt)
  const styleLimit = /(\d{3,4})\s*字/.exec(stylePrompt)
  if (typeLimit && styleLimit && Number(styleLimit[1]) > Number(typeLimit[1])) {
    out.push({ rule: 'R1 篇幅冲突', detail: `类型要求 ${typeLimit[1]} 字，风格倾向 ${styleLimit[1]} 字` })
  }

  // R2 预测：类型要求外推，行业禁止外推
  if (has(typePrompt, /外推|预测/) && has(industryPrompt, /不预测|不做.{0,6}(预测|外推)|禁止.{0,4}(预测|外推)|不做趋势外推/)) {
    out.push({ rule: 'R2 预测冲突', detail: '类型要求外推/预测，行业禁止预测' })
  }

  // R3 归因：类型要求给根因，行业禁止越界判断
  if (has(typePrompt, /根因|最可能的原因/) && has(industryPrompt, /不下诊断|不做诊断|不给法律意见|不提供.{0,8}(诊断|法律|投资)建议/)) {
    out.push({ rule: 'R3 归因越界', detail: '类型要求根因，行业禁止诊断/法律结论' })
  }

  // R4 解释句：教学/亲和风格要求解释，去 AI 味要求删可删句
  if (has(stylePrompt, /解释|含义|算法|比喻/) && has(humanWritingBlock(), /删掉任何一句/)) {
    out.push({ rule: 'R4 解释句 vs 删句', detail: '风格要求解释指标，去 AI 味倾向删铺垫' })
  }

  // R5 质量评分：类型要求打分，摘要不提供评分规则
  if (has(typePrompt, /评分|打分|总分/) && !industryPrompt.includes('评分口径')) {
    out.push({ rule: 'R5 评分无依据', detail: '类型要求评分，摘要无评分口径（模型只能编分）' })
  }

  // R6 行号：类型要求定位到行，摘要无行号
  if (has(typePrompt, /第\s*\d*\s*行|行号/)) {
    out.push({ rule: 'R6 行号无依据', detail: '类型要求行号，摘要只有统计值没有行号' })
  }

  // R7 分组样本量：类型要求分组样本量，摘要只有合计
  if (has(typePrompt, /样本量/)) {
    out.push({ rule: 'R7 分组样本量缺口', detail: '类型要求样本量，摘要未给每组行数' })
  }

  return out
}

const rules = new Map<string, { count: number; samples: string[] }>()
let total = 0
let clean = 0
for (const ind of INDUSTRIES) for (const type of REPORT_TYPES) for (const style of REPORT_STYLES) {
  total += 1
  const findings = audit(ind.prompt, type.prompt, style.prompt, ind.label, type.label, style.label)
  if (findings.length === 0) clean += 1
  for (const f of findings) {
    const entry = rules.get(f.rule) ?? { count: 0, samples: [] }
    entry.count += 1
    if (entry.samples.length < 3) entry.samples.push(`${ind.label} × ${type.label} × ${style.label}`)
    rules.set(f.rule, entry)
  }
}
say(`总组合 ${total}，无风险 ${clean}（${((clean / total) * 100).toFixed(1)}%）\n`)
for (const [rule, entry] of [...rules.entries()].sort((a, b) => b[1].count - a[1].count)) {
  say(`${rule}: ${entry.count} 个组合（${((entry.count / total) * 100).toFixed(1)}%）`)
  for (const sample of entry.samples) say(`   例：${sample}`)
}
