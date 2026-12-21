/* 摘要信息预算算法测试 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, planBriefBudget } from '@/shared/lib/ai-insight.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }
const load = (name: string) => {
  const p = `tests/sample/${name}.csv`
  const t = parseDelimited(fs.readFileSync(p,'utf8'))
  return { id:name, name:`${name}.csv`, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
}
const budgetOf = (name: string) => planBriefBudget(load(name) as any)
const briefOf = (name: string) => buildDatasetBrief(load(name) as any)

say('\n== 预算随体量单调上升 ==')
const tips = budgetOf('tips'), iris = budgetOf('iris'), titanic = budgetOf('titanic')
const superstore = budgetOf('superstore'), brain = budgetOf('brain_networks'), wide = budgetOf('wide')
ok('iris(5列) < tips(7列)', iris.total < tips.total, `${iris.total} < ${tips.total}`)
ok('tips(7列) < titanic(12列)', tips.total < titanic.total, `${tips.total} < ${titanic.total}`)
ok('titanic(12列) < superstore(21列)', titanic.total < superstore.total, `${titanic.total} < ${superstore.total}`)
ok('superstore(21列) < brain_networks(63列)', superstore.total < brain.total, `${superstore.total} < ${brain.total}`)
ok('brain_networks < wide(120列)', brain.total < wide.total, `${brain.total} < ${wide.total}`)

say('\n== 预算有上下限 ==')
let below = 0, above = 0
for (const name of ['tips','iris','titanic','superstore','brain_networks','wide','diamonds','airpassengers','alltext','single_row']) {
  const p = `tests/sample/${name}.csv`
  if (!fs.existsSync(p)) continue
  const b = budgetOf(name)
  if (b.total < 5000) below += 1
  if (b.total > 15000) above += 1
}
ok('没有低于 5000 的', below === 0, `${below} 个`)
ok('没有高于 15000 的', above === 0, `${above} 个`)

say('\n== 列上限与详细程度 ==')
ok('窄表全列 + full', iris.maxColumns === 5 && iris.detail === 'full')
ok('宽表降级 compact', wide.maxColumns < 120 && wide.detail === 'compact', `列上限 ${wide.maxColumns}/120，${wide.detail}`)
ok('列上限不低于 12', wide.maxColumns >= 12, String(wide.maxColumns))
ok('列上限不超过实际列数', brain.maxColumns <= 63, String(brain.maxColumns))

say('\n== 各层配额随预算上升 ==')
ok('分组组数：宽表拿满 10', wide.groupTopN === 10 && iris.groupTopN >= 4, `wide ${wide.groupTopN} / iris ${iris.groupTopN}`)
ok('月度点数：宽表拿满 36', wide.monthlyPoints === 36 && iris.monthlyPoints >= 12, `wide ${wide.monthlyPoints} / iris ${iris.monthlyPoints}`)
ok('白名单：宽表封顶 200', wide.listedNumbers === 200 && iris.listedNumbers < 200, `wide ${wide.listedNumbers} / iris ${iris.listedNumbers}`)

say('\n== 样本行数合理 ==')
ok('不超过行数', [tips, iris, titanic, superstore, wide].every(b => b.sampleRows > 0 && b.sampleRows <= 30))
ok('不低于 6 行', [tips, iris, titanic, superstore].every(b => b.sampleRows >= 6), `${tips.sampleRows}/${iris.sampleRows}/${titanic.sampleRows}/${superstore.sampleRows}`)
// 宽表样本行数少是**对的**：它单行成本高（120 列 × 7 字 = 840 字/行），
// 给 3 行就够看字段形态，给 30 行会把整个摘要吃光。验证总字数而不是行数。
const sampleChars = (b: { sampleRows: number }, cols: number) => b.sampleRows * cols * 7
ok('宽表样本总字数不失控', sampleChars(wide, 120) < 3000, `${sampleChars(wide, 120)} 字`)
ok('窄表样本行数更多', superstore.sampleRows > wide.sampleRows, `${superstore.sampleRows} > ${wide.sampleRows}`)

say('\n== 实际摘要长度受控 ==')
let worst = { name: '', over: 0 }
for (const name of ['tips','iris','titanic','superstore','brain_networks','wide','diamonds','telco_churn']) {
  const p = `tests/sample/${name}.csv`
  if (!fs.existsSync(p)) continue
  const brief = briefOf(name)
  const budget = budgetOf(name)
  // 摘要 = 预算内各层 + 规模行 + 质量行等固定开销，允许 60% 超出（固定开销不随预算缩放）
  const over = brief.length / budget.total
  if (over > worst.over) worst = { name, over }
}
ok('最差的也不超预算 1.6 倍', worst.over < 1.6, `${worst.name} ${worst.over.toFixed(2)}×`)

say('\n== compact 模式真的省字了 ==')
const brainBrief = briefOf('brain_networks')
ok('宽表摘要里没有满屏 P25/P75', (brainBrief.match(/P25/g) ?? []).length < 63, `${(brainBrief.match(/P25/g) ?? []).length} 个 P25（共 63 列）`)
const superBrief = briefOf('superstore')
ok('窄表摘要保留全部分位数', (superBrief.match(/P25/g) ?? []).length >= 4, `${(superBrief.match(/P25/g) ?? []).length} 个`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
