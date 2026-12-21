const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
setIndustry('saas'); setReportStyle('professional'); setReportType('deepdive')
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds:any = { id:'s', name:'orders.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows,
  columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds)
// 抓可引用的分组与统计
say('=== 可引用事实（Segment 分组）===')
brief.split('\n').filter(l => /^按「Segment」分组求和（Sales/.test(l) || /^按「Segment」分组求和（Profit/.test(l)).forEach(l => say('  ' + l))
say('\n=== 行数与列统计样本 ===')
brief.split('\n').filter(l => /^(规模|列清单|数据质量)/.test(l)).slice(0,3).forEach(l => say('  ' + l.slice(0,180)))
say('\n=== 单组均值段 ===')
brief.split('\n').filter(l => /单组均值/.test(l)).slice(0,1).forEach(l => say('  ' + l.slice(0,150)))
