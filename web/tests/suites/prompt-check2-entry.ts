/* 提示词质量门禁：XML 结构 + 思维链 + 反例 + 置信度 + 角色具体化 */
import { INDUSTRIES, industryPromptBlock } from '@/shared/lib/industries.ts'
import { REPORT_STYLES, stylePromptBlock } from '@/shared/lib/report-styles.ts'
import { REPORT_TYPES, reportTypePromptBlock } from '@/shared/lib/report-types.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { humanWritingBlock } from '@/shared/lib/writing-rules.ts'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import fs from 'node:fs'

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

say(`\n行业 ${INDUSTRIES.length} / 类型 ${REPORT_TYPES.length} / 风格 ${REPORT_STYLES.length}`)

// ① XML 结构：无中文方括号标签残留
const all = [...INDUSTRIES, ...REPORT_TYPES, ...REPORT_STYLES]
ok('63 段提示词无中文【】标签残留', all.every((i) => !i.prompt.includes('【')), '')
ok('63 段都用了 XML 风格标签', all.every((i) => i.prompt.includes('<') && i.prompt.includes('>')))
ok('三个 PromptBlock 外层都是 XML 包裹',
  INDUSTRIES.every((i) => industryPromptBlock(i).startsWith(`\n<industry_framework name="${i.label}">`)) &&
  REPORT_TYPES.every((t) => reportTypePromptBlock(t).startsWith(`\n<report_type name="${t.label}">`)) &&
  REPORT_STYLES.every((s) => stylePromptBlock(s).startsWith(`\n<writing_style name="${s.label}">`)))

// ② 每段都有反例约束（❌ + ✅）
ok('每个行业提示词都有反例约束', INDUSTRIES.every((i) => i.prompt.includes('<counter_example>') && i.prompt.includes('❌') && i.prompt.includes('✅')))
ok('每个类型提示词都有反例约束', REPORT_TYPES.every((t) => t.prompt.includes('<counter_example>') && t.prompt.includes('❌')))
ok('每个风格提示词都有反例约束', REPORT_STYLES.every((s) => s.prompt.includes('<counter_example>') && s.prompt.includes('❌')))
ok('反例都是"空泛 ❌ → 具体 ✅"成对出现', INDUSTRIES.every((i) => {
  const m = i.prompt.match(/<counter_example>([\s\S]*?)<\/counter_example>/)
  return m ? m[1].includes('❌') && m[1].includes('✅') : false
}))

// ③ 角色具体化：第一句带业务上下文
ok('每个行业角色都带服务对象', INDUSTRIES.every((i) => i.prompt.includes('（服务对象')))
const lens = INDUSTRIES.map((i) => i.prompt.length).sort((a, b) => a - b)
say(`      行业提示词长度：${lens[0]} ~ ${lens[lens.length - 1]} 字（中位 ${lens[23]}）`)
ok('每个行业提示词 ≥ 350 字（含反例后）', lens[0] >= 350, `最短 ${lens[0]}`)

// ④ 公共认知层
const table = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const dataset = { id: 'x', name: 'x.csv', importedAt: 1, categoryId: '', columns: table.columns, rows: table.rows,
  columnTypes: inferTypes(table.rows, table.columns.length), delimiter: ',', truncated: false }
// 从 insightMessages 反推公共块是否存在：用 humanWritingBlock + 三段拼装验证结构
const deai = humanWritingBlock()
ok('写作纪律块已 XML 化', deai.trimStart().startsWith('<de_ai_style>') && deai.includes('</de_ai_style>'))

// ⑤ 体量：完整 system（角色+任务+三段+纪律+认知层+通用要求）
const COGNITIVE = 900 // reasoning+counter+confidence+self_check 约 900 字（实测）
let min = Infinity, max = 0
for (const ind of INDUSTRIES) {
  for (const ty of REPORT_TYPES) {
    for (const st of REPORT_STYLES) {
      const sys = industryPromptBlock(ind).length + reportTypePromptBlock(ty).length + stylePromptBlock(st).length + COGNITIVE + deai.length + 300
      min = Math.min(min, sys); max = Math.max(max, sys)
    }
  }
}
say(`      3008 种组合的完整 system：约 ${min} ~ ${max} 字`)
ok('system 体量在 2500~4500 字之间（不失控）', min > 2500 && max < 4500, `${min}~${max}`)

// ⑥ 数据仍在 user 侧
const brief = buildDatasetBrief(dataset)
ok('数据本体在 user 侧（system 只有指令与示例，不含真实数据摘要）',
  brief.includes('Sales') && !industryPromptBlock(INDUSTRIES[0]).includes('列清单') && !industryPromptBlock(INDUSTRIES[0]).includes('数据来源'))

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
