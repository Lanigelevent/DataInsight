const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseSpreadsheet } from '@/shared/lib/spreadsheet.ts'
import { limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { splitBrief, chapterMessages, planChapters } from '@/shared/lib/report-chapters.ts'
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
const secs = splitBrief(brief)
say('=== brief 切段结果（ANCHORS 识别的 kind）===')
const counts = new Map<string, number>()
for (const s of secs) counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1)
for (const [k, n] of counts) say(`  ${k}: ${n} 段`)
// 「其他工作表」段落在哪个 kind 里？
const idx = secs.findIndex(s => s.text.includes('其他工作表'))
say(`\n「其他工作表」段被归进：${idx >= 0 ? secs[idx].kind : '（自成一段？不在 sections 里）'}`)
if (idx >= 0) say(`  该段前 90 字：${secs[idx].text.slice(0, 90)}`)

// 「工作表深挖：土体测斜」章能拿到什么？
const plan = planChapters(brief, 120000, 'deepdive')
const wi = plan.chapters.findIndex(c => c.title.startsWith('工作表深挖'))
say(`\n=== 程序骨架里有「工作表深挖」章吗：${wi >= 0 ? '有' : '没有（它只出现在模型候选池里）'} ===`)
if (wi >= 0) {
  const msgs = chapterMessages({ system: 'S', brief, plan, index: wi })
  const m = /<available_data>([\s\S]*?)<\/available_data>/.exec(msgs[1].content)
  const data = m ? m[1] : ''
  say(`  该章 needs: ${JSON.stringify(plan.chapters[wi].needs)}`)
  say(`  切片 ${data.length} 字｜含「751 个测点」：${data.includes('751 个测点')}｜含「土体测斜」：${data.includes('土体测斜')}`)
  say(`  切片前 200 字：${data.slice(0, 200).replace(/\n/g, ' ⏎ ')}`)
}
}
main()
