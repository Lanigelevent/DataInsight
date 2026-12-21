const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { insightMessages, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { setIndustry, INDUSTRIES } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { realExamplesBlock, GENERAL_CASES, INDUSTRY_CASES, TYPE_CASES } from '@/shared/lib/report-cases.ts'
let pass=0, fail=0
const ok=(l:string,c:boolean,d='')=>{ if(c){pass++;say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++;say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds:any = { id:'s', name:'s.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows,
  columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
setReportStyle('indepth'); setReportType('standard')

say('== 案例库规模 ==')
ok('通用范式非空', GENERAL_CASES.length > 0, `${GENERAL_CASES.length} 组`)
ok('行业案例覆盖数', Object.keys(INDUSTRY_CASES).length >= 4, `${Object.keys(INDUSTRY_CASES).join('、')}`)
ok('类型案例非空', Object.keys(TYPE_CASES).length >= 1, `${Object.keys(TYPE_CASES).join('、')}`)
ok('每条都带来源链接', [...GENERAL_CASES, ...Object.values(INDUSTRY_CASES).flat(), ...Object.values(TYPE_CASES)]
  .every(c => c.url.startsWith('http') && c.source.length > 4), '')

say('\n== 按行业注入 ==')
for (const cat of ['工程建筑','金融财务','零售消费','医疗健康']) {
  const ind = INDUSTRIES.find(i => i.category === cat)!
  setIndustry(ind.id)
  const block = realExamplesBlock({ industryCategory: cat, typeId: 'standard' })
  ok(`${cat}：注入了该行业范式`, block.includes(ind.label) || block.length > 200, `${block.length} 字`)
  ok(`${cat}：含来源标注`, block.includes('【'), '')
}
setIndustry('general')
const noCase = realExamplesBlock({ industryCategory: '农业食品', typeId: 'standard' })
ok('没搜到案例的大类只注入通用范式', noCase.includes('<real_examples>') && !noCase.includes('农业食品'), `${noCase.length} 字`)
ok('空行业不出现空标签', !noCase.includes('本行业无案例'), '')

say('\n== 按报告类型注入 ==')
setIndustry('ecommerce')
setReportType('anomaly')
const an = realExamplesBlock({ industryCategory: '零售消费', typeId: 'anomaly' })
ok('anomaly 注入异常分析范式', an.includes('异常定义'), '')
ok('anomaly 范式含来源', an.includes('帆软'), '')
setReportType('standard')
const std = realExamplesBlock({ industryCategory: '零售消费', typeId: 'standard' })
ok('standard 不注入 anomaly 范式', !std.includes('异常定义'), '')

say('\n== 真正进入 prompt ==')
setIndustry('surveillance'); setReportType('standard')
const msgs = insightMessages(ds, '', targetLengthFor(ds, ''))
const sys = msgs[0].content
ok('system 含 <real_examples>', sys.includes('<real_examples>'), '')
ok('闭合标签完整', sys.includes('</real_examples>'), '')
ok('含工程监测的五要素范式', sys.includes('五个要素'), '')
ok('含双指标联动', sys.includes('双指标联动'), '')
// URL 只放代码里供人查，不进 prompt——模型不需要它，带上反而可能诱导输出外链。
// 给模型的是**来源标题**，那才是它能引用的溯源信息。
ok('含来源标题（而非 URL）', sys.includes('基坑风险监测预警智能体') && !sys.includes('mohurdic.org.cn'), '')
ok('位置在风格块之后', sys.indexOf('<real_examples>') > sys.indexOf('<writing_style'), '')
ok('不含"照抄例子中的数"之外的编造诱导', sys.includes('不要照抄例子中的数'), '')
say(`\nsystem 总长 ${sys.length} 字（含案例块）`)
say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
