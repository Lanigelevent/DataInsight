import fs from 'node:fs'
import { parseTableFile } from '@/shared/lib/table-file.ts'
import { limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
setIndustry('general'); setReportStyle('indepth'); setReportType('standard')
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：原业务 xlsx 夹具（attachments/）不在交接包内，无法运行白名单探针'); process.exit(0) }
const buf = fs.readFileSync(ATT)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
const parsed = await parseTableFile(ab, '21sheet.xlsx')
const limited = limitRows(parsed.table)
const ds:any = { name:'21sheet', importedAt:1, columns:limited.columns, rows:limited.rows,
  columnTypes:limited.columnTypes, delimiter:limited.delimiter, extraSheets:parsed.extraSheets }
const brief = buildDatasetBrief(ds)
const wl = /<allowed_numbers>([\s\S]*?)<\/allowed_numbers>/.exec(brief)
say('白名单段长度:', wl ? wl[1].length : 'NOT FOUND')
if (wl) {
  say('前 300 字:', wl[1].slice(0, 300))
  say('数字个数:', (wl[1].match(/\d[\d,]*(?:\.\d+)?/g) ?? []).length)
  say('含 44,878:', wl[1].includes('44,878'))
}
say('\n附加表明细行样本:')
brief.split('\n').filter(l => l.startsWith('- 「')).slice(0,3).forEach(l => say('  ' + l.slice(0,120)))
}
main()
