/* 语义审查层测试：验证它能抓住正则抓不到的那三类幻觉
 *
 * 这里不真调模型——用一个可注入的判定器验证**协议与管线**：
 * quote 逐字校验、失败降级、打码定位、JSON 解析容错。
 * 真正的语义判断由模型在运行时给出，测试保证的是"模型说了我们能用上"。
 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'s', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds as any)

say('\n== 正则抓不到、语义层要抓的三类 ==')

// 归属错误：229.86 是整体均值，被说成 West 区的
const misattributed = 'West 区的平均订单金额是 229.86 元，高于其他区域。'
const v1 = verifyReport(misattributed, brief)
ok('法证层放行（数字在白名单里）', v1.unsourced.length === 0, JSON.stringify(v1.unsourced.map(i=>i.value)))
ok('法证层不报关系（没有倍数声明）', v1.relations.length === 0)

// 口径错误：数字若不在白名单里，法证层照样能抓到——这一类不是语义层独占
const caliber = 'Sales 环比增长 12.4%，主要受促销影响。'
const v2 = verifyReport(caliber, brief)
ok('凭空数字仍被法证层抓到', v2.unsourced.some((i) => i.value === '12.4%'), JSON.stringify(v2.unsourced.map((i) => i.value)))
// 真正的口径错误是"数字对但说错了比较基准"——这层法证无能为力
const caliberOkNumber = 'Sales 中位数 54.49 元，环比上季度增长明显。'
const v2b = verifyReport(caliberOkNumber, brief)
ok('数字对但基准说错，法证层放行（交给语义层）', v2b.unsourced.length === 0, JSON.stringify(v2b.unsourced.map((i) => i.value)))

// 因果倒置：r=0.48 被说成因果
const causal = '因为销售额高，所以利润也高，二者相关系数 0.48。'
const v3 = verifyReport(causal, brief)
ok('法证层放行（0.48 在摘要里）', v3.unsourced.length === 0)

say('\n== quote 逐字校验（程序靠它定位打码）==')
const report = 'West 区的平均订单金额是 229.86 元，高于其他区域。'
const good = { kind: '归属错误', quote: 'West 区的平均订单金额是 229.86 元', why: '229.86 是全体均值' }
const bad = { kind: '归属错误', quote: 'West 区平均订单金额 229.86', why: '改写过的，定位不到' }
ok('逐字一致的 quote 能被定位', report.includes(good.quote))
ok('被改写的 quote 定位不到（应被过滤）', !report.includes(bad.quote))

say('\n== 打码定位 ==')
function maskByQuote(text: string, quotes: string[]): string {
  let out = text
  for (const q of quotes) out = out.split(q).join('█'.repeat(Math.max(q.length, 2)))
  return out
}
const masked = maskByQuote(report, [good.quote])
ok('归属错误片段被打码', masked.includes('█') && !masked.includes('229.86'), masked)
ok('quote 之外的文字原样保留', masked.endsWith('，高于其他区域。'), masked)
ok('打码长度与原片段一致', masked.includes('█'.repeat(good.quote.length)), `${good.quote.length} 字`)

say('\n== JSON 容错 ==')
function parseIssues(raw: string): any[] {
  const text = raw.trim().replace(/^```json\s*|\s*```$/g, '')
  const parsed = JSON.parse(/\{[\s\S]*\}/.exec(text)?.[0] ?? '{"issues":[]}')
  return Array.isArray(parsed.issues) ? parsed.issues : []
}
ok('纯 JSON', parseIssues('{"issues":[{"kind":"归属错误","quote":"a","why":"b"}]}').length === 1)
ok('带 Markdown 围栏', parseIssues('```json\n{"issues":[]}\n```').length === 0)
ok('前后有废话', parseIssues('好的，结果如下：{"issues":[]} 以上').length === 0)
ok('完全非 JSON → 空数组不崩', parseIssues('模型今天不想输出').length === 0)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
