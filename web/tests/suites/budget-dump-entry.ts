import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { planBriefBudget } from '@/shared/lib/ai-insight.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
say('数据集'.padEnd(16), '行数'.padStart(6), '列数'.padStart(5), '预算'.padStart(6), '列上限'.padStart(5), '细节'.padStart(8), '分组'.padStart(4), '月度'.padStart(4), '异常'.padStart(4), '样本'.padStart(4), '白名单'.padStart(5))
for (const name of ['tips','iris','titanic','diamonds','superstore','brain_networks','wide','telco_churn']) {
  const p = `tests/sample/${name}.csv`
  if (!fs.existsSync(p)) continue
  const t = parseDelimited(fs.readFileSync(p,'utf8'))
  const ds = { id:name, name:name, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
  const b = planBriefBudget(ds as any)
  say(name.padEnd(16), String(t.rows.length).padStart(6), String(t.columns.length).padStart(5), String(b.total).padStart(6), String(b.maxColumns).padStart(5), b.detail.padStart(8), String(b.groupTopN).padStart(4), String(b.monthlyPoints).padStart(4), String(b.outlierColumns).padStart(4), String(b.sampleRows).padStart(4), String(b.listedNumbers).padStart(5))
}
