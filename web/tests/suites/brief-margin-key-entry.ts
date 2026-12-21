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
const map = new Map<string, number>()
for (const line of brief.split('\n')) {
  const trimmed = line.trim()
  const simple = /^-\s*([^：:]+)[：:]\s*([+-]?[\d,]+(?:\.\d+)?)\s*(个|行|列|项|条|次)?/.exec(trimmed)
  if (simple) { if (simple[3] === undefined) { const v = Number(simple[2].replace(/,/g,'')); if (Number.isFinite(v)) map.set(simple[1].trim(), v) } continue }
  const ratio = /^-\s*([^：:]+)[：:]\s*利润率\s*([\d.]+)\s*%/.exec(trimmed)
  say(ratio ? `  比率命中: "${trimmed.slice(0,60)}" → ${ratio[1].trim()}·利润率=${ratio[2]}` : '')
  if (ratio !== null) { const l = ratio[1].trim(); const v = Number(ratio[2]); if (l !== '' && Number.isFinite(v)) map.set(`${l}·利润率`, v) }
  const grouped = /^-\s*([^：:]+)[：:]\s*合计\s*([\d,]+(?:\.\d+)?)（([\d.]+)%）/.exec(trimmed)
  if (grouped === null) continue
  const label = grouped[1].trim(); if (label === '') continue
  const total = Number(grouped[2].replace(/,/g,'')); if (Number.isFinite(total)) map.set(label, total)
  const share = Number(grouped[3]); if (Number.isFinite(share)) map.set(`${label}·占比`, share)
}
say('\n含「利润率」的 key：', [...map.keys()].filter(k => k.includes('利润率')))
