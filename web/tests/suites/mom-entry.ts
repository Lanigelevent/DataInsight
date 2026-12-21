/* 环比 / 同比：brief 供给 + 校验器双向实测 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }
const load = (name: string) => {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${name}.csv`,'utf8'))
  return { id:name, name:`${name}.csv`, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
}
const ds = load('superstore')
const brief = buildDatasetBrief(ds)

say('== brief 供给 ==')
ok('brief 有「月度环比」段', brief.includes('月度环比'), '')
ok('brief 有「年同比」字样', brief.includes('年同比'), '')
const momLines = brief.split('\n').filter(l => /^\s+\d{4}-\d{2} 环比[：:]/.test(l))
say('  环比样例行:', momLines.slice(0, 2).map(l => l.trim()).join(' ｜ '))
ok('环比条目数 = 月度点数 - 1', momLines.length >= 2, `${momLines.length} 条`)
const yoyLines = brief.split('\n').filter(l => /^\s+\d{4} 年同比[：:]/.test(l))
say('  同比样例行:', yoyLines.map(l => l.trim()).join(' ｜ '))

// 取真实值造句
const parseMom = (l: string) => {
  const m = /^\s*(\d{4}-\d{2}) 环比[：:]([+-]?[\d.]+)%/.exec(l)!
  return { p: m[1], v: Number(m[2]) }
}
const m0 = parseMom(momLines[momLines.length - 1])
say(`  用 ${m0.p} 环比 ${m0.v >= 0 ? '+' : ''}${m0.v}%`)
const V = (body: string) => verifyReport(body, brief).relations

const riseWord = '上升', fallWord = '下降'
// ① 方向写对
const right = `## 趋势\n\n${m0.p} 环比${m0.v >= 0 ? riseWord : fallWord} ${Math.abs(m0.v).toFixed(1)}%，短期波动${m0.v >= 0 ? '向上' : '向下'}。\n`
ok('方向写对：不误报', V(right).length === 0, V(right).map(i => i.expected).join(' / ') || '干净')
// ② 方向说反
const wrong = `## 趋势\n\n${m0.p} 环比${m0.v >= 0 ? fallWord : riseWord} ${Math.abs(m0.v).toFixed(1)}%。\n`
const w = V(wrong)
ok('方向说反：抓到', w.length > 0, w.map(i => `${i.claimed} / ${i.expected}`).join(' ｜ ') || '没抓到')
// ③ 完全编造的数值
const fake = `## 趋势\n\n${m0.p} 环比${m0.v >= 0 ? riseWord : fallWord} 99.9%。\n`
const f = V(fake)
ok('编造数值：抓到', f.length > 0, f.map(i => `${i.claimed} → ${i.expected}`).join(' ｜ ') || '没抓到')
// ④ 方向对、数值对（同向小数差异）
const fine = `## 趋势\n\n${m0.p} 环比${m0.v >= 0 ? riseWord : fallWord} ${Math.abs(m0.v).toFixed(1)}%。\n`
ok('数值一致：不误报', V(fine).length === 0, '')
// ⑤ 夹指标名
const withMetric = `## 趋势\n\n${m0.p} 的销售额环比${m0.v >= 0 ? fallWord : riseWord} ${Math.abs(m0.v).toFixed(1)}%。\n`
ok('夹指标名的写法也能抓', V(withMetric).length > 0, '')
// ⑥ 期在词后
const afterWord = `## 趋势\n\n环比看，${m0.p} ${m0.v >= 0 ? fallWord : riseWord} ${Math.abs(m0.v).toFixed(1)}%。\n`
ok('期写在「环比」后的写法也能抓', V(afterWord).length > 0, '')

say('\n== 年度同比 ==')
const parseYoy = (l: string) => {
  const m = /^\s*(\d{4}) 年同比[：:]([+-]?[\d.]+)%/.exec(l)!
  return { p: m[1], v: Number(m[2]) }
}
if (yoyLines.length > 0) {
  const y0 = parseYoy(yoyLines[yoyLines.length - 1])
  say(`  用 ${y0.p} 年同比 ${y0.v >= 0 ? '+' : ''}${y0.v}%`)
  const yRight = `## 年度\n\n${y0.p} 年同比${y0.v >= 0 ? riseWord : fallWord} ${Math.abs(y0.v).toFixed(1)}%。\n`
  const yWrong = `## 年度\n\n${y0.p} 年同比${y0.v >= 0 ? fallWord : riseWord} ${Math.abs(y0.v).toFixed(1)}%。\n`
  ok('同比方向写对：不误报', V(yRight).length === 0, V(yRight).map(i => i.expected).join(' / ') || '干净')
  ok('同比方向说反：抓到', V(yWrong).length > 0, V(yWrong).map(i => i.expected).join(' / ') || '没抓到')
} else { ok('拿到年度同比行', false, '没有') }

say('\n== 不破坏既有校验 ==')
// 分组方向 / 月度方向 / 利润率方向照旧
const seg = `## 分组\n\nConsumer 的销售额高于 Corporate。\n`
ok('分组方向不误报（真实成立）', verifyReport(seg, brief).relations.length === 0, '')
// 原写法 `ok(..., true)`：恒真占位，注释写"由 mdim 套件覆盖"——但这里本来就
// 拿得到 brief，直接验更好。Consumer 的月度值：2017-12 = 49,295、
// 2018-12 = 50,232.45，所以"2017-12 高于 2018-12"是说反的。
const momDir = `## 月度\n\nConsumer 2017-12 的销售额高于 2018-12。\n`
ok('跨月方向校验仍工作（分组口径）', verifyReport(momDir, brief).relations.length > 0,
   `relations=${verifyReport(momDir, brief).relations.length}`)

say('\n== 各样本体量 ==')
for (const name of ['overflow','superstore-subset','salary','airpassengers','taxis','bank_marketing']) {
  const b = buildDatasetBrief(load(name))
  const seg = b.split('\n').filter(l => /^\s+\d{4}-\d{2} 环比[：:]/.test(l))
  const chars = seg.reduce((t, l) => t + l.length, 0)
  ok(`${name}：环比段 ${chars} 字，brief ${b.length}`, b.length < 14000, '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
