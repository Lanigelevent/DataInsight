import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, planBriefBudget } from '@/shared/lib/ai-insight.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/brain_networks.csv','utf8'))
const ds = { id:'b', name:'brain_networks.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds as any)
const b = planBriefBudget(ds as any)
say('预算', b.total, '实际', brief.length, '倍率', (brief.length/b.total).toFixed(2))
// 分段统计
const sections = brief.split('\n')
let inColumns = false, columnChars = 0, otherChars = 0
for (const line of sections) {
  if (line.startsWith('列清单')) { inColumns = true; continue }
  if (line.startsWith('按月汇总') || line.startsWith('数据质量') || line.startsWith('异常值') || line.startsWith('按「') || line.startsWith('前 ') || line.startsWith('<allowed')) { inColumns = false }
  if (inColumns && line.startsWith('- ')) columnChars += line.length
  else otherChars += line.length
}
say('列清单部分', columnChars, '字；其它', otherChars, '字')
say('列数', t.columns.length, '平均每列', Math.round(columnChars/t.columns.length), '字')
// 看几行样本
say('\n前 5 个列统计行：')
let shown = 0
for (const line of sections) {
  if (line.startsWith('- ') && shown < 5) { say(' ', line.slice(0, 150)); shown++ }
}
