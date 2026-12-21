/* 校验分章的单独一章：用**该章自己的 prompt** 里的 user 段作为 brief */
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
import { buildDatasetBrief, insightMessages, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { chapterMessages, planChapters } from '@/shared/lib/report-chapters.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'

const chapterIndex = Number(process.argv[2] ?? 2)   // 0 基
const reportPath = process.argv[3] ?? 'tests/fixtures/longreport-chapter3.md'
const table = parseDelimited(fs.readFileSync(path.join('tests/sample', 'superstore.csv'), 'utf8'))
const ds: any = { id: 'superstore', name: 'superstore.csv', importedAt: Date.now(), categoryId: '',
  columns: table.columns, rows: table.rows,
  columnTypes: inferTypes(table.rows, table.columns.length), delimiter: ',', truncated: false }
setIndustry('general'); setReportType('standard'); setReportStyle('indepth')
const brief = buildDatasetBrief(ds)
const target = targetLengthFor(ds, brief)
const plan = planChapters(brief, 120000, 'standard')
const system = insightMessages(brief, '', target)[0].content
const messages = chapterMessages({ system, brief, plan, index: chapterIndex })
// 用该章实际拿到的 user 段作为 brief——它才是这一章的"数据依据全集"
const result = verifyReport(fs.readFileSync(reportPath, 'utf8'), messages[1].content)
say(`第 ${chapterIndex + 1} 章「${plan.chapters[chapterIndex].title}」目标 ${plan.chapters[chapterIndex].chars} 字`)
say('结论：' + JSON.stringify(result).slice(0, 0) + `已核对 ${result.checked} 个数字；` +
  `疑似 ${result.unsourced.length}、算式错 ${result.arithmetic.length}、关系错 ${result.relations.length}、` +
  `假字段 ${result.fields.length}、算式待确认 ${result.formula.length}`)
for (const issue of result.unsourced.slice(0, 8)) say('  疑似编造 ' + issue.value + ' ⟸ ' + issue.context.slice(0, 70))
for (const issue of result.arithmetic.slice(0, 5)) say('  算式错 ' + issue.claimed + ' 应为 ' + issue.expected + ' ⟸ ' + issue.context.slice(0, 60))
for (const issue of result.fields.slice(0, 5)) say('  假字段 ' + issue.field + ' ⟸ ' + issue.context.slice(0, 60))
