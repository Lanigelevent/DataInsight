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
say('=== 所有「分组的双指标派生」标题 ===')
brief.split('\n').forEach(l => { if (l.includes('分组的双指标派生')) say('  ' + l) })
say('\n=== 所有「分组求和」标题（对比）===')
brief.split('\n').forEach(l => { if (/^按「/.test(l)) say('  ' + l.slice(0, 70)) })
