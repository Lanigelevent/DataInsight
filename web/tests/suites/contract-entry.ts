/* 契约测试：extractLabelValues 的提取结果基线。
   重构（串行 if-continue → 提取器列表）前后必须逐条一致。 */
import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { extractLabelValues } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

const mode = process.argv[2] ?? 'check'   // dump | check
const out: Record<string, [string, string, number][]> = {}
const names = fs.readdirSync('tests/sample').filter(f => f.endsWith('.csv')).map(f => f.replace(/\.csv$/, '')).sort()
for (const name of names) {
  const t = parseDelimited(fs.readFileSync(path.join('tests/sample', name + '.csv'), 'utf8'))
  const l = limitRows(t)
  const ds: any = { id: name, name: name + '.csv', importedAt: 1, categoryId: '', columns: l.columns,
    rows: l.rows, columnTypes: l.columnTypes, delimiter: l.delimiter, truncated: l.truncated }
  const brief = buildDatasetBrief(ds)
  const labels = extractLabelValues(brief)
  out[name] = [...labels.entries()]
    .flatMap(([key, entries]) => entries.map(e => [key, e.metric, e.value] as [string, string, number]))
    .sort((a, b) => (a[0] + a[1] + a[2]).localeCompare(b[0] + b[1] + b[2]))
}
const file = 'tests/baseline/label-baseline.json'
if (mode === 'dump') {
  fs.writeFileSync(file, JSON.stringify(out, null, 0))
  const total = Object.values(out).reduce((t, v) => t + v.length, 0)
  say(`基线已写入 ${file}：${names.length} 个样本，${total} 条标签条目`)
} else {
  const base = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, [string, string, number][]>
  let diff = 0
  for (const name of names) {
    const a = JSON.stringify(base[name] ?? null)
    const b = JSON.stringify(out[name] ?? null)
    if (a !== b) {
      diff += 1
      // **基线里没有这个样本时，说清是"新增样本"而不是报数字**：
      // 旧文案「基线 0 条，现在 0 条」在两边都为空时也照样打出来——
      // 看着像"数据一样却报错"，读的人第一反应是去查是不是断言写错了。
      // 实测新增样本 mixed_dates（零标签条目）就撞上这个：两边都是 0 条，
      // 不一致只是因为 `base[name]` 是 undefined 而 `out[name]` 是 []。
      if (base[name] === undefined) {
        say(`✗ ${name}：基线里没有这个样本（新增样本？先 node <产物> dump）`)
        continue
      }
      const sa = new Set((base[name] ?? []).map(x => x.join('|')))
      const sb = new Set(out[name].map(x => x.join('|')))
      const lost = [...sa].filter(x => !sb.has(x)).slice(0, 3)
      const added = [...sb].filter(x => !sa.has(x)).slice(0, 3)
      say(`✗ ${name}：基线 ${sa.size} 条，现在 ${sb.size} 条`)
      if (lost.length) say(`    少了：${lost.join(' ; ')}`)
      if (added.length) say(`    多了：${added.join(' ; ')}`)
    }
  }
  say(diff === 0 ? `✓ ${names.length} 个样本提取结果与基线完全一致` : `✗ ${diff} 个样本不一致`)
  process.exit(diff === 0 ? 0 : 1)
}
