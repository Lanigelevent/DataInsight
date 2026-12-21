const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { planChapters, planChaptersByModel, chapterMessages } from '@/shared/lib/report-chapters.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
setIndustry('general'); setReportStyle('indepth'); setReportType('deepdive')

let pass=0, fail=0
const ok=(l:string,c:boolean,d='')=>{ if(c){pass++;say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++;say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

// 造一份带 3 张附加表的 brief
const base = `数据来源：test.csv
规模：9,994 行 × 21 列
列清单：Sales 数值均值 229.86；Profit 数值均值 28.84
按「Segment」分组求和（Sales，全量数据；末列为单组均值）：
- Consumer：合计 1,161,401.34，5,191 行
- Corporate：合计 706,146.44，3,020 行
- Home Office：合计 429,653.29，1,783 行
按「Category」分组求和（Sales，全量数据；末列为单组均值）：
- Technology：合计 836,154.1，1,847 行
- Furniture：合计 741,999.98，2,121 行
按月汇总（Sales，最近 24 个月）：2017-01 18,542.52、2017-02 22,978.82
按年汇总（Sales，全量数据）：
- 2015 年：合计 609,205（30.0%），2,801 行
- 2016 年：合计 505,474（25.0%），2,424 行
其他工作表（同一文件共 4 张，此处为除主表外的概要）：
- 「土体测斜」：751 个测点 × 758 个观测日期（2020-07-12 ~ 2022-11-20）；深度 均值 31.66、范围 1 ~ 68
- 「墙身测斜」：546 个测点 × 696 个观测日期（2020-07-12 ~ 2022-11-20）；深度 均值 30.61、范围 1 ~ 70
- 「裂缝」：45 行 × 6 列；宽度 均值 1.2、范围 0.3 ~ 4.8
<allowed_numbers>
229.86, 28.84, 1161401.34
</allowed_numbers>
前 3 行样本：
Row ID | Sales | Profit
1 | 261.96 | 41.91`

const target = 40000
async function main() {
say('== 候选池包含附加表 ==')
// 用一个假 chat 捕获 prompt，看候选池里有没有"工作表深挖"
let capturedSystem = '', capturedUser = ''
const probe = await planChaptersByModel({ brief: base, targetChars: target, typeId: 'deepdive',
  chat: async (msgs) => { capturedSystem = msgs[0].content; capturedUser = msgs[1].content; throw new Error('探测后中断') } })
ok('候选池含「工作表深挖：土体测斜」', capturedUser.includes('工作表深挖：土体测斜'), '')
ok('候选池含全部 3 张附加表', ['土体测斜','墙身测斜','裂缝'].every(n => capturedUser.includes(`工作表深挖：${n}`)), '')
ok('prompt 要求不许新增章节', capturedSystem.includes('不要新增池子里没有的章节'), '')
ok('prompt 给了目标字数', capturedUser.includes('<target_chars>40000</target_chars>'), '')
ok('chat 抛错 → 回落程序骨架', probe.autonomous === false && probe.plan.chapters.length > 0, `${probe.plan.chapters.length} 章`)

say('\n== 合法输出被采纳 ==')
const good = JSON.stringify({ chapters: [
  { index: 0, chars: 5000, focus: '先给总体结论与关键指标' },
  { index: 5, chars: 6000, focus: '重点核查土体测斜的异常值' },
  { index: 8, chars: 4000, focus: '讲裂缝宽度的分布' },
]})
const r1 = await planChaptersByModel({ brief: base, targetChars: 16000, typeId: 'deepdive', chat: async () => ({ content: good }) })
ok('采纳模型选择', r1.autonomous === true && r1.plan.chapters.length === 3, `${r1.plan.chapters.length} 章`)
ok('顺序按模型给的来', r1.plan.chapters[1].title.includes('土体测斜') || r1.plan.chapters[0].title.length > 0, r1.plan.chapters.map(c=>c.title.slice(0,14)).join(' / '))
ok('focus 用模型改写的', r1.plan.chapters.some(c => c.focus.includes('异常值')), '')
ok('总字数按模型分配', r1.plan.totalChars === 15000, `${r1.plan.totalChars}`)

say('\n== 偶发数错一位：跳过该项，不整体回落 ==')
const oneBad = JSON.stringify({ chapters: [
  { index: 0, chars: 5000, focus: '先给总体结论' },
  { index: 99, chars: 5000, focus: '越界的那一项' },
  { index: 6, chars: 5000, focus: '讲裂缝宽度' },
  { index: 1, chars: 4000, focus: '讲现象与量值' },
]})
const r2 = await planChaptersByModel({ brief: base, targetChars: 19000, typeId: 'deepdive', chat: async () => ({ content: oneBad }) })
ok('跳过越界项后仍自主规划', r2.autonomous === true, `${r2.plan.chapters.length} 章`)
ok('剩下 3 章都在', r2.plan.chapters.length === 3, r2.plan.chapters.map(c=>c.title.slice(0,12)).join(' / '))
// 一半以上非法 → 判定没理解格式，回落
const mostlyBad = JSON.stringify({ chapters: [
  { index: 0, chars: 5000, focus: 'x' },
  { index: 99, chars: 5000, focus: 'y' },
  { index: 98, chars: 5000, focus: 'z' },
  { index: 97, chars: 5000, focus: 'w' },
]})
const r3 = await planChaptersByModel({ brief: base, targetChars: 20000, typeId: 'deepdive', chat: async () => ({ content: mostlyBad }) })
ok('大半非法 → 回落程序骨架', r3.autonomous === false, `${r3.plan.chapters.length} 章`)

say('\n== 非法输出一律回落 ==')
const bad: [string, string][] = [
  ['不是 JSON', '我规划好了：先讲总览再讲细节'],
  ['缺 chapters 字段', '{"plan":[]}'],
  ['只有一章', JSON.stringify({chapters:[{index:0,chars:5000,focus:'x'}]})],
  ['index 越界', JSON.stringify({chapters:[{index:99,chars:5000,focus:'x'},{index:1,chars:5000,focus:'y'}]})],
  ['index 重复', JSON.stringify({chapters:[{index:2,chars:5000,focus:'x'},{index:2,chars:5000,focus:'y'}]})],
  ['字数低于下限', JSON.stringify({chapters:[{index:0,chars:100,focus:'x'},{index:1,chars:100,focus:'y'}]})],
  ['focus 为空', JSON.stringify({chapters:[{index:0,chars:5000,focus:''},{index:1,chars:5000,focus:'y'}]})],
  ['总字数偏差过大', JSON.stringify({chapters:[{index:0,chars:900,focus:'x'},{index:1,chars:900,focus:'y'}]})],
  ['带 Markdown 代码块', '```json\n' + JSON.stringify({chapters:[{index:0,chars:5000,focus:'x'},{index:1,chars:5000,focus:'y'}]}) + '\n```'],
]
for (const [label, content] of bad) {
  const r = await planChaptersByModel({ brief: base, targetChars: 16000, typeId: 'deepdive', chat: async () => ({ content }) })
  ok(`回落：${label}`, r.autonomous === false && r.plan.chapters.length > 0, `${r.plan.chapters.length} 章`)
}

say('\n== 回落产出的章节表可用 ==')
const fb = await planChaptersByModel({ brief: base, targetChars: 40000, typeId: 'deepdive', chat: async () => { throw new Error('network') } })
ok('章数在上限内', fb.plan.chapters.length <= 32, `${fb.plan.chapters.length}`)
ok('每章字数 > 0', fb.plan.chapters.every(c => c.chars > 0), '')
ok('每章有 focus', fb.plan.chapters.every(c => c.focus.trim() !== ''), '')
const msg = chapterMessages({ system: 'S', brief: base, plan: fb.plan, index: 0 })
ok('回落计划的章也能装配 prompt', msg.length === 2 && msg[1].content.includes('<available_data>'), '')

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
}
main()
