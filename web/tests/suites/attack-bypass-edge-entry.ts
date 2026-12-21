/* 攻击细化：确认绕过弱点的准确边界 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'superstore', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
const brief = buildDatasetBrief(ds)
const show = (label: string, body: string) => {
  const r = verifyReport(body, brief)
  const total = r.unsourced.length + r.formula.length + r.arithmetic.length + r.relations.length + r.fields.length
  say(`\n【${label}】${total === 0 ? '⚠ 完全绕过' : `抓到 ${total} 处`}`)
  say(`  句：${body.split('\n').find(l => l.trim() !== '' && !l.startsWith('#'))}`)
  if (r.unsourced.length) say(`  unsourced: ${r.unsourced.map(i => i.value).join(', ')}`)
  if (r.relations.length) say(`  relations: ${r.relations.map(i => `${i.claimed}→${i.expected}`).join(' | ')}`)
  if (r.fields.length) say(`  fields: ${r.fields.map(i => i.field).join(', ')}`)
}

say('=== A. 假设句豁免的边界 ===')
show('A1 句首「假设」', '## 风险\n\n假设明年销售额达到 9,999,999 元。')
show('A2 句中「假设」', '## 风险\n\n明年销售额可能达到 9,999,999 元，假设产能跟得上。')
show('A3 「如果」', '## 风险\n\n如果明年销售额达到 9,999,999 元，需要扩产。')
show('A4 「若该」', '## 风险\n\n若该数值真实为 9,999,999，则结论要改。')
show('A5 同一行多个编造数 + 假设', '## 风险\n\n假设销售额 9,999,999 元、利润率 88.8%、客单价 777.7 元。')

say('\n=== B. 格式示例豁免的边界 ===')
show('B1 「写法」', '## 质量\n\n销售额的写法不统一，有的写成 1,234,567.89。')
show('B2 「格式」', '## 质量\n\n日期格式有 12,345,678.90 这样的异常值。')
show('B3 「形态」', '## 质量\n\n数据形态显示客单价达到 777.7 元。')
show('B4 句中含「形态」+ 编造', '## 质量\n\n这份数据的形态很规则，利润合计 123,456,789 元。')

say('\n=== C. 环比/同比的期不在 brief ===')
show('C1 brief 没有的月份', '## 趋势\n\n2016-05 环比上升 66.6%。')
show('C2 brief 没有的年份', '## 趋势\n\n2015 年同比增长 55.5%。')
show('C3 期在但数值编造', '## 趋势\n\n2018-12 环比上升 66.6%。')

say('\n=== D. 数字藏在句中（不参与关系校验的形态）===')
show('D1 「约」「接近」', '## 分组\n\nConsumer 的合计约 2,888,888 元。')
show('D2 「超过」「不足」', '## 分组\n\nConsumer 的合计超过 2,888,888 元。')
show('D3 范围', '## 分组\n\nConsumer 的合计在 2,888,888 至 3,999,999 元之间。')
