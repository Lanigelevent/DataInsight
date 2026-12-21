/* P3：打破样本集中度。37 个套件集中在 superstore 一个样本，
   这里把关键断言推广到形态迥异的样本，证明结论不是单样本的。
   - diamonds：有单字母标签（I / E / F），验嵌套取最长
   - airpassengers：有年份标签（1949 年），验派生分支回落
   - planets：有含空格长标签（Eclipse Timing Variations），验 40 字捕获组
   - taxis：多数值列 × 分组维度，验按指标成对 */
import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { extractLabelValues } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const load = (name: string) => {
  const t = parseDelimited(fs.readFileSync(path.join('tests/sample', name + '.csv'), 'utf8'))
  const l = limitRows(t)
  return { id: name, name: name + '.csv', importedAt: 1, categoryId: '', columns: l.columns,
    rows: l.rows, columnTypes: l.columnTypes, delimiter: l.delimiter, truncated: l.truncated } as any
}
const briefOf = (name: string) => buildDatasetBrief(load(name))
/** 取 brief 里真实存在、且**所有口径都分得开高下**的一对标签。
 *  值域重叠的对构造不出"确定错"（在那个口径下方向本来就说反/说对都成立），
 *  实测 diamonds 前两个标签就重叠——那是构造问题不是校验器问题。 */
const pairOf = (brief: string): { a: string; vas: number[]; b: string; vbs: number[] } | undefined => {
  const labels = extractLabelValues(brief)
  const groups = [...labels.entries()].filter(([k]) => !k.includes('·')).map(([k, v]) => ({ k, v }))
  for (let i = 0; i < groups.length; i += 1) {
    for (let j = i + 1; j < groups.length; j += 1) {
      const a = groups[i], b = groups[j]
      if (a.k === b.k) continue
      const hi = a.v.some(x => b.v.some(y => x.value > y.value))
      const lo = a.v.some(x => b.v.some(y => x.value < y.value))
      if (hi === lo) continue
      return { a: a.k, vas: a.v.map(e => e.value), b: b.k, vbs: b.v.map(e => e.value) }
    }
  }
  return undefined
}

say('== diamonds：单字母标签，方向说反仍能抓 ==')
{
  const brief = briefOf('diamonds')
  const p = pairOf(brief)
  if (p) {
    const hi = p.vas.some(x => p.vbs.some(y => x > y))
    const lo = p.vas.some(x => p.vbs.some(y => x < y))
    if (hi !== lo) {
      const wrong = `## 分组\n\n${p.a}的合计${hi ? '低于' : '高于'}${p.b}。\n`
      const r = verifyReport(wrong, brief)
      ok(`${p.a} ${hi ? '低于' : '高于'} ${p.b} 说反被抓`, r.relations.length > 0,
         r.relations.map(i => i.expected).join(' | ') || '没抓到')
      const right = `## 分组\n\n${p.a}的合计${hi ? '高于' : '低于'}${p.b}。\n`
      ok('方向正确不误报', verifyReport(right, brief).relations.length === 0, '')
    } else ok('diamonds 找到可比的标签对', false, '值域重叠')
  } else ok('diamonds 有标签对', false, '没找到')
}

say('\n== airpassengers：年份标签，方向说反仍能抓 ==')
{
  const brief = briefOf('airpassengers')
  // 年份标签（1949 年）曾因 isDerivedPhrase 被误判成派生片段而整条放过
  const p = pairOf(brief)
  if (p) {
    const hi = p.vas.some(x => p.vbs.some(y => x > y))
    const wrong = `## 年度\n\n${p.a}的合计${hi ? '低于' : '高于'}${p.b}。\n`
    const r = verifyReport(wrong, brief)
    ok(`年份标签 ${p.a} ${hi ? '低于' : '高于'} ${p.b} 说反被抓`, r.relations.length > 0,
       r.relations.map(i => i.expected).join(' | ') || '没抓到')
  } else ok('airpassengers 有标签对', false, '没找到')
}

say('\n== planets：含空格长标签（25 字符），倍数错仍能抓 ==')
{
  const brief = briefOf('planets')
  const labels = extractLabelValues(brief)
  const groups = [...labels.entries()].filter(([k]) => !k.includes('·'))
  const long = groups.filter(([k]) => k.length >= 20)
  ok('brief 里有 20 字符以上的长标签', long.length > 0, long.map(([k]) => `${k}(${k.length})`).join('、'))
  if (long.length >= 1 && groups.length >= 2) {
    const [a] = long[0]
    const b = groups.find(([k]) => k !== a)?.[0]
    if (b) {
      const r = verifyReport(`## 分组\n\n${a}是${b}的 99.9 倍。\n`, brief)
      ok(`长标签「${a}」参与倍数校验`, r.relations.length > 0 || r.unsourced.length > 0,
         `relations=${r.relations.length} unsourced=${r.unsourced.length}`)
    }
  }
}

say('\n== taxis：多数值列，按指标成对（不跨指标误放过）==')
{
  const brief = briefOf('taxis')
  const p = pairOf(brief)
  if (p && p.vas.length > 1) {
    // 同一标签有多个口径（passengers / total），必须按指标成对
    ok('taxis 的标签有多个口径', p.vas.length > 1, `${p.a} = ${p.vas.join(' / ')}`)
    const hi = p.vas.some(x => p.vbs.some(y => x > y))
    const lo = p.vas.some(x => p.vbs.some(y => x < y))
    if (hi !== lo) {
      const wrong = `## 分组\n\n${p.a}的合计${hi ? '低于' : '高于'}${p.b}。\n`
      ok(`多口径下 ${p.a} ${hi ? '低于' : '高于'} ${p.b} 说反被抓`,
         verifyReport(wrong, brief).relations.length > 0, '')
    }
  } else {
    // 没找到多口径对时**不能报 ok**——原写法在"没找到"的分支里 pass，
    // 看着像验过了，其实这条样本什么也没验。改成只记录、不计通过。
    say(`  ·    taxis 没有多口径标签对，跳过本项（${p ? `${p.a} 仅单口径` : '没找到可比对'}）`)
  }
}

say('\n== 50 样本全线：方向说反都能抓 ==')
{
  const names = fs.readdirSync('tests/sample').filter(f => f.endsWith('.csv')).map(f => f.replace(/\.csv$/, '')).sort()
  let withPair = 0, testable = 0, caught = 0
  const missed: string[] = []
  for (const name of names) {
    const brief = briefOf(name)
    const p = pairOf(brief)
    if (!p) continue
    withPair += 1
    testable += 1
    const hi = p.vas.some(x => p.vbs.some(y => x > y))
    const wrong = `## 分组\n\n${p.a}的合计${hi ? '低于' : '高于'}${p.b}。\n`
    if (verifyReport(wrong, brief).relations.length > 0) caught += 1
    else missed.push(name)
  }
  ok(`${testable} 个样本的方向说反全部抓到`, missed.length === 0,
     missed.length ? `漏：${missed.join('、')}` : `${caught}/${testable}（共 ${names.length} 个样本，${withPair} 个有可比标签对）`)
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
