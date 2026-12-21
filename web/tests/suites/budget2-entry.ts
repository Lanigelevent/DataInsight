/* 目标篇幅与天花板的真实取值测试 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, targetLengthFor, outputCeilingFor } from '@/shared/lib/ai-insight.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { planChapters, SINGLE_SHOT_CHARS } from '@/shared/lib/report-chapters.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }
const load = (name: string) => {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${name}.csv`,'utf8'))
  return { id:name, name:`${name}.csv`, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
}
setIndustry('general')
const targetOf = (name: string) => {
  const ds = load(name)
  return targetLengthFor(ds as any, buildDatasetBrief(ds as any))
}

say('\n== 天花板始终高于目标（不主动切断）==')
setReportStyle('indepth'); setReportType('deepdive')
for (const name of ['tips','titanic','superstore','brain_networks']) {
  const ds = load(name)
  const t = targetOf(name)
  // 分章的章按**每章字数**调 outputCeilingFor，所以这里也必须按每章算：
  // 总目标 6.3 万字对应的 token 必然超过单次输出上限，那不是 bug，
  // 是分章存在的理由（见 report-chapters.ts 头部注释）。
  const plan = planChapters(buildDatasetBrief(ds as any), t.chars, 'deepdive')
  const perChapter = Math.max(...plan.chapters.map(c => c.chars))
  const ceiling = outputCeilingFor(perChapter)
  const tokens = Math.round(perChapter / 1.5)
  ok(`${name}：每章天花板 ${ceiling} > 每章 ${perChapter} 字（约 ${tokens} token）`, ceiling > perChapter,
     `${(ceiling / Math.max(tokens,1)).toFixed(1)}× 余量，共 ${plan.chapters.length} 章`)
}

say('\n== 同偏好下目标随数据规模上升 ==')
const tips = targetOf('tips').chars
const titanic = targetOf('titanic').chars
const superstore = targetOf('superstore').chars
// 目标按**可引用事实数**上升，不按行数：tips 有 4 个分组维度 × 2 指标 + 交叉，
// 可讲的维度对比比 2 个维度的 titanic 多，所以 tips 目标更高是合理的。
// 真正该保证的是 superstore（24 个月度点 + 5 个维度）显著高于前两者。
ok('superstore 目标最高', superstore > tips && superstore > titanic,
   `${superstore} > tips ${tips} / titanic ${titanic}`)
ok('各数据集目标都在 300 ~ 120000 内', [tips, titanic, superstore].every(c => c >= 300 && c <= 120000),
   `${tips} / ${titanic} / ${superstore}`)

say('\n== 同数据下目标随类型变化 ==')
setReportStyle('professional')
setReportType('bulletin')
const bulletin = targetOf('superstore').chars
setReportType('standard')
const standard = targetOf('superstore').chars
setReportType('deepdive')
const deepdive = targetOf('superstore').chars
ok('快讯 < 标准', bulletin < standard, `${bulletin} < ${standard}`)
ok('标准 < 深挖', standard < deepdive, `${standard} < ${deepdive}`)

say('\n== 同数据同类型下目标随风格变化 ==')
setReportType('standard')
setReportStyle('concise')
const concise = targetOf('superstore').chars
setReportStyle('professional')
const professional = targetOf('superstore').chars
setReportStyle('indepth')
const indepth = targetOf('superstore').chars
ok('简明 < 专业 < 深度', concise < professional && professional < indepth, `${concise} < ${professional} < ${indepth}`)

say('\n== 天花板 clamp ==')
ok('小目标也有足够天花板', outputCeilingFor(300) === 8192, String(outputCeilingFor(300)))
ok('大目标被封顶', outputCeilingFor(100000) === 32768, String(outputCeilingFor(100000)))
ok('中间值按 3 倍', outputCeilingFor(4000) === 12000, String(outputCeilingFor(4000)))

say('\n== 规模描述可读 ==')
const t = targetOf('superstore')
ok('带行数、列数、可分析数值列', /\d[\d,]* 行 × \d+ 列/.test(t.scale) && t.scale.includes('可分析数值列'), t.scale)
ok('也带可分组维度数', t.scale.includes('可分组维度'), t.scale)

say('\n== 累乘封顶（不会指数爆炸）==')
// 深挖 × 深度长文 × 大数据集是最容易叠乘的组合
setReportStyle('indepth'); setReportType('deepdive')
const worst = targetOf('superstore').chars
// 旧断言是「不超过风格基数的 2.6 倍」——那时风格字数当基数。
// 新设计用 TARGET_CHARS_MAX（8000）封顶，保护意图（目标不失控）不变。
// 上限 120000：分章生成之后单次输出长度不再是瓶颈，上限改由生成成本定
// （32 章 × 平均 4000 字 ≈ 12.8 万字，与参照的人工监测总结报告同量级）
ok('再多重加成也不超过目标上限 120000', worst <= 120000, `${worst} 字（上限 120000）`)
// 天花板按**每章**算，不按总目标算：总目标 6.3 万字必然超过单次输出上限，
// 而分章正是为绕过它（见 report-chapters.ts 头部注释）。所以这里约束的是
// 「每章的天花板高于每章字数」——那才是分章后每次真实调用的参数。
const worstBrief = buildDatasetBrief(load('superstore'))
const worstPlan = planChapters(worstBrief, worst, 'deepdive')
const worstChapter = Math.max(...worstPlan.chapters.map(c => c.chars))
const chapterCeiling = outputCeilingFor(worstChapter)
ok('每章的天花板高于每章字数', chapterCeiling > worstChapter,
   `${chapterCeiling} > ${worstChapter}（总目标 ${worst}，分 ${worstPlan.chapters.length} 章）`)

say('\n== 信息密度：数值列少的数据目标更低 ==')
setReportStyle('indepth'); setReportType('standard')
// alltext 全是文本列，anagrams 有数值但少，superstore 有 4 个可分析数值列
const textOnly = targetOf('alltext').chars
const withNumbers = targetOf('superstore').chars
ok('纯文本数据目标显著低于有数值列的数据', textOnly < withNumbers, `${textOnly} < ${withNumbers}`)

say('\n== 目标不会低到没法看或高到失控 ==')
let tooSmall = 0, tooBig = 0
for (const name of ['tips','iris','titanic','superstore','brain_networks','diamonds','airpassengers','alltext']) {
  const chars = targetOf(name).chars
  if (chars < 200) tooSmall += 1
  if (chars > 120000) tooBig += 1
}
ok('没有数据集的目标低于 200 字', tooSmall === 0, `${tooSmall} 个`)
ok('没有数据集的目标高于 120000 字', tooBig === 0, `${tooBig} 个`)

// 比"总目标不超上限"更有效的约束：**每章**不超过单章安全线。
// 总目标再高，只要章数跟得上、每章不超线，质量就不掉；
// 反之总目标不高但只有几章硬撑，每章照样破线（实测 deepdive 曾到 13,938 字/章）。
say('\n== 每章都不超过单章安全线 ==')
let overLine = 0, minChapters = 99
for (const name of ['tips','iris','titanic','superstore','brain_networks','diamonds','airpassengers','alltext']) {
  const brief = buildDatasetBrief(load(name))
  const t = targetLengthFor(load(name), brief)
  const plan = planChapters(brief, t.chars, 'deepdive')
  const worst = Math.max(...plan.chapters.map(c => c.chars))
  if (worst > SINGLE_SHOT_CHARS) { overLine += 1; say(`  ${name}: 每章最多 ${worst} 字`) }
  if (t.chars > SINGLE_SHOT_CHARS) minChapters = Math.min(minChapters, plan.chapters.length)
}
ok('没有任何数据集的单章超过 9000 字', overLine === 0, `${overLine} 个`)
ok('长报告的章数都超过 4 章（章节数跟得上目标）', minChapters >= 4, `最少 ${minChapters} 章`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
