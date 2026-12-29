const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseSpreadsheet } from '@/shared/lib/spreadsheet.ts'
import { limitRows } from '@/shared/lib/csv.ts'
async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
const buf = fs.readFileSync(ATT)
const pick = await parseSpreadsheet(buf.buffer.slice(buf.byteOffset, buf.byteOffset+buf.byteLength) as ArrayBuffer, '监测.xlsx')
const t = limitRows(pick.table)
const i1 = t.columns.indexOf('点号'), i2 = t.columns.indexOf('点号_2')
say(`点号=[${i1}] 点号_2=[${i2}]`)
const v1 = new Set(t.rows.map(r=>(r[i1]??'').trim()).filter(v=>v!==''))
const v2 = new Set(t.rows.map(r=>(r[i2]??'').trim()).filter(v=>v!==''))
say(`点号 ${v1.size} 个值：${[...v1].slice(0,6).join('、')}…`)
say(`点号_2 ${v2.size} 个值：${[...v2].slice(0,6).join('、')}…`)
say(`交集 ${new Set([...v1].filter(x=>v2.has(x))).size} 个`)
say(`\n结论：${v1.size === v2.size && new Set([...v1].filter(x=>v2.has(x))).size === v1.size ? '完全相同（该去重）' : '不同的一组测点（保留合理）'}`)
}
main()
