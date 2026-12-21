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
import { buildDatasetBrief, planBriefBudget } from '@/shared/lib/ai-insight.ts'
for (const f of process.argv.slice(2)) {
  const table = parseDelimited(fs.readFileSync(path.join('tests/sample', `${f}.csv`), 'utf8'))
  const ds: any = { id: f, name: `${f}.csv`, importedAt: 1, categoryId: '',
    columns: table.columns, rows: table.rows,
    columnTypes: inferTypes(table.rows, table.columns.length), delimiter: ',', truncated: false }
  const b = planBriefBudget(ds)
  const brief = buildDatasetBrief(ds)
  say(`${f.padEnd(14)} brief=${String(brief.length).padStart(5)} 预算=${b.total} 维度=${b.groupDimensions} 组数=${b.groupTopN} 月度=${b.monthlyPoints} 样本=${b.sampleRows}`)
}
