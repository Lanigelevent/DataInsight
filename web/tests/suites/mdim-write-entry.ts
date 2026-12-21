/* 我按强化后的 prompt 写一段报告，用 App 自己的 verifyReport 审。
   重点：把「哪个月开始变差」这个答案写反，看抓不抓得到。 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport, describeVerification } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'superstore', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
const brief = buildDatasetBrief(ds)

// 从 brief 里取真实的月度数据，避免我编数字
const monthSeg = brief.split('\n\n').find(s => s.includes('按「Segment」分组的月度走势')) ?? ''
const rows = monthSeg.split('\n').filter(l => l.startsWith('- '))
say('== brief 给的 Segment 月度走势 ==')
rows.forEach(r => say('  ' + r.slice(0, 100) + '…'))
const parse = (line: string) => {
  const label = /^- ([^：]+)：/.exec(line)?.[1] ?? ''
  const pairs = [...line.matchAll(/(\d{4}-\d{2}) ([\d,.]+)/g)].map(m => ({ m: m[1], v: Number(m[2].replace(/,/g,'')) }))
  return { label, pairs }
}
const parsed = rows.map(parse)
const consumer = parsed.find(p => p.label === 'Consumer')!
say(`\nConsumer 首末月：${consumer.pairs[0].m} = ${consumer.pairs[0].v}、${consumer.pairs.at(-1)!.m} = ${consumer.pairs.at(-1)!.v}`)
const first = consumer.pairs[0], last = consumer.pairs.at(-1)!
const truthHigher = first.v > last.v

// ① 写对：按真实方向写
const right = `## 月度走势\n\nConsumer ${first.m} 的销售额${truthHigher ? '高于' : '低于'} ${last.m}，该客群在观察窗内${truthHigher ? '走弱' : '走强'}。\n`
// ② 写反：把方向说反
const wrong = `## 月度走势\n\nConsumer ${first.m} 的销售额${truthHigher ? '低于' : '高于'} ${last.m}，该客群在观察窗内${truthHigher ? '走强' : '走弱'}。\n`
const rel = (body: string) => verifyReport(body, brief).relations.filter(i => i.claimed.includes('高于') || i.claimed.includes('低于'))

say('\n== 拿真实数据写的报告，交给 App 自己的校验器审 ==')
ok('方向写对：不误报', rel(right).length === 0, rel(right).map(i => i.expected).join(' / ') || '干净')
const w = rel(wrong)
ok('方向写反：抓到', w.length > 0, w.map(i => `${i.claimed} / ${i.expected}`).join(' ｜ ') || '没抓到')

// ③ 跨月省略写法 + 期在同侧
const omit = `## 月度\n\nConsumer ${first.m} 的销售额${truthHigher ? '低于' : '高于'} ${last.m}。\n`
const sameSide = `## 月度\n\n${first.m} 的 Consumer${truthHigher ? '低于' : '高于'} ${last.m}。\n`
ok('省略组名的跨月写法抓到', rel(omit).length > 0, '')
ok('期写在同侧的写法抓到', rel(sameSide).length > 0, '')

// ④ 不能把别的校验搞坏：全期合计与利润率方向照旧
const sum = verifyReport('## 分组\n\nConsumer 的销售额高于 Corporate。\n', brief).relations
ok('全期合计方向仍能查（Consumer > Corporate 真实成立，不误报）',
   sum.filter(i => i.claimed.includes('高于')).length === 0, '')
const ratioLine = brief.split('\n').find(l => /^-\s*\S+：利润率/.test(l)) ?? ''
say('\n== 派生段 ==\n  ' + ratioLine.slice(0, 110))
if (ratioLine) {
  const g = /^- ([^：]+)：利润率 ([\d.]+)%/.exec(ratioLine)!
  say(`  真实利润率：${g[1]} = ${g[2]}%`)
  // 拿另一个组的利润率比
  const all = brief.split('\n').filter(l => /^-\s*\S+：利润率/.test(l)).map(l => /^- ([^：]+)：利润率 ([\d.]+)%/.exec(l)!)
  if (all.length >= 2) {
    const [a, b] = all
    const hi = Number(a[2]) > Number(b[2])
    const wrongRatio = verifyReport(`## 派生\n\n${a[1]} 的利润率${hi ? '低于' : '高于'} ${b[1]}。\n`, brief).relations
    ok(`利润率方向说反也抓到（${a[1]} ${a[2]}% vs ${b[1]} ${b[2]}%）`,
       wrongRatio.filter(i => i.claimed.includes('利润率') || i.claimed.includes('高于') || i.claimed.includes('低于')).length > 0,
       wrongRatio.map(i => i.expected).join(' / ') || '没抓到')
  }
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
