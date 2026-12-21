/* buildDatasetBrief 的契约基线：拆 ai-insight.ts 前必须证明重构不改输出。
   与 extractLabelValues 的基线同理——没有它，拆 2500 行文件等于闭眼改。 */
import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, inferTypes, limitRows } from '@/shared/lib/csv'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight'
import { setIndustry } from '@/shared/lib/industries'
import { setReportType } from '@/shared/lib/report-types'
import { setReportStyle } from '@/shared/lib/report-styles'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

const names = fs.readdirSync('tests/sample').filter(f => f.endsWith('.csv')).map(f => f.replace(/\.csv$/, '')).sort()
// 三维偏好各取一组：brief 受行业必答项影响（answerFactor 进预算），
// 只测 default 会漏掉"换行业后 brief 变长"这条路径。
const COMBOS: [string, string, string][] = [
  ['general', 'standard', 'indepth'],
  ['healthcare', 'anomaly', 'professional'],
  ['finance', 'trend', 'concise'],
]
const out: Record<string, Record<string, { brief: string; target: number }>> = {}
for (const [ind, ty, st] of COMBOS) {
  setIndustry(ind); setReportType(ty); setReportStyle(st)
  const key = `${ind}×${ty}×${st}`
  out[key] = {}
  for (const name of names) {
    const t = parseDelimited(fs.readFileSync(path.join('tests/sample', name + '.csv'), 'utf8'))
    const l = limitRows(t)
    const ds: any = { id: name, name: name + '.csv', importedAt: 1, categoryId: '', columns: l.columns,
      rows: l.rows, columnTypes: l.columnTypes, delimiter: l.delimiter, truncated: l.truncated }
    out[key][name] = { brief: buildDatasetBrief(ds), target: targetLengthFor(ds, out[key][name]?.brief ?? buildDatasetBrief(ds)).chars }
  }
}
const file = 'tests/baseline/brief-baseline.json'
const mode = process.argv[2] ?? 'check'
if (mode === 'dump') {
  fs.writeFileSync(file, JSON.stringify(out))
  const n = Object.values(out).reduce((t, v) => t + Object.keys(v).length, 0)
  say(`brief 基线已写入 ${file}：${Object.keys(out).length} 组偏好 × ${names.length} 样本 = ${n} 份`)
} else {
  const base = JSON.parse(fs.readFileSync(file, 'utf8')) as typeof out
  let diff = 0, total = 0
  for (const key of Object.keys(base)) {
    for (const name of Object.keys(base[key])) {
      total += 1
      const a = base[key][name]
      const b = out[key]?.[name]
      if (a === undefined || b === undefined || a.brief !== b.brief || a.target !== b.target) {
        diff += 1
        if (diff <= 3) {
          say(`✗ ${key} / ${name}`)
          if (a && b) {
            if (a.brief !== b.brief) say(`    brief 长度 ${a.brief.length} → ${b.brief.length}`)
            if (a.target !== b.target) say(`    目标 ${a.target} → ${b.target}`)
          }
        }
      }
    }
  }
  say(diff === 0 ? `✓ ${total} 份 brief 与基线完全一致` : `✗ ${diff}/${total} 份不一致`)
  process.exit(diff === 0 ? 0 : 1)
}
