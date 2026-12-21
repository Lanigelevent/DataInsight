import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { planChapters, chapterMessages } from '@/shared/lib/report-chapters.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
setIndustry('general'); setReportStyle('indepth')
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'s', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
const brief = buildDatasetBrief(ds)

for (const ty of ['standard','deepdive'] as const) {
  setReportType(ty)
  const target = targetLengthFor(ds, brief)
  const plan = planChapters(brief, target.chars, ty)
  say(`\n=== ${ty}：目标 ${target.chars} 字 / ${plan.chapters.length} 章 ===`)
  say('  章标题'.padEnd(38) + '目标字'.padStart(7) + '数据切片'.padStart(9) + '倍数'.padStart(7))
  let worst = 99, worstName = ''
  plan.chapters.forEach((c, i) => {
    const msgs = chapterMessages({ system: 'S', brief, plan, index: i })
    // 数据切片 = user 里 <available_data> 段（去掉白名单与资料）
    const m = /<available_data>([\s\S]*?)<\/available_data>/.exec(msgs[1].content)
    const slice = (m ? m[1] : msgs[1].content).length
    const ratio = c.chars / Math.max(slice, 1)
    if (ratio < worst) { worst = ratio; worstName = c.title }
    const flag = ratio > 40 ? '  ← 偏薄' : ''
    say(`  ${c.title.slice(0, 34).padEnd(34)} ${String(c.chars).padStart(7)} ${String(slice).padStart(9)} ${ratio.toFixed(1).padStart(6)}×${flag}`)
  })
  say(`  → 最薄的一章：${worstName}（${worst.toFixed(1)}×）`)
}
