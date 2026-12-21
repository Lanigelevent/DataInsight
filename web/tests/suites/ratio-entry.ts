import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { planChapters, chapterMessages } from '@/shared/lib/report-chapters.ts'
setIndustry('saas'); setReportStyle('professional'); setReportType('deepdive')
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds:any = { id:'s', name:'s.csv', importedAt:1, columns:t.columns, rows:t.rows,
  columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds)
let pass=0, fail=0
const ok=(l:string,c:boolean,d='')=>{ if(c){pass++;say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++;say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

say('== brief 里出现了双指标派生段 ==')
const seg = brief.split('\n').filter(l => l.includes('分组的双指标派生') || /：利润率 /.test(l))
ok('有派生段标题', seg.some(l => l.includes('分组的双指标派生')), '')
ok('段内给了各组利润率', seg.filter(l => /：利润率 /.test(l)).length >= 2, `${seg.filter(l => /：利润率 /.test(l)).length} 行`)
say('  样例：' + (seg.find(l => /：利润率 /.test(l)) ?? '').slice(0, 130))

say('\n== 上一轮的已知边界：利润率方向现在能查了 ==')
// 上一轮我写反的那个结论，现在应该被抓到
// 上一轮我真实犯的错：写成「Corporate 利润段排后位」。字面上若写成
// 「Consumer 的利润率高于 Corporate」，就是方向说反（11.5 < 13.0）——现在该抓到。
const wrong = '## 利润率\n\nConsumer 的利润率高于 Corporate，这是总量第一名该有的样子。'
const r1 = verifyReport(wrong, brief)
ok('利润率方向说反被抓出', r1.relations.some(x => x.expected.includes('方向说反')),
  r1.relations.map(x => `${x.claimed} → ${x.expected}`).join('；') || '没抓到')

// 方向正确的不误报
const right = '## 利润率\n\nCorporate 的利润率高于 Consumer，前者 13.0%、后者 11.5%，这是本章最硬的一个结论。'
const r2 = verifyReport(right, brief)
ok('利润率方向正确不误报', r2.relations.length === 0, r2.relations.map(x=>x.claimed).join('；') || '0 处')

// 「领先」同样查（Consumer 11.5 并不领先 Home Office 的 14.0）
const wrong2 = '## 排序\n\nConsumer 的利润率领先 Home Office。'
const r3 = verifyReport(wrong2, brief)
ok('利润率「领先」说反也被抓', r3.relations.some(x => x.expected.includes('方向说反')),
  r3.relations.map(x => `${x.claimed} → ${x.expected}`).join('；') || '没抓到')

// 带省略写法的（后半句没重复"利润率"）
// 省略写法：后半句没重复"利润率"，B 要继承 A 的种类。
// Corporate 13% < Home Office 14%，说"高于"就是说反。
const wrong3 = '## 排序\n\nCorporate 的利润率高于 Home Office。'
const r4 = verifyReport(wrong3, brief)
ok('省略写法也能抓', r4.relations.some(x => x.expected.includes('方向说反')),
  r4.relations.map(x => x.claimed).join('；') || '没抓到')

// 方向正确的省略写法不误报
const right3 = '## 排序\n\nHome Office 的利润率高于 Corporate。'
const r5 = verifyReport(right3, brief)
ok('省略写法方向正确不误报', r5.relations.length === 0, r5.relations.map(x=>x.claimed).join('；') || '0 处')

say('\n== 派生段进了切片（两指标对照章能拿到） ==')
const plan = planChapters(brief, 120000, 'standard')
const idx = plan.chapters.findIndex(c => c.title.includes('两指标对照'))
if (idx >= 0) {
  const msgs = chapterMessages({ system: 'S', brief, plan, index: idx })
  const data = msgs[1].content
  ok('两指标对照章含利润率', data.includes('利润率'), '')
  ok('两指标对照章只含本维度派生段', !data.includes('按「Region」分组'), '')
} else { ok('找到两指标对照章', false, `${plan.chapters.length} 章里没有，标题：${plan.chapters.map(c=>c.title.slice(0,20)).join('/')}`) }

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
