import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds:any = { id:'s', name:'s.csv', importedAt:1, columns:t.columns, rows:t.rows,
  columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds)
// 先测正则本身
const pure = /(.{1,24}?)\s*(高于|低于|领先|落后于|多于|少于)\s*(.{1,24}?)(?:[。，、；！？\s]|$)/
for (const probe of ['Consumer 的利润率高于 Corporate。', 'Consumer 的利润率高于 Corporate，后续内容。']) {
  const m = pure.exec(probe)
  say(`正则测试 "${probe}" →`, m ? `[${m[1]}] [${m[2]}] [${m[3]}]` : '不匹配')
}
say('')
for (const line of [
  'Consumer 的利润率高于 Corporate。',
  'Consumer 的利润率高于 Corporate，后续内容。',
  'Consumer 的利润率领先 Home Office。',
  'Consumer 的利润率领先 Home Office，位居三类之首。',
]) {
  const r = verifyReport(`## 排序\n\n${line}`, brief)
  say(`"${line}"`)
  say(`  relations: ${r.relations.length} → ${r.relations.map(x=>`${x.claimed} | ${x.expected}`).join(' ／ ')}`)
}
// 直接查 map 有没有 Home Office·利润率
const m = new Map<string, number>()
for (const l of brief.split('\n')) {
  const tr = l.trim()
  const ratio = /^-\s*([^：:]+)[：:]\s*利润率\s*([\d.]+)\s*%/.exec(tr)
  if (ratio) m.set(`${ratio[1].trim()}·利润率`, Number(ratio[2]))
}
say('\n利润率条目：', [...m.entries()].filter(([k]) => k.startsWith('Consumer') || k.startsWith('Home') || k.startsWith('Corporate')).map(([k,v])=>`${k}=${v}`).join('、'))
