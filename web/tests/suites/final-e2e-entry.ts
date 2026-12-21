/* 端到端：真实数据集 → insightMessages → 校验最终发给模型的两段内容 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { insightMessages, buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setReportType } from '@/shared/lib/report-types.ts'

const store = new Map()
globalThis.window = { localStorage: {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i],
  get length() { return store.size },
} } as any
globalThis.localStorage = (globalThis.window as any).localStorage

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }
const balanced = (t: string) => {
  const opens = [...t.matchAll(/<([a-z_]+)(?:\s[^>]*)?>/g)].map(m => m[1])
  const closes = [...t.matchAll(/<\/([a-z_]+)>/g)].map(m => m[1])
  return opens.every(tag => closes.includes(tag)) && closes.every(tag => opens.includes(tag))
}

const files = ['superstore.csv', 'diamonds.csv', 'china_gdp.csv', 'attention.csv', 'bank_marketing.csv', 'airpassengers.csv']
const inds = ['ecommerce', 'finance', 'general', 'saas']
const types = ['standard', 'deepdive', 'anomaly', 'compare']
const styles = ['professional', 'concise', 'detective', 'news']

say('\n== 端到端：真实数据 × 三维偏好 ==')
let cases = 0
for (const file of files) {
  const path = `tests/sample/${file}`
  if (!fs.existsSync(path)) { say(`  skip ${file}`); continue }
  const table = parseDelimited(fs.readFileSync(path, 'utf8'))
  const dataset = { id: file, name: file, importedAt: 1, categoryId: '', columns: table.columns,
    rows: table.rows, columnTypes: inferTypes(table.rows, table.columns.length),
    delimiter: ',', truncated: table.truncated ?? false }
  const seen = new Set<string>()
  // 本文件的失败数：末尾那条 ok 原先是 `ok(..., true)`——恒真，
  // 于是它**永远 pass**，而真正的失败只靠循环里的 fail++ 与 say('FAIL')。
  // 一条"永远通过"的断言会让人以为这里有验证，实际它什么都没说。
  let bad = 0
  for (const ind of inds) for (const ty of types) for (const st of styles) {
    setIndustry(ind); setReportType(ty); setReportStyle(st)
    const msgs = insightMessages(buildDatasetBrief(dataset as any), '')
    const system = msgs.find((m) => m.role === 'system')!.content
    const user = msgs.find((m) => m.role === 'user')!.content
    cases++
    if (!balanced(system)) { fail++; bad++; say(`FAIL ${file} 标签未成对 (${ind}/${ty}/${st})`) }
    if (!system.includes('<industry_framework ') || !system.includes('<report_type ') || !system.includes('<writing_style ')) {
      fail++; bad++; say(`FAIL ${file} 三维提示词缺失 (${ind}/${ty}/${st})`)
    }
    if (!/前 \d+ 行样本/.test(user) || !user.includes(dataset.columns[0])) {
      fail++; bad++; say(`FAIL ${file} 数据摘要缺失 (${ind}/${ty}/${st})`)
    }
    seen.add(system.length + ':' + user.length)
  }
  ok(`${file} 的 64 种组合都产出成对标签 + 三段提示词 + 数据摘要`, bad === 0, `${dataset.rows.length} 行`)
  ok(`${file} 不同组合的注入长度确实不同`, seen.size > 20, `${seen.size} 种`)
}
ok('端到端用例数', cases === files.length * 64, String(cases))
say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
