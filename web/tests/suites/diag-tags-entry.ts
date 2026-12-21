import { insightMessages, buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import fs from 'node:fs'
const store = new Map()
globalThis.window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } } as any
globalThis.localStorage = (globalThis.window as any).localStorage
const table = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'x', name:'x', importedAt:1, categoryId:'', columns:table.columns, rows:table.rows, columnTypes:inferTypes(table.rows, table.columns.length), delimiter:',', truncated:false }
const sys = insightMessages(buildDatasetBrief(ds as any), '').find(m=>m.role==='system')!.content
const opens = [...sys.matchAll(/<([a-z_]+)>/g)].map(m=>m[1])
const closes = [...sys.matchAll(/<\/([a-z_]+)>/g)].map(m=>m[1])
say('opens only:', [...new Set(opens)].filter(t=>!closes.includes(t)))
say('closes only:', [...new Set(closes)].filter(t=>!opens.includes(t)))
say('dup opens:', opens.filter((t,i)=>opens.indexOf(t)!==i))
