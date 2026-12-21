/* 分章生成长报告：切段、骨架、字数分配、prompt 装配、一致性保证 */
const store = new Map<string, string>()
;(globalThis as any).window = { localStorage: {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => store.set(k, String(v)),
  removeItem: (k: string) => store.delete(k), clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i], get length() { return store.size } } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import {
  MAX_CHAPTERS, SINGLE_SHOT_CHARS, chapterMessages, groupDimensions,
  pickSections, planChapters, splitBrief,
} from '@/shared/lib/report-chapters.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'

let pass = 0, fail = 0
function ok(name: string, cond: boolean, detail = '') {
  if (cond) { pass += 1; say('  ok   ' + name + (detail ? ' → ' + detail : '')) }
  else { fail += 1; say('  FAIL ' + name + (detail ? ' → ' + detail : '')) }
}

function load(file: string) {
  const table = parseDelimited(fs.readFileSync(path.join('tests/sample', `${file}.csv`), 'utf8'))
  return { id: file, name: `${file}.csv`, importedAt: 1, categoryId: '',
    columns: table.columns, rows: table.rows,
    columnTypes: inferTypes(table.rows, table.columns.length),
    delimiter: ',', truncated: table.truncated === true } as any
}

setIndustry('general'); setReportStyle('indepth')

say('\n== A. brief 切段 ==')
const ss = load('superstore')
const brief = buildDatasetBrief(ss)
const sections = splitBrief(brief)
const kinds = new Set(sections.map(s => s.kind))
ok('切出 overview', kinds.has('overview'))
ok('切出 columns', kinds.has('columns'))
ok('切出 extremes', kinds.has('extremes'))
ok('切出 monthly', kinds.has('monthly'))
ok('切出 quality', kinds.has('quality'))
ok('切出 outliers', kinds.has('outliers'))
ok('切出 correlation', kinds.has('correlation'))
ok('切出 whitelist', kinds.has('whitelist'))
ok('切出 sample', kinds.has('sample'))
const dims = groupDimensions(sections)
ok('切出 4 个分组维度', dims.length === 4, dims.join('/'))
ok('维度名正确', dims.includes('Segment') && dims.includes('Category'), dims.join('/'))
// 切段不能丢内容：拼回来要与原 brief 等价（去掉空行差异）
const rejoined = sections.map(s => s.text).join('\n')
ok('切段不丢内容', rejoined.replace(/\n+/g, '\n').trim() === brief.replace(/\n+/g, '\n').trim(),
   `原 ${brief.length} 字 / 拼回 ${rejoined.length} 字`)
ok('按维度精确取段', pickSections(sections, ['group'], 'Region').includes('按「Region」分组求和')
   && !pickSections(sections, ['group'], 'Region').includes('按「Segment」分组求和'))

say('\n== B. 章节骨架 ==')
for (const type of ['standard', 'deepdive', 'trend', 'compare', 'anomaly', 'quality']) {
  setReportType(type)
  const plan = planChapters(brief, 40000, type)
  const titles = plan.chapters.map(c => c.title)
  ok(`${type}：章节数 ≤ ${MAX_CHAPTERS}`, plan.chapters.length <= MAX_CHAPTERS, `${plan.chapters.length} 章`)
  ok(`${type}：标题不重复`, new Set(titles).size === titles.length, titles.join(' / '))
  ok(`${type}：每章都有 focus 与切片`, plan.chapters.every(c => c.focus.length > 10 && c.needs.length > 0))
  ok(`${type}：字数合计 ≈ 目标`, Math.abs(plan.totalChars - 40000) < 40000 * 0.15, `${plan.totalChars} / 40000`)
  ok(`${type}：每章字数 ≥ 300`, plan.chapters.every(c => c.chars >= 300))
}
setReportType('standard')
const stdPlan = planChapters(brief, 40000, 'standard')
// 维度章现在按 tier 拆：40000 字目标 → 每维度 2 层（格局 + 单均与反转）
const dimChapters = stdPlan.chapters.filter(c => c.title.startsWith('分组维度深挖'))
const dimNames = [...new Set(dimChapters.map(c => c.dimension ?? ''))]
ok('standard 每个分组维度都有深挖章', dimNames.length === 4 && dimChapters.length === 8,
   `${dimNames.join('/')} → ${dimChapters.length} 章`)
ok('每维度的章标题带 tier 后缀且不重复',
   new Set(dimChapters.map(c => c.title)).size === dimChapters.length)
ok('standard 含速览表要求的概览章', stdPlan.chapters[0].title === '总体概览' && stdPlan.chapters[0].focus.includes('速览表'))
ok('standard 末尾是待补问题章', stdPlan.chapters[stdPlan.chapters.length - 1].title === '数据未能回答的问题')

say('\n== B2. tier 随目标缩放 ==')
const small = planChapters(brief, 12000, 'standard')
const mid = planChapters(brief, 40000, 'standard')
const big = planChapters(brief, 120000, 'standard')
ok('目标越大章越多', small.chapters.length < mid.chapters.length && mid.chapters.length < big.chapters.length,
   `${small.chapters.length} < ${mid.chapters.length} < ${big.chapters.length}`)
ok('章越多每章越短', small.chapters[0].chars < mid.chapters[0].chars && mid.chapters[0].chars < big.chapters[0].chars,
   `${small.chapters[0].chars} < ${mid.chapters[0].chars} < ${big.chapters[0].chars}`)
ok('大目标下每章不超过 7000 字（超过就开始"为了收尾而收尾"）',
   big.chapters.every(c => c.chars <= 7000), `最大 ${Math.max(...big.chapters.map(c => c.chars))}`)
