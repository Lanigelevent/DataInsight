import { INDUSTRIES } from '@/shared/lib/industries.ts'
import { REPORT_STYLES } from '@/shared/lib/report-styles.ts'
const sorted = [...INDUSTRIES].sort((a, b) => a.prompt.length - b.prompt.length)
say('最短的 5 个行业：')
for (const i of sorted.slice(0, 5)) say(`  ${i.prompt.length} 字  ${i.id}（${i.label}）`)
say('最长的 3 个行业：')
for (const i of sorted.slice(-3)) say(`  ${i.prompt.length} 字  ${i.id}（${i.label}）`)
say('风格：')
for (const s of [...REPORT_STYLES].sort((a, b) => a.prompt.length - b.prompt.length)) say(`  ${s.prompt.length} 字  ${s.id}（${s.label}）`)
say('总字数（行业+风格）：', INDUSTRIES.reduce((t, i) => t + i.prompt.length, 0) + REPORT_STYLES.reduce((t, s) => t + s.prompt.length, 0))
