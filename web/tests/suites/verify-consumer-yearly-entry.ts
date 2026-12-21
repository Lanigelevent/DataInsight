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
// 复刻 extractLabelValues 看 Consumer 相关条目
const map = new Map<string, number>()
for (const line of brief.split('\n')) {
  const trimmed = line.trim()
  const simple = /^-\s*([^：:]+)[：:]\s*([+-]?[\d,]+(?:\.\d+)?)\s*(个|行|列|项|条|次)?/.exec(trimmed)
  if (simple) {
    if (simple[3] === undefined) { const v = Number(simple[2].replace(/,/g,'')); if (Number.isFinite(v)) map.set(simple[1].trim(), v) }
    continue
  }
  const ymLabel = /^-\s*([^：:]+)[：:]/.exec(trimmed)?.[1]?.trim() ?? ''
  if (ymLabel !== '') for (const ym of trimmed.matchAll(/((?:19|20)\d{2})\s*年\s*([\d,]+(?:\.\d+)?)/g)) {
    const v = Number(ym[2].replace(/,/g,'')); if (Number.isFinite(v)) map.set(`${ymLabel}·${ym[1]}`, v)
  }
  const ratio = /^-\s*([^：:]+)[：:]\s*利润率\s*([\d.]+)\s*%/.exec(trimmed)
  if (ratio !== null) { const l=ratio[1].trim(); const v=Number(ratio[2]); if (l!=='' && Number.isFinite(v)) map.set(`${l}·利润率`, v) }
  const grouped = /^-\s*([^：:]+)[：:]\s*合计\s*([\d,]+(?:\.\d+)?)（([\d.]+)%）/.exec(trimmed)
  if (grouped === null) continue
  const label = grouped[1].trim(); if (label === '') continue
  const total = Number(grouped[2].replace(/,/g,'')); if (Number.isFinite(total)) map.set(label, total)
  const share = Number(grouped[3]); if (Number.isFinite(share)) map.set(`${label}·占比`, share)
  const mean = /单组均值\s*([\d,]+(?:\.\d+)?)/.exec(trimmed)
  if (mean !== null) { const v = Number(mean[1].replace(/,/g,'')); if (Number.isFinite(v)) map.set(`${label}·单组均值`, v) }
}
say('Consumer 相关：', [...map.entries()].filter(([k]) => k.startsWith('Consumer')).map(([k,v])=>`${k}=${v}`).join('、'))
say('\n年度条目数：', [...map.keys()].filter(k => /·(19|20)\d{2}$/.test(k)).length)
say('年度条目样例：', [...map.entries()].filter(([k]) => /·(19|20)\d{2}$/.test(k)).slice(0,5).map(([k,v])=>`${k}=${v}`).join('、'))
