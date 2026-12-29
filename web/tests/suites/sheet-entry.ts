const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseSpreadsheet } from '@/shared/lib/spreadsheet.ts'
import { limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { splitBrief, chapterMessages, planChapters, type ChapterPlan } from '@/shared/lib/report-chapters.ts'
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

// 手工构造一个「工作表深挖」计划（与 planChaptersByModel 生成的一致）
const plan: ChapterPlan = { totalChars: 0, chapters: [
  { title: '总体概览', focus: 'x', needs: ['overview','columns'], chars: 3000, weight: 1 },
  { title: '工作表深挖：土体测斜', focus: 'y', needs: ['extraSheets'], dimension: '土体测斜', chars: 3000, weight: 1 },
  { title: '工作表深挖：墙身测斜', focus: 'y', needs: ['extraSheets'], dimension: '墙身测斜', chars: 3000, weight: 1 },
] }
let pass=0, fail=0
const ok=(l:string,c:boolean,d='')=>{ if(c){pass++;say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++;say(`FAIL  ${l}${d?` → ${d}`:''}`)} }
const sliceOf = (i:number) => {
  const msgs = chapterMessages({ system: 'S', brief, plan, index: i })
  const m = /<available_data>([\s\S]*?)<\/available_data>/.exec(msgs[1].content)
  return m ? m[1] : ''
}
say('== 「工作表深挖：土体测斜」章拿到的切片 ==')
const a = sliceOf(1)
say(`  ${a.length} 字｜${a.replace(/\n/g,' ⏎ ').slice(0, 260)}`)
ok('含该表的测点与观测日期', a.includes('751 个测点') && a.includes('758 个观测日期'), '')
ok('含该表的数值列量级', a.includes('深度') && a.includes('本次'), '')
ok('不含其他表的概要', !a.includes('「墙身测斜」') && !a.includes('「裂缝」'), '')
ok('带上了"可交叉印证"的使用提示', a.includes('交叉印证'), '')

say('\n== 「工作表深挖：墙身测斜」章拿到的切片 ==')
const b = sliceOf(2)
ok('含该表的测点与观测日期', b.includes('546 个测点'), b.slice(0,80).replace(/\n/g,' '))
ok('不含土体测斜的概要', !b.includes('751 个测点'), '')

say('\n== 维度章不再被附加表污染 ==')
// 「两指标对照」层 needs 含 group2：修好前它会被灌进 20 张表概要
const real = planChapters(brief, 120000, 'deepdive')
const twoMetric = real.chapters.findIndex(c => c.title.includes('两指标对照'))
if (twoMetric >= 0) {
  const msgs = chapterMessages({ system: 'S', brief, plan: real, index: twoMetric })
  const m = /<available_data>([\s\S]*?)<\/available_data>/.exec(msgs[1].content)
  const d = m ? m[1] : ''
  ok('两指标对照章不含任何附加表概要', !d.includes('「土体测斜」') && !d.includes('个测点 ×'), `${d.length} 字`)
  ok('两指标对照章仍含 group2 分组', d.includes('分组求和'), '')
} else { ok('找到两指标对照章', false, '没找到') }

say(`\n结果：${pass} 通过，${fail} 失败`)
}
main()
