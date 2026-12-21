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
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { summarize, looksLikeIdColumn } from '@/shared/lib/dataset.ts'
import { setReportStyle, setReportType } from '@/shared/lib/report-styles.ts'
import { setReportType as st } from '@/shared/lib/report-types.ts'
setReportStyle('indepth'); st('deepdive')
for (const f of ['tips', 'titanic', 'superstore']) {
  const table = parseDelimited(fs.readFileSync(path.join('tests/sample', `${f}.csv`), 'utf8'))
  const ds: any = { id: f, name: `${f}.csv`, importedAt: 1, categoryId: '',
    columns: table.columns, rows: table.rows,
    columnTypes: inferTypes(table.rows, table.columns.length), delimiter: ',', truncated: false }
  const stats = summarize(ds)
  const num = stats.filter(s => s.type === 'number' && !looksLikeIdColumn(s.name)).length
  const grp = stats.filter(s => s.type === 'text' && !looksLikeIdColumn(s.name) && (s.distinct ?? 0) >= 2 && (s.distinct ?? 0) <= 40).length
  const brief = buildDatasetBrief(ds)
  const months = Math.min((brief.match(/\d{4}-\d{2} [\d,.]+/g) ?? []).length, 24)
  say(`${f.padEnd(12)} 行=${String(ds.rows.length).padStart(6)} 列=${String(ds.columns.length).padStart(3)} 数值=${num} 分组维度=${grp} 月度=${months} → facts=${num + grp * 2 + months} 目标=${targetLengthFor(ds, brief).chars}`)
}
