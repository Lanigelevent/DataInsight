import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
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

say('== 方向说反的断言必须被抓出 ==')
// 上一轮我真实犯的错：Corporate 利润率 13.0% > Consumer 11.5%，我却写反了方向
// 用 brief 里有的派生值（占比）验方向；「利润率」这类跨列派生值 brief 不提供，
// 属于已知边界——那种只能靠语义审查（需要 API Key），程序查不了。
const wrong1 = '## 占比\n\nCorporate 的占比高于 Consumer，它在利润段的份额被低估了。'
const r1 = verifyReport(wrong1, brief)
ok('纯方向断言说反被抓出', r1.relations.length > 0, r1.relations.map(x=>`${x.claimed} → ${x.expected}`).join('；') || '没抓到')

const wrong2 = '## 对比\n\nConsumer 的利润合计比 Corporate 低 15.8%，差距明显。'
const r2 = verifyReport(wrong2, brief)
ok('带百分比的方向说反被抓出', r2.relations.some(x => x.expected.includes('方向说反')), r2.relations.map(x=>x.claimed).join('；') || '没抓到')

const wrong3 = '## 领先\n\nHome Office 单均领先 Consumer，是三类客户里最值得投的。'
const r3 = verifyReport(wrong3, brief)
ok('「领先」方向说反被抓出', r3.relations.length > 0, r3.relations.map(x=>x.claimed).join('；') || '没抓到')

say('\n== 方向正确的断言不该被误报 ==')
const right1 = '## 利润率\n\nCorporate 的利润率高于 Consumer，这是本章最硬的一个结论。'
const c1 = verifyReport(right1, brief)
ok('方向正确不误报（纯方向）', c1.relations.length === 0, c1.relations.map(x=>x.claimed).join('；') || '0 处')

const right2 = '## 单均\n\nHome Office 的单组均值高于 Consumer，差 17.24 元。'
const c2 = verifyReport(right2, brief)
ok('方向正确不误报（带数）', c2.relations.length === 0, c2.relations.map(x=>x.claimed).join('；') || '0 处')

const right3 = '## 利润率\n\nConsumer 的利润率低于 Corporate，前者 11.5%、后者 13.0%。'
const c3 = verifyReport(right3, brief)
ok('「低于」方向正确不误报', c3.relations.length === 0, c3.relations.map(x=>x.claimed).join('；') || '0 处')

say('\n== 标签不在摘要里的不该判（避免误报） ==')
const out1 = '## 对标\n\n本公司毛利率高于行业均值，说明定价能力尚可。'
const o1 = verifyReport(out1, brief)
ok('「行业均值」不在摘要里 → 不判', o1.relations.length === 0, o1.relations.map(x=>x.claimed).join('；') || '0 处')

const out2 = '## 假设\n\n假设 Consumer 的利润率高于 Corporate，那么结论会反过来。'
const o2 = verifyReport(out2, brief)
ok('假设句豁免', o2.relations.length === 0, o2.relations.map(x=>x.claimed).join('；') || '0 处')

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
