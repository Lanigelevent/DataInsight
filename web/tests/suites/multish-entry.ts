const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'; import path from 'node:path'
import { parseSpreadsheet } from '@/shared/lib/spreadsheet.ts'
import { limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
setIndustry("general"); setReportStyle("indepth")
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
const buf = fs.readFileSync(ATT)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
let lastStage = ''
const t0 = Date.now()
async function main() {
const pick = await parseSpreadsheet(ab, '监测.xlsx', (d, t, cur) => { lastStage = `${d}/${t} ${cur}` })
say(`解析 ${((Date.now()-t0)/1000).toFixed(1)}s｜主表「${pick.sheet}」｜附加表 ${pick.extraSheets.length} 张`)
const ds: any = { name:'监测.xlsx', importedAt:1, categoryId:'', columns:pick.table.columns, rows:limitRows(pick.table).rows,
  columnTypes:pick.table.columnTypes, delimiter:',', truncated:false, extraSheets:pick.extraSheets }
for (const ty of ['standard','deepdive'] as const) {
  setReportType(ty)
  const brief = buildDatasetBrief(ds)
  const t = targetLengthFor(ds, brief)
  say(`${ty}：brief ${brief.length} 字｜目标 ${t.chars} 字｜facts ${t.scale.match(/约 (\d+) 条/)?.[1]}`)
}
const brief = buildDatasetBrief(ds)
const seg = brief.split('\n').filter(l => l.startsWith('- 「'))
say(`\n其他工作表段 ${seg.length} 行，前 4 行：`)
seg.slice(0,4).forEach(l => say('  ' + l.slice(0, 150)))
}

main()
