const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseSpreadsheet } from '@/shared/lib/spreadsheet.ts'
import { limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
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

// 我代替模型，只按 brief 的「土体测斜」概要写一章
const seg = brief.split('\n').find(l => l.includes('「土体测斜」')) ?? ''
say('本章可用的概要：\n  ' + seg.slice(0, 400) + '\n')
const chapter = `## 工作表深挖：土体测斜

这张表是整套监测里体量最大的一项：751 个测点、758 个观测日期，跨度从 2020-07-12 到 2022-11-20（依据：其他工作表概要）。两年四个月的连续观测，测点数是墙身测斜（546 个）的 1.38 倍（751 ÷ 546 = 1.375），也是全部监测项里覆盖最广的一类。

深度的分布值得先说：全部测点的深度均值 31.66，范围 1 ~ 68（依据：其他工作表概要）。均值落在区间中段偏上，说明测点不是均匀铺在浅层，而是明显偏向中深部——这与围护结构需要重点监控的位置一致。

真正需要关注的是本次位移的量级：均值 -0.2，范围 -1.58 ~ 1.27（依据：其他工作表概要）。均值接近 0 而两端各有约 1.3 ~ 1.6 的偏离，说明大多数测点本次变动很小，但存在少数测点朝两个方向都有明显位移。初始值一列均值 0、范围 0 ~ 0，即所有测点的初始读数都记为零——这是"以初始观测为基准"的常规做法，后续所有数值都是相对基准的变化量，因此 -1.58 与 1.27 应理解为相对初始状态的位移，不是绝对坐标。

本次累计的均值是 365.86，范围 -22.05 ~ 44,878（依据：其他工作表概要）。这里有一个必须指出的口径问题：累计变化的均值 365.86、上限 44,878，与本次变化的均值 -0.2、上限 1.27 差了四五个数量级，两者不可能是同一个量纲。合理的解释是「本次累计」记录的是累计观测次数或累计天数一类的计数，而不是位移量；也可能是该列混入了非位移字段。在核实列含义之前，本章不对 365.86 做任何位移解读——把它当位移讲会是严重的口径错误。

本章能给出的结论因此只有两条：其一，土体测斜的测点覆盖最广（751 个）、观测周期最长（758 期），是这套监测的主干；其二，本次位移的量级在 ±1.6 以内，未见本章可判定的异常集中。至于"哪些测点超限""异常是否随时间加剧"，需要按测点与按日期展开的行级明细，概要给不出——那已超出本章的数据范围。`

const r = verifyReport(chapter, brief)
say(`\n=== 校验结果 ===`)
say(`字数 ${chapter.replace(/\s/g,'').length}｜摘要可引用数字 ${r.briefNumbers} 个`)
say(`未溯源 ${r.unsourced.length}｜算式待确认 ${r.formula.length}｜算不通 ${r.arithmetic.length}｜关系 ${r.relations.length}｜字段 ${r.fields.length}`)
for (const u of r.unsourced) say(`  未溯源: ${u.raw} → ${u.context ?? ''}`)
for (const a of r.arithmetic) say(`  算不通: ${a.expression} = ${a.claimed}（实际 ${a.actual}）`)
for (const f of r.fields) say(`  字段: ${f.name}`)
const hard = r.unsourced.length + r.arithmetic.length + r.relations.length + r.fields.length
say(hard === 0 ? '\n✅ 0 硬问题' : `\n❌ ${hard} 个硬问题`)
}
main()
