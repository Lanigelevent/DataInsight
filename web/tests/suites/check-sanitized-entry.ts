import { INDUSTRIES } from '@/shared/lib/industries.ts'
import { REPORT_TYPES } from '@/shared/lib/report-types.ts'
import { humanWritingBlock } from '@/shared/lib/writing-rules.ts'
for (const id of ['general','research','banking']) {
  const i = INDUSTRIES.find(x=>x.id===id)!
  say(`\n--- industry/${id} ---`)
  say(/<counter_example>[\s\S]*?<\/counter_example>/.exec(i.prompt)![0])
}
const t = REPORT_TYPES.find(x=>x.id==='anomaly')!
say('\n--- type/anomaly ---')
say(/<counter_example>[\s\S]*?<\/counter_example>/.exec(t.prompt)![0])
say('\n--- de_ai 正例 ---')
say(/正例（人话[\s\S]*?。/u.exec(humanWritingBlock())![0])
