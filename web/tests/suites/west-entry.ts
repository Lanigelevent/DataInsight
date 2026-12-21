import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds:any = { id:'s', name:'s.csv', importedAt:1, columns:t.columns, rows:t.rows,
  columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds)
say('=== brief 里所有以 "- West" 开头的行 ===')
brief.split('\n').filter(l => /^-\s*West/.test(l.trim())).forEach(l => say('  ' + l.slice(0, 110)))
say('\n=== 所有以 "- " 开头且第一段是 West 的（含交叉格）===')
brief.split('\n').filter(l => /^-\s*West\b/.test(l.trim())).length
