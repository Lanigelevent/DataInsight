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
// 复刻 extractLabelValues
const map = new Map<string, number>()
for (const line of brief.split('\n')) {
  const trimmed = line.trim()
  const simple = /^-\s*([^：:]+)[：:]\s*([+-]?[\d,]+(?:\.\d+)?)/.exec(trimmed)
  if (simple) { const v = Number(simple[2].replace(/,/g,'')); if (Number.isFinite(v)) map.set(simple[1].trim(), v); continue }
  const grouped = /^-\s*([^：:]+)[：:]\s*合计\s*([\d,]+(?:\.\d+)?)（([\d.]+)%）/.exec(trimmed)
  if (grouped === null) continue
  const label = grouped[1].trim()
  if (label === '') continue
  const total = Number(grouped[2].replace(/,/g,''))
  if (Number.isFinite(total)) map.set(label, total)
  const share = Number(grouped[3]); if (Number.isFinite(share)) map.set(`${label}·占比`, share)
  const mean = /单组均值\s*([\d,]+(?:\.\d+)?)/.exec(trimmed)
  if (mean !== null) { const v = Number(mean[1].replace(/,/g,'')); if (Number.isFinite(v)) map.set(`${label}·单组均值`, v) }
}
say('值为 1167 的标签：', [...map.entries()].filter(([,v]) => v === 1167).map(([k]) => k))
say('含 West / East 的标签：', [...map.keys()].filter(k => k.startsWith('West') || k.startsWith('East')))
say('\n标签总数:', map.size, '｜前 12 个：', [...map.entries()].slice(0, 12).map(([k,v])=>`${k}=${v}`).join('、'))
