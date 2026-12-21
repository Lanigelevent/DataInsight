/* 用 App 真实的装配链路跑出 prompt，dump 成文件供「我代替大模型」使用 */
const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, insightMessages, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'

const file = process.argv[2] ?? 'superstore'
const csv = path.join('tests/sample', `${file}.csv`)
const table = parseDelimited(fs.readFileSync(csv, 'utf8'))
const ds: any = {
  id: file, name: `${file}.csv`, importedAt: Date.now(), categoryId: '',
  columns: table.columns, rows: table.rows,
  columnTypes: inferTypes(table.rows, table.columns.length),
  delimiter: ',', truncated: table.truncated === true,
}
setIndustry('general'); setReportType('standard'); setReportStyle('professional')
const brief = buildDatasetBrief(ds)
const target = targetLengthFor(ds, brief)
const messages = insightMessages(brief, '', target)
const out = `tests/fixtures/e2e-prompt-${file}.md`
fs.writeFileSync(out, [
  '# App 实际发给大模型的 prompt（原文，未删改）',
  '',
  `- 数据集：${file}.csv（${ds.rows.length} 行 × ${ds.columns.length} 列）`,
  `- 目标篇幅：${target.chars} 字（${target.scale}）`,
  `- system ${messages[0].content.length} 字 / user ${messages[1].content.length} 字`,
  '',
  '## ===== system =====',
  '',
  messages[0].content,
  '',
  '## ===== user =====',
  '',
  messages[1].content,
].join('\n'))
say(`已写入 ${out}（${fs.statSync(out).size} 字节）`)
say(`目标篇幅 ${target.chars} 字；system ${messages[0].content.length} / user ${messages[1].content.length}`)
