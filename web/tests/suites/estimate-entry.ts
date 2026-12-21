import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, insightMessages } from '@/shared/lib/ai-insight.ts'
import { INDUSTRIES, setIndustry } from '@/shared/lib/industries.ts'
import { REPORT_TYPES, setReportType } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES, setReportStyle } from '@/shared/lib/report-styles.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
setIndustry('general'); setReportType('standard'); setReportStyle('professional')
const names = fs.readdirSync('tests/sample').filter(n=>n.endsWith('.csv')).map(n=>n.replace(/\.csv$/,''))
  .filter(n=>!/\b(semicolon|tsv)$/.test(n))
  .filter(n=>fs.readFileSync(`tests/sample/${n}.csv`,'utf8').split('\n').length>2)
let totalInput = 0, totalBrief = 0
const perDataset: {name:string;chars:number}[] = []
for (const name of names) {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${name}.csv`,'utf8'))
  const ds = { id:name, name:`${name}.csv`, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
  const brief = buildDatasetBrief(ds as any)
  const msgs = insightMessages(brief, '')
  const chars = msgs[0].content.length + msgs[1].content.length
  perDataset.push({ name, chars })
  totalInput += chars * 3008
  totalBrief += brief.length
}
perDataset.sort((a,b)=>b.chars-a.chars)
// 中文约 1.5 字/token（混排含英文与数字，取保守值 1.4）
const inputTokens = Math.round(totalInput / 1.4)
say(`数据集 ${names.length} 份，平均摘要 ${Math.round(totalBrief/names.length)} 字`)
say(`单份最大输入：${perDataset[0].name} ${perDataset[0].chars} 字（约 ${Math.round(perDataset[0].chars/1.4)} token）`)
say(`\n全量 123,328 份的输入总量：约 ${(inputTokens/1e6).toFixed(1)}M token`)
say(`（输出按平均 1,200 token 估算，约 ${(123328*1200/1e6).toFixed(1)}M token）`)
say(`合计约 ${((inputTokens + 123328*1200)/1e6).toFixed(1)}M token\n`)
say('分批建议（按输入 token 降序的前 5 份数据先跑）：')
for (const d of perDataset.slice(0,5)) say(`  ${d.name}: ${d.chars} 字/份 → 3008 份约 ${(d.chars*3008/1.4/1e6).toFixed(1)}M token`)
