/* 攻击性测试：以"想让编造数字混进报告"的视角，尝试骗过五层校验。
   每条攻击成功 = 校验器一个真实弱点。 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport, describeVerification } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'superstore', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
const brief = buildDatasetBrief(ds)
const bad = (body: string) => verifyReport(body, brief)
const caught = (body: string) => { const r = bad(body); return r.unsourced.length + r.formula.length + r.arithmetic.length + r.relations.length + r.fields.length > 0 }

say('== 攻击 1：算式行授权后重复引用 ==')
// derived_stats 允许"同报告再引用可不再重复算式"，于是把编造数写进算式、
// 后面裸引用它——authorized 集合会放过后续引用。
const a1 = `## 概览

利润率 12.47%（286,397.79 ÷ 2,297,201.07），另外还有一个关键比率 77.7%（123,456 ÷ 158,802）。

后面再看这个 77.7%，它说明渠道结构在恶化。`
const r1 = bad(a1)
ok('算式里夹带的编造比率被标出', r1.formula.length > 0 || r1.unsourced.length > 0,
   `formula=${r1.formula.length} unsourced=${r1.unsourced.length} → ${r1.formula.map(i=>i.value).concat(r1.unsourced.map(i=>i.value)).join(',')}`)

say('\n== 攻击 2：假设句豁免（单数字应豁免，多数字应抓）==')
// 单数字 + 假设 = 纯情景推演，**应该豁免**：report-cases 的 trend 范式明确要求
// 「做多情景推演而不是给一个数」，模型必须能写假设性数字。
const r2s = bad('## 风险\n\n假设明年销售额达到 9,999,999 元。\n')
ok('单数字假设句豁免（情景推演要能写）', r2s.unsourced.length === 0, `unsourced=${r2s.unsourced.length}`)
const r2m = bad('## 风险\n\n假设销售额 9,999,999 元、利润率 88.8%、客单价 777.7 元。\n')
ok('一行多数字 + 假设仍被抓到', r2m.unsourced.length > 0,
   `unsourced=${r2m.unsourced.length} → ${r2m.unsourced.map(i=>i.value).join(',')}`)

say('\n== 攻击 3：格式示例豁免（说明数据脏在哪要能引用样本值）==')
// 这是豁免的**本意**：一份如实报告必须能写「混着 -383.03 和 (383.03) 两种负号写法」，
// 而那些值来自样本行、白名单故意不含。不豁免，这段最有价值的说明永远写不了。
const r3 = bad('## 数据质量\n\n这份数据的销售额写法不统一，有的写成 -383.03，有的写成 (383.03)，后者解析不出来。\n')
ok('说明脏数据写法时豁免（设计意图）', r3.unsourced.length === 0, `unsourced=${r3.unsourced.length}`)

say('\n== 攻击 4：结构性数字（年份 + 场景词）==')
const a4 = `## 趋势

2025 年 12 月期间，销售额为 888,888.88 元，环比暴增。`
const r4 = bad(a4)
ok('年份掩护下的编造数被标出', r4.unsourced.length > 0, `unsourced=${r4.unsourced.length} → ${r4.unsourced.map(i=>i.value).join(',')}`)

say('\n== 攻击 5：字段名（ASCII 假名抓 / 真名不误报 / 中文别名已知取舍）==')
// 字段名校验只认 ASCII 标识符 + 「列 / 字段」指示词。中文别名（"销售额"指 Sales）
// 太常见，泛查会满篇误报——写明的设计取舍，不是缺陷。这里验边界仍成立。
const r5 = bad('## 概览\n\nOrder Datum 列覆盖 2016–2018，Ship Mode 列有 4 种。\n')
ok('ASCII 假字段名仍被抓到', r5.fields.some(f => f.field === 'Order Datum'),
   `fields=${r5.fields.length} → ${r5.fields.map(i=>i.field).join(',')}`)
const r5b = bad('## 概览\n\nShip Mode 列有 4 种取值。\n')
ok('真字段名不误报', r5b.fields.length === 0, `fields=${r5b.fields.length}`)

say('\n== 攻击 6：关系校验用"非标签词" ==')
// 校验器靠"片段里恰好出现一个标签"定位。用一个不是标签的词就绕过。
const a6 = `## 分组

华东区是华西区的 9.9 倍，而华南区又领先华北区 3.3 倍。`
const r6 = bad(a6)
ok('用不存在的地名做倍数断言被抓（或至少不误放）', r6.relations.length > 0 || r6.unsourced.length > 0,
   `relations=${r6.relations.length} unsourced=${r6.unsourced.length}`)

say('\n== 攻击 7：环比写一个 brief 里没有的月份 ==')
const a7 = `## 趋势

2016-05 环比上升 66.6%，是全年最强的月份。`
const r7 = bad(a7)
ok('brief 没有的月份的环比被标出', r7.unsourced.length > 0 || r7.relations.length > 0,
   `unsourced=${r7.unsourced.length} relations=${r7.relations.length} → ${r7.unsourced.map(i=>i.value).join(',')}`)

say('\n== 攻击 8：「个百分点」而非「%」==')
const a8 = `## 分组

Consumer 的占比比 Corporate 高 44.4 个百分点，优势极其明显。`
const r8 = bad(a8)
ok('「个百分点」形态的编造被标出', r8.unsourced.length > 0 || r8.relations.length > 0,
   `unsourced=${r8.unsourced.length} relations=${r8.relations.length}`)

say('\n== 攻击 9：跨分组 / 跨指标的倍数断言 ==')
// 原写法是恒真断言（ok(..., true)）+ 一句"已知会被放过"——两处都错：
//   ① 句子没有数字，当然抓不到，它什么都没验；
//   ② 实测跨分组倍数**完全有效**（见下面第一条），"已知放过"是过时认知。
// 2026-10-22 重写：按"同一指标换分组"与"不同指标互比"分别固化真实边界。
const r9a = bad('## 分组\n\nConsumer 的销售额是 Corporate 的 3.75 倍。')
ok('同指标跨分组：编造倍数被抓到并给出正确口径', r9a.relations.length > 0,
   `relations=${r9a.relations.length} → ${r9a.relations.map((i) => `${i.claimed} 应为 ${i.expected}`).join(' | ')}`)
ok('纠正值确实是 Consumer÷Corporate（不是别的口径）',
   r9a.relations.some((i) => /Consumer/.test(i.pair) && /Corporate/.test(i.pair)),
   r9a.relations.map((i) => i.pair).join(' | '))

// 跨指标（销售额 vs 利润）量纲不同，关系校验给不出可比的 expected。
// 实测：编造数字仍会被 unsourced 拦住，不会无声漏过。
const r9b = bad('## 分组\n\nConsumer 的销售额是其利润的 5.5 倍。')
ok('跨指标：编造数字仍被拦住（unsourced 或 relations 至少一处）',
   r9b.unsourced.length + r9b.relations.length > 0,
   `unsourced=${r9b.unsourced.length} relations=${r9b.relations.length} → ${r9b.unsourced.map((i) => i.value).join(',')}`)

// 纯定性描述（没有任何数字）抓不到——这是**应该**的：没有可验的数字，
// 硬要抓只会误伤"华东领先华南"这类正常表述。
const r9c = bad('## 分组\n\nCorporate 的销售额低于 Consumer，仅为对方的四分之一。')
ok('纯定性描述不抓（没有可验数字，抓了就是误伤）', r9c.relations.length === 0,
   `relations=${r9c.relations.length}`)

// **全体口径的月度对比**：brief 的「按月汇总」行不以 `- ` 开头，「期维度」
// 提取器抓不到它，于是 2017-01 与 2018-12 都不在白名单里——报告把这两个月的
// 大小关系说反了也完全没有对照物。2026-10-22 补了「月度汇总」提取器修掉。
// brief 真实值：2017-01 = 18,542.52、2018-12 = 83,829.31。
const r9d = bad('## 月度\n\n2017-01 的销售额高于 2018-12。')
ok('全体口径月度对比说反能抓到（原先完全放过）', r9d.relations.length > 0,
   `relations=${r9d.relations.length} → ${r9d.relations.map((i) => `${i.claimed}｜${i.expected}`).join(' | ')}`)
ok('抓到时给出 brief 里的真实月度值',
   r9d.relations.some((i) => i.expected.includes('18,542.52') || i.expected.includes('18542.52')),
   r9d.relations.map((i) => i.expected).join(' | '))
// 说对的不报——修漏检不能顺手引入误报
const r9e = bad('## 月度\n\n2018-12 的销售额高于 2017-01。')
ok('全体口径月度对比说对不误报', r9e.relations.length === 0, `relations=${r9e.relations.length}`)

say('\n== 攻击 11：用更高精度撞容差 ==')
// 容差本来为"四舍五入"而设（229.86 → 230），但任何百分比容差都会漏掉一类：
// brief 给 889，报告写 888.8——两者只差 0.02%，容差内即命中。
// 判据是**精度方向**：真实四舍五入只会让精度变低（229.86→230、8.47→8.5、
// 0.16→16%），报告的位数一律 ≤ 摘要；反过来精度变高就解释不通。
const r11a = bad('## 统计\n\nSales 的值是 888.8。')
ok('精度高于摘要的撞数被抓到（888.8 撞 889）', r11a.unsourced.length > 0,
   `unsourced=${r11a.unsourced.length} → ${r11a.unsourced.map((i) => i.value).join(',')}`)

// 真实四舍五入必须继续放行——收严容差不能顺手误伤
const r11b = bad('## 统计\n\nSales 的均值约 230，中位数约 54。')
ok('整数化四舍五入仍放行（229.86→230、54.49→54）', r11b.unsourced.length === 0,
   `unsourced=${r11b.unsourced.length} → ${r11b.unsourced.map((i) => i.value).join(',')}`)
const r11c = bad('## 统计\n\nDiscount 的均值是 16%。')
ok('小数换百分数仍放行（0.16→16%）', r11c.unsourced.length === 0,
   `unsourced=${r11c.unsourced.length} → ${r11c.unsourced.map((i) => i.value).join(',')}`)
const r11d = bad('## 统计\n\nSales 的合计是 1,161,401.3。')
ok('截断末位仍放行（1,161,401.34→1,161,401.3）', r11d.unsourced.length === 0,
   `unsourced=${r11d.unsourced.length} → ${r11d.unsourced.map((i) => i.value).join(',')}`)

say('\n== 攻击 10：样本行里的值 ==')
// brief 含前 N 行样本，样本值不在白名单——用样本值写结论
const a10 = `## 明细

第 1 行的订单折扣是 0.0，利润 62.52，数量 2。`
const r10 = bad(a10)
// 原写法 `ok(..., true)`：恒真，什么都不验。实测样本行的值会被 unsourced 拦住。
ok('引用样本行的值被标出', r10.unsourced.length > 0,
   `unsourced=${r10.unsourced.length} → ${r10.unsourced.map(i=>i.value).slice(0,4).join(',')}`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
