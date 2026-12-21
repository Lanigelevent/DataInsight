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
import { buildDatasetBrief, insightMessages } from '@/shared/lib/ai-insight.ts'
import { INDUSTRIES } from '@/shared/lib/industries.ts'
import { REPORT_TYPES } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES } from '@/shared/lib/report-styles.ts'
const table = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const ds: any = { id: 'x', name: 'superstore.csv', importedAt: 1, categoryId: '',
  columns: table.columns, rows: table.rows,
  columnTypes: inferTypes(table.rows, table.columns.length), delimiter: ',', truncated: false }
const brief = buildDatasetBrief(ds)
const bad: string[] = []
for (const ind of INDUSTRIES) for (const t of REPORT_TYPES) for (const s of REPORT_STYLES) {
  const msgs = insightMessages(brief, '', { chars: 2000, scale: 'x' })
  const sys = msgs[0].content
  const stack: string[] = []
  for (const m of sys.matchAll(/<(\/?[a-z_][a-z0-9_]*)>/g)) {
    const tag = m[1]
    if (tag.startsWith('/')) {
      const open = stack.pop()
      if (open !== tag.slice(1)) { bad.push(`${ind.id}/${t.id}/${s.id}: </${tag.slice(1)}> 对不上 <${open}>`); break }
    } else stack.push(tag)
  }
  if (stack.length > 0 && bad.length === 0) bad.push(`${ind.id}/${t.id}/${s.id}: 未闭合 <${stack.join('>,<')}>`)
  if (bad.length > 0) break
}
say(bad.length ? bad.slice(0, 5).join('\n') : '全部成对')
