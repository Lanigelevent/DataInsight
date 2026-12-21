/* 分章链路的端到端演练：把每章的 prompt dump 出来，供「我代替大模型」逐章写 */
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
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'

const file = process.argv[2] ?? 'superstore'
const total = Number(process.argv[3] ?? 40000)
const table = parseDelimited(fs.readFileSync(path.join('tests/sample', `${file}.csv`), 'utf8'))
const ds: any = { id: file, name: `${file}.csv`, importedAt: Date.now(), categoryId: '',
  columns: table.columns, rows: table.rows,
  columnTypes: inferTypes(table.rows, table.columns.length), delimiter: ',', truncated: false }
setIndustry('general'); setReportType('standard'); setReportStyle('indepth')
const brief = buildDatasetBrief(ds)
const target = targetLengthFor(ds, brief)
const plan = planChapters(brief, total, 'standard')
const system = insightMessages(brief, '', target)[0].content
const out: string[] = [
  `# 分章生成 · ${file}.csv`,
  '',
  `- 单次生成的目标篇幅：${target.chars} 字（超过 9000 会走分章）`,
  `- 分章全篇目标：${total} 字 → ${plan.chapters.length} 章`,
  `- 章节：${plan.chapters.map(c => `${c.title}(${c.chars})`).join(' / ')}`,
  '',
]
for (let i = 0; i < plan.chapters.length; i += 1) {
  const messages = chapterMessages({ system, brief, plan, index: i })
  out.push(`\n## ===== 第 ${i + 1} 章：${plan.chapters[i].title}（目标 ${plan.chapters[i].chars} 字）=====`,
    '', '--- system 增量 ---', '', messages[0].content.slice(system.length), '',
    '--- user ---', '', messages[1].content)
}
const p = `tests/fixtures/longreport-${file}.md`
fs.writeFileSync(p, out.join('\n'))
say(`已写入 ${p}（${fs.statSync(p).size} 字节）`)
say(`${plan.chapters.length} 章，全篇目标 ${plan.totalChars} 字`)
