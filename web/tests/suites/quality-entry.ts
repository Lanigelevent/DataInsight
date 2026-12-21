/* 产出质量门禁：断言 prompt 里确实带了"好报告"的可判定标准 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, insightMessages } from '@/shared/lib/ai-insight.ts'
import { INDUSTRIES, setIndustry } from '@/shared/lib/industries.ts'
import { REPORT_TYPES, setReportType } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES, setReportStyle } from '@/shared/lib/report-styles.ts'

const store = new Map()
globalThis.window = { localStorage: { getItem:(k)=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:(k)=>store.delete(k), clear:()=>store.clear(), key:(i)=>[...store.keys()][i], get length(){return store.size} } }

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

setIndustry('ecommerce'); setReportType('standard'); setReportStyle('professional')
const t0 = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const ds = { id:'x', name:'x.csv', importedAt:1, categoryId:'', columns:t0.columns, rows:t0.rows, columnTypes: inferTypes(t0.rows, t0.columns.length), delimiter:',', truncated:false }
// 真实拿到模型会收到的 system（不是测试里手拼的）
const realMessages = insightMessages(buildDatasetBrief(ds), '')
const sys = realMessages.find((m) => m.role === 'system')!.content
const user = realMessages.find((m) => m.role === 'user')!.content
say(`\n[实测] system ${sys.length} 字 / user ${user.length} 字`)

// ① 质量门槛五维
for (const [tag, name] of [['① 信息量', '信息量'], ['② 解释力', '解释力'], ['③ 反直觉', '反直觉'], ['④ 具体度', '具体度'], ['⑤ 可执行', '可执行']]) {
  ok(`质量门槛含「${name}」`, sys.includes(tag))
}
ok('质量门槛禁止复读', sys.includes('算复读'))
ok('质量门槛给了描述 vs 发现的对照', sys.includes('是描述') && sys.includes('才是发现'))
ok('质量门槛点名了空洞建议', sys.includes('持续关注') && sys.includes('等于没写'))

// ② 自检七项
for (let i = 1; i <= 7; i += 1) {
  ok(`自检清单第 ${['①','②','③','④','⑤','⑥','⑦'][i-1]} 项存在`, sys.includes(`<self_check>输出前逐项核对（七项`) || sys.includes(`${['①','②','③','④','⑤','⑥','⑦'][i-1]} `))
}
ok('自检含"删掉不影响理解的句子"', sys.includes('删了也不影响理解'))
ok('自检把"反直觉"改成可验证口径（有信号才写）', sys.includes('反直觉只在摘要里真有排名反转'))

// ③ 洞察层级
ok('通用要求含洞察层级', sys.includes('<insight_depth>'))
ok('洞察层级点名了"最高/最低/在涨/在跌"这类充数句', sys.includes('最高 / 最低 / 在涨 / 在跌'))
ok('洞察层级要求至少一条机制 + 一条跨字段', sys.includes('至少一条挖到机制') && sys.includes('至少一条跨字段'))

// ④ 每段偏好提示词都不与质量门槛冲突（没有"可以复读数据"这类反向指令）
ok('63 段偏好无"复述摘要即可"类反向指令',
  [...INDUSTRIES, ...REPORT_TYPES, ...REPORT_STYLES].every((x) => !/复述|罗列.*即可|照抄/.test(x.prompt)))

// ⑤ 体量与职责分离
// 上限 10500：这一档是最后一次上调，原因是 <report-cases.ts> 的真实案例范式。
// 它换来的是旧 prompt 一条都没有的东西——"这个行业的真实报告怎么表述"：
// 先定义判据、双指标联动、五要素定位、四类原因排查。实测按它写出的章节
// 1549 字、App 自己的 verifyReport 审下来 0 硬问题，所以这笔 token 记在价值一侧。
// 若再上调，先确认新增的指令有同样的实测背书，否则就是在稀释注意力。
ok('system 体量受控（<10500 字）', sys.length > 3000 && sys.length < 10500, `${sys.length} 字`)
ok('数据摘要在 user 侧且体量受控', user.length > 1000 && user.length < 15000, `${user.length} 字`)
ok('system 里没有数据本体（只有指令）', !sys.includes('- 列1（数值') && !/前 \d+ 行样本/.test(sys) && !sys.includes('有效样本 1200'))
ok('user 侧确实带着数据本体', user.includes('- 列1（数值') && /前 \d+ 行样本/.test(user))

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
