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
function load(n: string) {
  const t = parseDelimited(fs.readFileSync(path.join('tests/sample', n + '.csv'), 'utf8'))
  return { name: n, columns: t.columns, rows: t.rows, columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', importedAt: 1 } as any
}
say('== 各数据集 × 最激进的类型/风格 ==')
for (const name of ['tips','iris','titanic','superstore','brain_networks','diamonds','airpassengers','alltext']) {
  let best = 0, bestType = ''
  for (const ty of ['standard','deepdive','trend','compare','anomaly','quality'] as const) {
    setReportType(ty)
    const brief = buildDatasetBrief(load(name))
    const t = targetLengthFor(load(name), brief)
    if (t.chars > best) { best = t.chars; bestType = ty }
  }
  setReportType(bestType as any)
  const brief = buildDatasetBrief(load(name))
  const plan = planChapters(brief, best, bestType)
  const sizes = plan.chapters.map(c => c.chars)
  say(`${name.padEnd(16)} ${String(best).padStart(6)} 字 / ${String(plan.chapters.length).padStart(2)} 章 / 每章 ${Math.min(...sizes)}~${Math.max(...sizes)}（${bestType}）`)
}
