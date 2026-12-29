const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseSpreadsheet } from '@/shared/lib/spreadsheet.ts'
import { limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
setIndustry('general'); setReportStyle('indepth'); setReportType('deepdive')
async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
const buf = fs.readFileSync(ATT)
const pick = await parseSpreadsheet(buf.buffer.slice(buf.byteOffset, buf.byteOffset+buf.byteLength) as ArrayBuffer, '监测.xlsx')
const ds:any = { name:'监测.xlsx', importedAt:1, categoryId:'', columns:pick.table.columns, rows:limitRows(pick.table).rows,
  columnTypes:pick.table.columnTypes, delimiter:',', truncated:false, extraSheets:pick.extraSheets }
const brief = buildDatasetBrief(ds)
say('=== 主表「坑外水位」的分组段（看分组维度选得对不对）===')
for (const line of brief.split('\n')) {
  if (/^按「/.test(line)) say('  ' + line)
}
say('\n=== 分组段里的标签样本（浮点标签 = 把数值列当维度了）===')
const groups = brief.split('\n').filter(l => l.startsWith('- ') && /：合计 /.test(l))
const floaty = groups.filter(l => /^- -?[\d.]+：/.test(l))
say(`  分组标签共 ${groups.length} 个，其中纯数字标签 ${floaty.length} 个`)
floaty.slice(0,5).forEach(l => say('    ' + l.slice(0,70)))
say('\n=== 白名单规模 ===')
const wl = /<allowed_numbers>([\s\S]*?)<\/allowed_numbers>/.exec(brief)
say(`  ${wl ? wl[1].length : 0} 字｜列出的数字约 ${wl ? (wl[1].match(/\d[\d,]*(?:\.\d+)?/g)??[]).length : 0} 个`)
say(`  超限提示：${wl && wl[1].includes('其余') ? wl[1].match(/其余 \d+ 个数值/)?.[0] : '（未超限）'}`)
say('\n=== 附加表段的数字是否进白名单 ===')
const num = '44,878'
say(`  「${num}」在白名单段里：${wl ? wl[1].includes(num) : false}`)
say(`  在附加表段里：${brief.includes(num)}`)
}
main()
