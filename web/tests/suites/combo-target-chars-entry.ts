const store = new Map<string, string>()
;(globalThis as any).window = { localStorage: {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => store.set(k, String(v)),
  removeItem: (k: string) => store.delete(k), clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i], get length() { return store.size } } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, targetLengthFor, planBriefBudget } from '@/shared/lib/ai-insight.ts'
import { MAX_CHAPTERS } from '@/shared/lib/report-chapters.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
for (const [ind, ty, st] of [['general','standard','indepth'],['ecommerce','deepdive','detective'],['general','deepdive','indepth']] as const) {
  setIndustry(ind); setReportType(ty); setReportStyle(st)
  const table = parseDelimited(fs.readFileSync(path.join('tests/sample', 'superstore.csv'), 'utf8'))
  const ds: any = { id: 'x', name: 'superstore.csv', importedAt: 1, categoryId: '',
    columns: table.columns, rows: table.rows,
    columnTypes: inferTypes(table.rows, table.columns.length), delimiter: ',', truncated: false }
  const brief = buildDatasetBrief(ds)
  const t = targetLengthFor(ds, brief)
  const b = planBriefBudget(ds)
  say(`${ind}×${ty}×${st}：目标 ${t.chars} 字｜brief ${brief.length}｜facts: ${t.scale.match(/约 (\d+) 条/)?.[1]}`)
}
say(`\n章节上限 ${MAX_CHAPTERS} → 理论字数容量 ${MAX_CHAPTERS * 5000}`)
