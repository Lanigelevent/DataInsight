import { INDUSTRIES } from '@/shared/lib/industries.ts'
import { REPORT_TYPES } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES } from '@/shared/lib/report-styles.ts'
say('行业', INDUSTRIES.length, ':', INDUSTRIES.map(i=>i.id).join(' '))
say('\n类型', REPORT_TYPES.length, ':', REPORT_TYPES.map(i=>i.id).join(' '))
say('\n风格', REPORT_STYLES.length, ':', REPORT_STYLES.map(i=>i.id).join(' '))
