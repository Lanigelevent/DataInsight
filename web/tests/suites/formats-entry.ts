import fs from 'node:fs'
import path from 'node:path'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { planChapters, chapterMessages } from '@/shared/lib/report-chapters.ts'
import { parseTableFile } from '@/shared/lib/table-file.ts'
import { limitRows } from '@/shared/lib/csv.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
setIndustry('general'); setReportStyle('indepth'); setReportType('standard')
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass=0, fail=0
const ok=(l:string,c:boolean,d='')=>{ if(c){pass++;say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++;say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

async function main() {
say('== 多格式导入 → brief → 章节 全链路 ==')
// 所有非 csv 的样本 + 用户那份 21 sheet 的真文件
const files: {name:string; path:string}[] = []
for (const f of fs.readdirSync('tests/sample')) {
  if (f.endsWith('.csv')) continue
  files.push({ name: f, path: path.join('tests/sample', f) })
}
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
const att = ATT
if (fs.existsSync(att)) files.push({ name: '21sheet.xlsx', path: att })

for (const f of files) {
  try {
    const buf = fs.readFileSync(f.path)
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
    const parsed = await parseTableFile(ab, f.name)
    const limited = limitRows(parsed.table)
    const ds: any = { name: f.name, importedAt: 1, columns: limited.columns, rows: limited.rows,
      columnTypes: limited.columnTypes, delimiter: limited.delimiter, extraSheets: parsed.extraSheets }
    const brief = buildDatasetBrief(ds)
    const target = targetLengthFor(ds, brief)
    const plan = planChapters(brief, target.chars, 'standard')
    let empty = 0
    for (let i = 0; i < plan.chapters.length; i++) {
      const msgs = chapterMessages({ system: 'S', brief, plan, index: i })
      const m = /<available_data>([\s\S]*?)<\/available_data>/.exec(msgs[1].content)
      if (!m || m[1].trim().length < 20) empty++
    }
    ok(`${f.name}：${limited.rows.length} 行 × ${limited.columns.length} 列 → brief ${brief.length} / 目标 ${target.chars} / ${plan.chapters.length} 章 / 空切片 ${empty}`,
       brief.length > 400 && plan.chapters.length >= 1 && empty === 0,
       parsed.extraSheets && parsed.extraSheets.length ? `（含 ${parsed.extraSheets.length} 张附加表）` : '')
  } catch (e) {
    ok(`${f.name} 导入失败`, false, String(e).slice(0, 100))
  }
}

say('\n== 多 sheet 的章节规划覆盖附加表 ==')
if (fs.existsSync(att)) {
  const buf = fs.readFileSync(att)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  const parsed = await parseTableFile(ab, '21sheet.xlsx')
  const limited = limitRows(parsed.table)
  const ds: any = { name: '21sheet', importedAt: 1, columns: limited.columns, rows: limited.rows,
    columnTypes: limited.columnTypes, delimiter: limited.delimiter, extraSheets: parsed.extraSheets }
  const brief = buildDatasetBrief(ds)
  ok('brief 含「其他工作表」段', brief.includes('其他工作表'), `${(parsed.extraSheets ?? []).length} 张`)
  ok('brief 含附加表明细行', /^- 「.+」：(?:\d+ 行 × \d+ 列|\d+ 个测点)/m.test(brief), '')
  // 「工作表深挖」章（模型候选池专属）能拿到自己那张表
  const plan = planChapters(brief, targetLengthFor(ds, brief).chars, 'deepdive')
  const sheetNames = [...brief.matchAll(/^- 「(.+)」：/gm)].map(m => m[1])
  ok('可提取附加表名用于候选池', sheetNames.length >= 10, `${sheetNames.length} 张`)
  // 每张表的数字都进了白名单（上一轮修过）
  const wl = /<allowed_numbers>([\s\S]*?)<\/allowed_numbers>/.exec(brief)
  ok('白名单包含附加表的数字', wl !== null && wl[1].includes('44,878'), wl ? `${(wl[1].match(/\d[\d,]*(?:\.\d+)?/g)??[]).length} 个` : '')
  ok('规模描述无小数组数', !/共 [\d.]+\.[\d] 组/.test(brief), '')
}
say(`\.结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
}
main()
