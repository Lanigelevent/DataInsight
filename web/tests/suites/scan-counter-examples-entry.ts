import { INDUSTRIES } from '@/shared/lib/industries.ts'
import { REPORT_TYPES } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES } from '@/shared/lib/report-styles.ts'
import { humanWritingBlock } from '@/shared/lib/writing-rules.ts'
const NUM = /\d[\d,.]*\s*(万|亿|%|元|个|倍|分|次|行)?/g
const rows: {src:string;id:string;nums:string[]}[] = []
const push = (src:string,id:string,prompt:string) => {
  const m = /<counter_example>[\s\S]*?<\/counter_example>/.exec(prompt)
  if (!m) return
  const nums = [...new Set((m[0].match(NUM) ?? []).map(n=>n.trim()).filter(n=>n.length>1))]
  if (nums.length) rows.push({src,id,nums})
}
for (const i of INDUSTRIES) push('industry', i.id, i.prompt)
for (const t of REPORT_TYPES) push('type', t.id, t.prompt)
for (const s of REPORT_STYLES) push('style', s.id, s.prompt)
push('de_ai','human',humanWritingBlock())
say(`反例总数 ${rows.length}，含具体数字的 ${rows.length} 段`)
for (const r of rows) say(`  ${r.src}/${r.id}: ${r.nums.slice(0,8).join(' | ')}`)
