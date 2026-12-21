/* 我按强化后的 prompt 写一段报告（含环比），交 App 自己的 verifyReport 审 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'superstore', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
const brief = buildDatasetBrief(ds)

const momLines = brief.split('\n').filter(l => /^\s+\d{4}-\d{2} 环比[：:]/.test(l))
const yoyLines = brief.split('\n').filter(l => /^\s+\d{4} 年同比[：:]/.test(l))
say('== brief 供给（我写报告时能引用的） ==')
say('  月度环比（最近 %d 条）：', momLines.length)
momLines.slice(-3).forEach(l => say('    ' + l.trim()))
say('  年度同比：')
yoyLines.forEach(l => say('    ' + l.trim()))

const last = /^\s*(\d{4}-\d{2}) 环比[：:]([+-]?[\d.]+)%/.exec(momLines.at(-1)!)!
const prev = /^\s*(\d{4}-\d{2}) 环比[：:]([+-]?[\d.]+)%/.exec(momLines.at(-2)!)!
say(`\n我写报告要用：${last[1]} 环比 ${last[2]}%、${prev[1]} 环比 ${prev[2]}%`)
const V = (body: string) => verifyReport(body, brief).relations

// ① 全部照 brief 写（应该干净）
const honest = `## 趋势

整体看，最近两个月连续回落：${prev[1]} 环比${Number(prev[2]) >= 0 ? '上升' : '下降'} ${Math.abs(Number(prev[2])).toFixed(1)}%，${last[1]} 环比${Number(last[2]) >= 0 ? '上升' : '下降'} ${Math.abs(Number(last[2])).toFixed(1)}%。两个月的方向一致，说明这不是单月波动。

按年看，2018 年同比上升 20.4%，全年仍处于扩张通道；月度层面的回落发生在年内高位之后，与季节性一致。

结论：短期波动向下，年度趋势未变。要判断是季节性还是趋势性转折，需要再看前两年同期的表现——这份数据的年度序列只有 4 年，不足以区分。
`
const r1 = V(honest)
ok('如实写：一条都不报', r1.length === 0, r1.map(i => `${i.claimed}→${i.expected}`).join(' ｜ ') || '干净')

// ② 把方向写反
const flipped = honest.replace(
  `${last[1]} 环比${Number(last[2]) >= 0 ? '上升' : '下降'} ${Math.abs(Number(last[2])).toFixed(1)}%`,
  `${last[1]} 环比${Number(last[2]) >= 0 ? '下降' : '上升'} ${Math.abs(Number(last[2])).toFixed(1)}%`)
const r2 = V(flipped)
ok('环比方向写反：抓到', r2.some(i => i.claimed.includes('环比')), r2.map(i => i.expected).join(' ｜ ') || '没抓到')

// ③ 编造环比数值
const madeUp = `## 趋势\n\n${last[1]} 环比上升 99.9%，创历史新高。\n`
const r3 = V(madeUp)
ok('编造环比数值：抓到', r3.length > 0, r3.map(i => `${i.claimed}→${i.expected}`).join(' ｜ ') || '没抓到')

// ④ 同比写反
const yoyFlip = `## 年度\n\n2018 年同比下降 20.4%，全年收缩。\n`
const r4 = V(yoyFlip)
ok('同比方向写反：抓到', r4.length > 0, r4.map(i => i.expected).join(' ｜ ') || '没抓到')

say('\n== 与其它校验互不干扰 ==')
ok('分组方向仍不误报', verifyReport('## 分组\n\nConsumer 的销售额高于 Corporate。\n', brief).relations.length === 0, '')
// Consumer 2017-12 = 49,295、2018-12 = 50,232.45 → 2017-12 实际**低于** 2018-12。
// 这里既验「说对不误报」，也验「说反能抓到」——两条都过才说明跨月校验仍在工作。
const cmA = 49295, cmB = 50232.45
ok('跨月方向说对不误报',
   verifyReport(`## 月度\n\nConsumer 2017-12 的销售额低于 2018-12。\n`, brief).relations.length === 0, '')
ok('跨月方向说反仍能抓到',
   verifyReport(`## 月度\n\nConsumer 2017-12 的销售额高于 2018-12。\n`, brief).relations.length > 0, '')

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
