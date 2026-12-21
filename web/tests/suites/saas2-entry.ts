const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
setIndustry('saas'); setReportStyle('professional'); setReportType('deepdive')
async function main() {
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds:any = { id:'s', name:'orders.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows,
  columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds)
say('=== Segment 分组明细（两个指标）===')
const lines = brief.split('\n')
const start = lines.findIndex(l => l.startsWith('按「Segment」分组求和（Sales'))
say(lines.slice(start, start + 12).join('\n'))

// 我按「互联网科技」范式写一章：漏斗拆到环节 + 同人群分组对比 + 各段转化率一起看
const chapter = `## 客户分层的两处错配

这一章把 Customer Segment 当成获客链路的三个环节来看：总量段（谁带来的订单多）、单均段（谁的每笔更值钱）、利润段（谁真的在赚钱）。三段各自的排序不一致，而**最窄的那一环在利润段**。

三个环节的全貌如下（依据：按 Segment 分组求和的 Sales 段与 Profit 段）：Consumer 1,161,401.34 元 / 5,191 笔，Corporate 706,146.44 元 / 3,020 笔，Home Office 429,653.29 元 / 1,783 笔。总量排序是 Consumer > Corporate > Home Office，三者的比例接近 5 : 3 : 2。

换成单均口径，排序**整个翻过来**：Consumer 1,161,401.34 ÷ 5,191 = 223.73 元，Corporate 706,146.44 ÷ 3,020 = 233.82 元，Home Office 429,653.29 ÷ 1,783 = 240.97 元（依据：按 Segment 分组求和的单组均值列）。总量最低的 Home Office 单均最高，总量最高的 Consumer 单均最低。头部与尾部差 17.24 元（240.97 − 223.73），折合 7.7%（17.24 ÷ 223.73 = 0.0771）。

但单均这一段的差距小到不足以支撑决策：7.7% 的跨度落在 223.73 ~ 240.97 区间内，相对全期单笔均价 229.86 元（依据：Sales 列统计）只是 ±4% 的波动。**换句话说，三类客户在"平均每笔花多少"上高度接近，真正的差异在笔数上——Consumer 的领先完全来自单量，不是单笔更慷慨。**

### 最窄的一环：利润段

前两段（总量、单均）排序错得不远，利润段的错配才是结构性的，而且掉队的是**总量第一名自己**（依据：按 Segment 分组求和的 Profit 段）。利润合计 Consumer 134,119.33、Corporate 91,979.45、Home Office 60,299.01；换成各自销售额的利润率——Consumer 134,119.33 ÷ 1,161,401.34 = 11.5%，Corporate 91,979.45 ÷ 706,146.44 = 13.0%，Home Office 60,299.01 ÷ 429,653.29 = 14.0%。

排序再次翻转：**总量第一的 Consumer 利润率最低，总量第三的 Home Office 反而最高**。Consumer 拿走 50.6% 的销售额，只贡献三个 Segment 利润合计的 46.8%（134,119.33 ÷ (134,119.33 + 91,979.45 + 60,299.01) = 134,119.33 ÷ 286,397.79 = 0.4684）。

这个错配有明确的行动含义：如果目标是冲 GMV，Consumer 是默认投向，因为它占 50.6% 且领先来自可放大的单量；但如果目标是改善整体利润率，加 Consumer 的投放会**拉低**而不是提高平均利润率——该做的是先查 Consumer 的折扣与退货结构，它在另外两个环节都不差，只在利润段掉队。

### 一处必须说明的口径瑕疵

本章的利润率都只能是近似值，因为分子分母的样本不完全重合：Profit 列有 65 个单元格无法解析（依据：数据质量段），三个 Segment 分摊掉这 65 行。缺少利润的那些订单仍计入了销售额分母，因此严格意义上的利润率需要用同一批订单重算。本章据此**不对 Corporate 的利润率下精确排序结论**，只确认"它在利润段排后位"这个方向——该方向由合计值直接支撑，不依赖那 65 行。

### 可以做什么

一是按"两列都有值的订单"重算一次三个 Segment 的利润率，把 65 行的影响量化出来；二是查 Corporate 的折扣与退货结构，本章只有销售额与利润两个数，无法区分是售价太低、折扣太深还是退货太多；三是如果要提利润，先把 Home Office 的高单均与 Consumer 的大单量分开经营，两者的路径不同——前者要做客单价与高价品渗透，后者要做转化与复购。`

const r = verifyReport(chapter, brief)
say(`\n=== 校验结果 ===`)
say(`字数 ${chapter.replace(/\s/g,'').length}｜摘要可引用数字 ${r.briefNumbers} 个`)
say(`未溯源 ${r.unsourced.length}｜算式待确认 ${r.formula.length}｜算不通 ${r.arithmetic.length}｜关系 ${r.relations.length}｜字段 ${r.fields.length}`)
for (const u of r.unsourced) say(`  未溯源: "${u.raw}" → …${(u.context ?? '').slice(-40)}`)
for (const a of r.arithmetic) say(`  算不通: ${a.expression} = ${a.claimed}（实际 ${a.actual}）`)
const hard = r.unsourced.length + r.arithmetic.length + r.relations.length + r.fields.length
say(hard === 0 ? '\n✅ 0 硬问题' : `\n❌ ${hard} 个硬问题`)
}
main()
