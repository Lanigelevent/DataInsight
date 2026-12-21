const store = new Map<string, string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'; import path from 'node:path'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { planChapters } from '@/shared/lib/report-chapters.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
setIndustry('general'); setReportStyle('indepth')
for (const ty of ['standard','deepdive'] as const) {
  setReportType(ty)
  const table = parseDelimited(fs.readFileSync(path.join('tests/sample','superstore.csv'),'utf8'))
  const ds:any = { id:'x', name:'superstore.csv', importedAt:1, categoryId:'', columns:table.columns, rows:table.rows,
    columnTypes:inferTypes(table.rows,table.columns.length), delimiter:',', truncated:false }
  const brief = buildDatasetBrief(ds)
  const t = targetLengthFor(ds, brief)
  const plan = planChapters(brief, t.chars, ty)
  say(`\n=== ${ty}：目标 ${t.chars} 字 → ${plan.chapters.length} 章（计划合计 ${plan.totalChars}）===`)
  for (const c of plan.chapters) say(`  ${String(c.chars).padStart(5)}  ${c.title}`)
}
