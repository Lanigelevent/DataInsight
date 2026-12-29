const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseSpreadsheet } from '@/shared/lib/spreadsheet.ts'
import { limitRows, parseNumber } from '@/shared/lib/csv.ts'
import { looksLikeIdColumn, pickDefaultColumns } from '@/shared/lib/dataset.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
setIndustry('general'); setReportStyle('indepth'); setReportType('deepdive')
async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
const buf = fs.readFileSync(ATT)
const pick = await parseSpreadsheet(buf.buffer.slice(buf.byteOffset, buf.byteOffset+buf.byteLength) as ArrayBuffer, '监测.xlsx')
const table = limitRows(pick.table)
const ds:any = { name:'监测.xlsx', importedAt:1, categoryId:'', columns:table.columns, rows:table.rows,
  columnTypes:table.columnTypes, delimiter:',', truncated:false }
say(`主表「坑外水位」：${table.rows.length} 行 × ${table.columns.length} 列`)
say('列类型分布：', JSON.stringify(table.columnTypes.reduce((m:any,t)=>{m[t]=(m[t]??0)+1;return m},{})))
say('\n前 8 列：')
for (let i=0;i<8;i++) say(`  [${i}] "${table.columns[i]}" type=${table.columnTypes[i]} 样本=${JSON.stringify((table.rows[0]??[])[i])}`)
say('\npickDefaultColumns 选的分组维度：')
const dc = pickDefaultColumns(ds)
say(`  group = [${dc.group}] "${table.columns[dc.group]}"`)
say(`  extras = ${JSON.stringify((dc.extras ?? []).map((i:number)=>`[${i}] ${table.columns[i]}`))}`)
// 逐个查 looksLikeIdColumn
say('\nlooksLikeIdColumn 判定：')
for (const name of ['757','变化速率','本次变量','点号','备注','2020-07-12']) {
  say(`  "${name}" → ${looksLikeIdColumn(name)}`)
}
// 按值看这些列
say('\n按值统计（前 200 行）：')
const targets = ['757','变化速率','本次变量','点号','备注','初始值']
const idxs = targets.map(n => table.columns.indexOf(n)).filter(i => i >= 0)
for (const i of idxs) {
  let num=0, tot=0
  for (const row of table.rows.slice(0,200)) { const c=(row[i]??'').trim(); if(c==='')continue; tot++; if(parseNumber(c)!==undefined)num++ }
  const d = new Set(table.rows.map(r=>(r[i]??'').trim()).filter(v=>v!=='')).size
  say(`  [${i}] "${table.columns[i]}" type=${table.columnTypes[i]} distinct=${d} 数值占比=${tot? (num/tot*100).toFixed(0):0}%`)
}
}
main()
