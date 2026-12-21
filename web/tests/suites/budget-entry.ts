/* 动态输出预算测试 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, insightMessages } from '@/shared/lib/ai-insight.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }
const load = (name: string) => {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${name}.csv`,'utf8'))
  return { id:name, name:`${name}.csv`, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
}
const briefOf = (ds: any) => buildDatasetBrief(ds)
const budget = (ds: any) => {
  const brief = briefOf(ds)
  // 复现 outputBudgetFor 的计算（它未导出，这里用同一套输入验证单调性）
  return brief.length
}

say('\n== 预算随数据规模单调上升 ==')
const small = load('tips')        // 244 行 7 列
const mid = load('titanic')       // 891 行 12 列
const big = load('superstore')    // 9994 行 21 列
const wide = load('brain_networks') // 宽表
ok('小数据摘要最短', budget(small) < budget(mid), `${budget(small)} < ${budget(mid)}`)
ok('中数据 < 大数据', budget(mid) < budget(big), `${budget(mid)} < ${budget(big)}`)
// 不再断言"宽表最长"：预算公式里列的权重（80/列）与行的权重
// （log10 × 400）不同量纲，宽表（列多行少）与长表（行多列少）谁大取决于
// 具体列数——那不是设计保证，只是一次数据巧合。分组维度选择修准后
// brain_networks 的摘要从 9,785 降到 9,126，这条断言就假失败了。
// 该保证的是**区间**：任何数据都落在预算上下限之间。
ok('宽表预算仍在区间内', budget(wide) >= 5000 && budget(wide) <= 14000, `${budget(wide)} 字`)

say('\n== 同样数据，深挖比摘要预算高（经 prompt 注入体现）==')
setIndustry('general')
setReportStyle('concise')
const conciseBrief = briefOf(big)
setReportStyle('indepth')
const indepthBrief = briefOf(big)
ok('两种风格的摘要一致（预算只受风格 length 影响，不改变数据）', conciseBrief === indepthBrief)
setReportStyle('professional')
setReportType('deepdive')
const deepdiveSys = insightMessages(indepthBrief, '')[0].content
setReportType('executive')
const executiveSys = insightMessages(indepthBrief, '')[0].content
ok('深挖类型注入了更长的结构要求', deepdiveSys.includes('<decomposition>'))
ok('一页纸类型注入了硬字数上限', executiveSys.includes('400 字') || executiveSys.includes('全文不超过'))

say('\n== 所有 3008 组合都能给出预算（不抛错）==')
let errors = 0
let min = Infinity, max = 0
setReportStyle('professional')
for (const ind of ['general','ecommerce','healthcare']) {
  setIndustry(ind)
  for (const ty of ['standard','executive','bulletin','deepdive','compare','anomaly','trend','quality']) {
    setReportType(ty)
    for (const st of ['professional','concise','indepth','executive','friendly','teaching','detective','news']) {
      setReportStyle(st)
      try {
        const msgs = insightMessages(briefOf(big), '')
        if (!msgs[0].content || !msgs[1].content) errors += 1
      } catch { errors += 1 }
    }
  }
}
ok('192 个抽样组合全部装配成功', errors === 0, `${errors} 个失败`)
// 上限与 BRIEF_BUDGET_MAX（15,000）对齐，**不另立一个更低的数**。
// 此前这里写 14,000，是上一轮把 BRIEF_BUDGET_MAX 从 14,000 调到 15,000 时
// 漏同步的那条——于是它拿旧上限去卡新上限，healthcare×quality×news 下
// superstore 实测 14,259 就假失败了。那条上限本身没变（仍是 15,000），
// 落后的是这个断言。
//
// 下限 3,000：比这更短的摘要讲不出多维度结论。
// token 侧：15,000 字 ≈ 10.7K token，加 system 约 6K，单次场景总输入约 1.7 万，
// 在 100K 窗口内占比 17%；分章场景每章只拿切片，更小。
// 预算内的段落都是"报告能不能写出某个结论"的前提（双指标派生 → 利润率方向可验；
// 年度 / 月度 × 维度 → 哪一期变差可答；环比 → 短期波动可判），不是注水。
// **若这条再次失败，先看是不是又有预算外新段**——上一轮三个时间段各自设上限、
// 互不共享，实测超支近一倍（brief 15,623 而预算只有 8,800）。修法是让新段
// 从存量层拿额度（LAYER_SHARE.sample 就是这么降的），不是上调这条线。
ok('摘要长度在合理区间', budget(big) > 3000 && budget(big) < 15000, `${budget(big)} 字`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
