import { insightMessages } from '@/shared/lib/ai-insight.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { professionalStructureBlock } from '@/shared/lib/report-structure.ts'

say('professionalStructureBlock 长度 =', professionalStructureBlock().length)
const ds: any = {
  id: 'x', name: 't.csv', importedAt: 1, categoryId: '',
  columns: ['月份', '区域', '销售额', '订单数'],
  rows: [['1月', '华东', '12000', '340'], ['1月', '华南', '9800', '301'], ['2月', '华东', '15800', '402']],
  columnTypes: ['text', 'text', 'number', 'number'], delimiter: ',', truncated: false,
}
const brief = buildDatasetBrief(ds)
for (const type of ['standard', 'executive', 'bulletin', 'deepdive']) {
  setReportType(type)
  const messages = insightMessages(brief, '', { chars: 1500, scale: 'test' })
  say(type.padEnd(12), 'system =', messages[0].content.length, 'user =', messages[1].content.length)
}
