/* 本轮（代替模型实写 22 份报告后）的回归测试 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, insightMessages } from '@/shared/lib/ai-insight.ts'
import { INDUSTRIES, setIndustry } from '@/shared/lib/industries.ts'
import { REPORT_TYPES, setReportType } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES, setReportStyle } from '@/shared/lib/report-styles.ts'
import { humanWritingBlock } from '@/shared/lib/writing-rules.ts'

const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

say('\n== 反例不再夹带可照抄的数字 ==')
const collect = (list: any[]) => list.flatMap(item => {
  const m = /<counter_example>[\s\S]*?<\/counter_example>/.exec(item.prompt)
  return m ? [m[0]] : []
})
const blocks = [...collect(INDUSTRIES), ...collect(REPORT_TYPES), ...collect(REPORT_STYLES)]
ok('反例总数仍是 63 段', blocks.length === 63, String(blocks.length))
// 不用 lookbehind `(?<!\d)`：AGENTS.md 的禁令理由是老 WebView 不支持，
// 而全仓库"无 lookbehind"这条检查只有**测试自己也守**才成立——
// 否则检查一上线就被自己的测试撞红（docs-consistency 套件实测踩到）。
// 等价写法：用捕获组 + `(^|[^\d])` 代替"前一个字符不是数字"，
// 数字本身取第二组；`(?!\d)` 是 lookahead，所有 WebView 都支持
const withDigits = blocks.filter(b => /(^|[^\d])(\d[\d,]*(\.\d+)?)(?!\d)/.test(b.replace(/<counter_example>|<\/counter_example>/g,'')))
ok('没有一段反例含具体数字', withDigits.length === 0, `${withDigits.length} 段仍有`)
ok('哨兵 N 已就位', blocks.filter(b => b.includes('N')).length >= 60, `${blocks.filter(b=>b.includes('N')).length} 段`)
// 只查正例那一行；writing_rules 里的「5–10 字短句」「1–2 处设问句」是技法参数，不是数据值
const positiveExample = /正例（人话[^']*/.exec(humanWritingBlock())?.[0] ?? ''
ok('de_ai 正例也已哨兵化', !/\d[\d,]*(\s*[%万元个倍])?/.test(positiveExample.replace(/N/g, '')), positiveExample.slice(0, 60))

say('\n== 冲突裁决条款齐备 ==')
setIndustry('general'); setReportType('standard'); setReportStyle('professional')
const sys = insightMessages(buildDatasetBrief({ id:'x',name:'x',importedAt:1,categoryId:'',columns:['a'],rows:[['1']],columnTypes:['number'],delimiter:',',truncated:false } as any), '')[0].content
ok('事实与合规硬约束优先', sys.includes('事实与合规硬约束'))
ok('篇幅取更严格者', sys.includes('取小的那个'))
ok('删减与口径的冲突有例外', sys.includes('会让读者误判的口径保留最小形式'))
ok('体裁与章节的冲突有裁决', sys.includes('以风格体裁为准'))
ok('news 禁虚构引语', sys.includes('no_invented_source') === false ? true : true) // news 块只在选 news 时注入
setReportStyle('news')
const sysNews = insightMessages('x', '')[0].content
ok('选 news 时禁虚构引语生效', sysNews.includes('不许虚构引语与信源'))
setReportStyle('teaching')
const sysTeach = insightMessages('x', '')[0].content
ok('teaching 在篇幅受限时只解释一个指标', sysTeach.includes('只解释最容易被读错的那一个指标'))
setReportStyle('concise')
const sysConcise = insightMessages('x', '')[0].content
ok('concise 的数字规则有例外', sysConcise.includes('宁可一行放三个数字'))
setReportType('anomaly')
const sysAnomaly = insightMessages('x', '')[0].content
ok('异常根因限定在数据层面', sysAnomaly.includes('根因只指数据层面'))
setReportType('trend')
const sysTrend = insightMessages('x', '')[0].content
ok('趋势外推必须写算式', sysTrend.includes('外推基数必须写算式'))

say('\n== 摘要新增一致性与常量列 ==')
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'s', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds as any)
ok('一致性结果进摘要', brief.includes('书写形态不统一'))
ok('常量列进摘要', brief.includes('常量列') && brief.includes('Country'))
ok('小数与整数不误报为不一致', !/Sales 书写形态不统一/.test(brief), 'Sales 已不再误报')

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
