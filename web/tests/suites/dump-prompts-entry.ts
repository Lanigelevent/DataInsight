import { REPORT_TYPES } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES } from '@/shared/lib/report-styles.ts'
for (const t of REPORT_TYPES) say(`\n### TYPE ${t.id}（${t.label}）\n${t.prompt}`)
for (const s of REPORT_STYLES) say(`\n### STYLE ${s.id}（${s.label} / ${s.length}）\n${s.prompt}`)