ok('12 万字目标能到 25 章以上', big.chapters.length >= 25, `${big.chapters.length} 章 / ${big.totalChars} 字`)

say('\n== C. 没有分组维度时不出现空深挖章 ==')
// 单列数值：没有任何可分组维度，也没有时间列
const noGroup = {
  id: 'ng', name: 'ng.csv', importedAt: 1, categoryId: '',
  columns: ['值'], rows: [['1'], ['2'], ['3'], ['4']],
  columnTypes: ['number'], delimiter: ',', truncated: false,
} as any
const ngPlan = planChapters(buildDatasetBrief(noGroup), 20000, 'standard')
ok('没有维度时深挖章换成列级解读',
   !ngPlan.chapters.some(c => c.title.includes('{dim}')) &&
   ngPlan.chapters.some(c => c.title === '列级指标解读'),
   ngPlan.chapters.map(c => c.title).join(' / '))
ok('没有时间列时不出趋势章', !ngPlan.chapters.some(c => c.title === '趋势与时序'))
ok('没有相关性时不出跨字段章', !ngPlan.chapters.some(c => c.title === '跨字段关系'))
// 有月度和相关性的数据这些章必须在
ok('有月度数据时趋势章在', stdPlan.chapters.some(c => c.title === '趋势与时序'))
ok('有相关性时跨字段章在', stdPlan.chapters.some(c => c.title === '跨字段关系'))

say('\n== D. 单章 prompt 装配 ==')
// 用 120000 目标：只有 4 层 tier 全展开，才能覆盖到「两指标对照」这类章
const plan = planChapters(brief, 120000, 'standard')
const system = buildDatasetBrief(ss) && 'SYSTEM_PLACEHOLDER'
for (let index = 0; index < plan.chapters.length; index += 1) {
  const messages = chapterMessages({ system: 'SYS', brief, plan, index })
  const sys = messages[0].content
  const user = messages[1].content
  const chapter = plan.chapters[index]
  ok(`第 ${index + 1} 章 system 带章节位置`, sys.includes(`第 ${index + 1} 章 / 共 ${plan.chapters.length} 章`))
  ok(`第 ${index + 1} 章 system 带全篇目录`, sys.includes('全篇结构') && sys.includes(chapter.title))
  ok(`第 ${index + 1} 章 system 声明只写本章`, sys.includes('只写') && sys.includes('不要写其他章的内容'))
  ok(`第 ${index + 1} 章 system 带本章目标`, sys.includes(`约 ${chapter.chars} 字`))
  ok(`第 ${index + 1} 章 user 带本章任务`, user.includes(`<chapter_task>${chapter.focus.slice(0, 20)}`))
  ok(`第 ${index + 1} 章 user 带白名单`, user.includes('<allowed_numbers>'))
  ok(`第 ${index + 1} 章 user 声明数据边界`, user.includes('本章可用') && user.includes('引用你没拿到的数就是编造'))
}

say('\n== E. 一致性保证：每章都带全量白名单 ==')
for (let index = 0; index < plan.chapters.length; index += 1) {
  const user = chapterMessages({ system: 'SYS', brief, plan, index })[1].content
  // 白名单段必须完整（同一份），否则各章会各自编出不同的数
  const full = pickSections(sections, ['whitelist'])
  ok(`第 ${index + 1} 章白名单与全量一致`, user.includes(full.slice(0, 200)))
}

say('\n== F. 分组维度章只拿自己的维度 ==')
const dimChapterIndex = plan.chapters.findIndex(c => c.dimension === 'Region')
const dimUser = chapterMessages({ system: 'SYS', brief, plan, index: dimChapterIndex })[1].content
ok('Region 章有 Region 段', dimUser.includes('按「Region」分组求和'))
ok('Region 章没有 Segment 段', !dimUser.includes('按「Segment」分组求和'))
ok('Region 章没有 Category 段', !dimUser.includes('按「Category」分组求和'))
// group2（第二指标分组段）也必须按维度过滤：漏了它会让「X：两指标对照」章
// 拿到全部维度的第二指标分组——实测 Category 章第一段是 Segment 的 Profit
const twoMetricIndex = plan.chapters.findIndex(c => c.title === '分组维度深挖：Category：两指标对照')
const twoMetricUser = chapterMessages({ system: 'SYS', brief, plan, index: twoMetricIndex })[1].content
ok('两指标对照章只拿本维度的两段', twoMetricUser.includes('按「Category」分组求和（Sales') &&
   twoMetricUser.includes('按「Category」分组求和（Profit'), '')
ok('两指标对照章不拿其他维度的段', !twoMetricUser.includes('按「Segment」') &&
   !twoMetricUser.includes('按「Region」') && !twoMetricUser.includes('按「Ship Mode」'), '')

say('\n== G. 单次 vs 分章的判据 ==')
ok('单次上限是 9000', SINGLE_SHOT_CHARS === 9000)
ok('章节数上限是 32（超长文本量级）', MAX_CHAPTERS === 32, String(MAX_CHAPTERS))
setReportType('executive')
const shortPlan = planChapters(brief, 400, 'executive')
ok('短体型目标 400 字时仍产出骨架（由调用方决定走不走分章）', shortPlan.chapters.length > 0)
setReportType('standard')

say('\n== H. 确定性：同一输入两次规划结果一致 ==')
const p1 = JSON.stringify(planChapters(brief, 40000, 'standard'))
const p2 = JSON.stringify(planChapters(brief, 40000, 'standard'))
ok('两次规划完全相同', p1 === p2)

say(`\n结果：${pass} 通过，${fail} 失败`)
if (fail > 0) process.exit(1)
