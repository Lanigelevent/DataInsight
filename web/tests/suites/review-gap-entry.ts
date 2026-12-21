/* 交叉审查发现的三个缺口的回归断言 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, insightMessages } from '@/shared/lib/ai-insight.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'

const store = new Map()
globalThis.window = { localStorage: { getItem:(k)=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:(k)=>store.delete(k), clear:()=>store.clear(), key:(i)=>[...store.keys()][i], get length(){return store.size} } }
let pass=0, fail=0
const ok=(l,c,d='')=>{ if(c){pass++; say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++; say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

setIndustry('ecommerce'); setReportType('standard'); setReportStyle('professional')
const t = parseDelimited(fs.readFileSync('tests/sample/superstore-subset.csv','utf8'))
const d = { id:'x', name:'x.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes: inferTypes(t.rows, t.columns.length), delimiter:',', truncated:false }
const sys = insightMessages(buildDatasetBrief(d), '').find(m=>m.role==='system')!.content

say('\n【缺口 1】极值必须先定性（真值 vs 错值，结论相反）')
ok('prompt 要求剔除前给极值定性', sys.includes('剔除前必须先给极值定性'))
ok('列出两种定性（录入错误 / 真实业务事实）', sys.includes('录入错误') && sys.includes('真实发生的业务事实'))
ok('明确"没查清不许断言被低估/高估"', sys.includes('没查清就断言"真实水平被低估/高估"是错的'))

say('\n【缺口 2】派生统计纪律（不能把整体统计搬到子集）')
ok('有 <derived_stats> 段', sys.includes('<derived_stats>'))
ok('明确派生统计需要新聚合', sys.includes('那就是一个新的聚合'))
ok('点名了易错的三类（参与促销/活跃用户/已完成订单）', sys.includes('参与促销') && sys.includes('活跃用户'))
ok('要求写出算式供复核', sys.includes('推导时必须写明算式'))
ok('给了算式范例', /\(\d+\.\d+×\d+ \+ \d+\.\d+\) ÷ \d+ = \d+\.\d+/.test(sys))
ok('写不出算式=编的', sys.includes('写不出算式的数字就是编的'))

say('\n【缺口 3】数值列用尽 + 自检升级为九项')
ok('自检为九项', sys.includes('九项，逐项打勾再交'))
ok('自检①要求"或写出算式"', sys.includes('要么按 <derived_stats> 写出了算式'))
ok('自检⑧限定为最相关的 3 个数值列', sys.includes('与结论最相关的 3 个数值列必须用上'))
ok('自检⑨保留"回答不了的问题"', sys.includes('这份数据回答不了、但读者最关心的问题'))

say('\n【回归】其余规则未被破坏')
ok('quality_bar 仍是六维', ['① 信息量','② 解释力','③ 反直觉','④ 具体度','⑤ 可执行','⑥ 取舍'].every(x=>sys.includes(x)))
ok('methodology 仍是七条', ['① 辛普森','② 基数效应','③ 样本量','④ 季节性','⑤ 相关不等于因果','⑥ 异常值影响','⑦ 分布过于均等'].every(x=>sys.includes(x)))
ok('typо"」" 已修（方法结尾是引号）', !sys.includes('占比」.</methodology>'))
ok('体量受控 <10500', sys.length > 4000 && sys.length < 10500, `${sys.length} 字`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
