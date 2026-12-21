/* 本轮修复的回归测试 */
import fs from 'node:fs'
import { parseNumber, parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { saveProject, loadProject, type AnalysisProject } from '@/shared/lib/project.ts'

const store = new Map()
globalThis.window = { localStorage: {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i],
  get length() { return store.size },
} } as any
globalThis.localStorage = (globalThis.window as any).localStorage

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

say('\n== 数值解析（千分位） ==')
ok("1,234 → 1234", parseNumber('1,234') === 1234)
ok("1,234.56 → 1234.56", parseNumber('1,234.56') === 1234.56)
ok("-1,234 → -1234", parseNumber('-1,234') === -1234)
ok("1,2 不是千分位（不做欧洲小数）", parseNumber('1,2') === undefined)
ok("12% → 12", parseNumber('12%') === 12)
ok("空串 → undefined", parseNumber('  ') === undefined)
ok("整列千分位被判为数值列", inferTypes([['1,234'], ['5,678'], ['9,000']], 1)[0] === 'number')

say('\n== 对话截断不产生孤儿 ==')
const base: AnalysisProject = { id: 'p1', datasetId: 'd1', name: 'p', createdAt: 1, updatedAt: 1, turns: [] }
const turns = [
  { role: 'assistant' as const, content: 'R' },
  { role: 'user' as const, content: 'q1' }, { role: 'assistant' as const, content: 'a1' },
  { role: 'user' as const, content: 'q2' }, { role: 'assistant' as const, content: 'a2' },
  { role: 'user' as const, content: 'q3' }, { role: 'assistant' as const, content: 'a3' },
  { role: 'user' as const, content: 'q4' },
]
saveProject({ ...base, turns })
const saved = loadProject('p1')!
ok('首轮报告保留', saved.turns[0].content === 'R')
ok('尾部从 user 开始（无孤儿答案）', saved.turns.slice(1).every((t, i) => t.role === (i % 2 === 0 ? 'user' : 'assistant')))
ok('末尾悬空的问题不落盘', saved.turns[saved.turns.length - 1].role === 'assistant', `长度 ${saved.turns.length}`)

say('\n== 摘要新增信息 ==')
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const ds = { id: 's', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
  columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false }
const brief = buildDatasetBrief(ds as any)
ok('数值列给 P25 / P75', brief.includes('P25') && brief.includes('P75'))
ok('数值列给合计', brief.includes('合计'))
ok('文本列给基数', /\d+ 个不同值/.test(brief))
ok('按业务维度分组求和', brief.includes('分组求和') && brief.includes('Region'))
ok('相关性排除 ID 列', brief.includes('Sales × Profit') && !brief.includes('Row ID ×'))
ok('样本前有"禁止用样本聚合"说明', brief.includes('禁止用这几十行样本自行聚合'))

const air = parseDelimited(fs.readFileSync('tests/sample/airpassengers.csv', 'utf8'))
const dsAir = { id: 'a', name: 'air.csv', importedAt: 1, categoryId: '', columns: air.columns, rows: air.rows,
  columnTypes: inferTypes(air.rows, air.columns.length), delimiter: ',', truncated: false }
const briefAir = buildDatasetBrief(dsAir as any)
ok('日期列给时间范围', briefAir.includes('时间范围：1949-01 ~ 1960-12'))
ok('日期列给月度序列', briefAir.includes('按月汇总') && /19\d\d-\d\d/.test(briefAir))

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
