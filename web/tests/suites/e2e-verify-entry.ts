/* 用 App 自己的校验器审「我代替大模型写的报告」 */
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
import { verifyReport, describeVerification, countHardIssues } from '@/shared/lib/report-verify.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'

const file = process.argv[2] ?? 'superstore'
const csv = path.join('tests/sample', `${file}.csv`)
const table = parseDelimited(fs.readFileSync(csv, 'utf8'))
const ds: any = { id: file, name: `${file}.csv`, importedAt: Date.now(), categoryId: '',
  columns: table.columns, rows: table.rows,
  columnTypes: inferTypes(table.rows, table.columns.length),
  delimiter: ',', truncated: table.truncated === true }
setIndustry('general'); setReportType('standard'); setReportStyle('professional')
const brief = buildDatasetBrief(ds)
const report = fs.readFileSync(`tests/fixtures/e2e-report-${file}.md`, 'utf8')
const result = verifyReport(report, brief)
say(`数据集 ${file}.csv；报告 ${report.length} 字`)
say('结论：' + describeVerification(result))
say('硬问题合计：' + countHardIssues(result))
const show = (label: string, items: any[], keys: string[]) => {
  if (items.length === 0) return
  say(`\n【${label}】${items.length} 处`)
  for (const item of items.slice(0, 12)) {
    say('  ' + keys.map(k => item[k] ?? '').filter(Boolean).join(' ｜ ') + '  ⟸  ' + String(item.context ?? '').slice(0, 70))
  }
  if (items.length > 12) say(`  …另 ${items.length - 12} 处`)
}
show('摘要里找不到（疑似编造）', result.unsourced, ['value'])
show('算式算不通', result.arithmetic, ['claimed', 'expected'])
show('关系算不通', result.relations, ['claimed', 'expected', 'pair'])
show('数据里没有的字段名', result.fields, ['field'])
show('算式里待确认', result.formula, ['value'])
