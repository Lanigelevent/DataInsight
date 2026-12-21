import fs from 'node:fs'
import { parseDelimited, limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { planChapters } from '@/shared/lib/report-chapters.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
setIndustry('general'); setReportStyle('indepth'); setReportType('standard')
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const load = (n: string) => {
  const t = limitRows(parseDelimited(fs.readFileSync(`tests/sample/${n}.csv`, 'utf8')))
  return { name: n, columns: t.columns, rows: t.rows, columnTypes: t.columnTypes, delimiter: t.delimiter } as any
}
for (const n of ['glue', 'shuffled', 'single_col', 'tips']) {
  const ds = load(n)
  const brief = buildDatasetBrief(ds)
  const t = targetLengthFor(ds, brief)
  say(`\n===== ${n}：${ds.rows.length} 行 × ${ds.columns.length} 列 =====`)
  say(`目标 ${t.chars} 字｜规模描述：${t.scale}`)
  const plan = planChapters(brief, t.chars, 'standard')
  say(`章数 ${plan.chapters.length}：${plan.chapters.map(c => `${c.title}(${c.chars})`).join('、')}`)
  if (n === 'glue' || n === 'shuffled') {
    say('--- brief 分组段（facts 从这来）---')
    brief.split('\n').filter(l => /^按「|^规模|^- 「/.test(l)).slice(0, 14).forEach(l => say('  ' + l.slice(0, 95)))
  }
}
