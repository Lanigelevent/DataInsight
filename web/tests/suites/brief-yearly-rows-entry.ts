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
say('brief 年度段行：')
brief.split('\n').filter(l => /：\d{4} 年 [\d,.]+、/.test(l)).slice(0,3).forEach(l => say('  ' + l.slice(0,110)))
for (const line of [
  'Technology 2018 年低于 2015 年。',
  'Technology 2018 年的销售额低于 2015 年。',
  'Technology 2018 年的销售额低于 2015 年的销售额。',
  'Technology 2018 年高于 2016 年。',
]) {
  const r = verifyReport(`## 走势\n\n${line}`, brief)
  say(`"${line}" → ${r.relations.length} 处：${r.relations.map(x=>`${x.claimed} | ${x.expected}`).join(' ／ ')}`)
}
