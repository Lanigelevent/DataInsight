import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
const store = new Map()
globalThis.window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } } as any
globalThis.localStorage = (globalThis.window as any).localStorage
for (const file of ['superstore.csv','airpassengers.csv']) {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${file}`,'utf8'))
  const ds = { id:file, name:file, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
  const brief = buildDatasetBrief(ds as any)
  say(`\n===== ${file} (${brief.length} 字) =====`)
  say(brief.slice(0, 1800))
}
