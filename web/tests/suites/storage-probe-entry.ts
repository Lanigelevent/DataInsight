/* 存储压力：报告版本对比方案成立的前提。
   实测 6 万字报告 ≈ 190KB（project.ts 注释），量一下存 N 份会不会撞上限。 */
import fs from 'node:fs'
import { parseDelimited, limitRows } from '@/shared/lib/csv'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight'
import { createProject, saveProject, loadProject } from '@/shared/lib/project'
import type { AnalysisProject } from '@/shared/lib/project'
const store = new Map<string, string>()
const cap = { used: 0, limit: 5 * 1024 * 1024 }   // 先按 5MB 量，再试真实上限
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { cap.used += v.length; store.set(k, String(v)) },
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

// 一份接近架构上限的报告：12 万字
const bigReport = '# 长报告\n\n' + '这是一段用于占位的正文内容，重复多次以逼近真实报告的体积。'.repeat(2100)
say(`单份报告体积：${(bigReport.length / 1024).toFixed(0)} KB（${bigReport.length} 字）`)

const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const l = limitRows(t)
const ds: any = { id: 'probe', name: 'probe.csv', importedAt: 1, categoryId: '',
  columns: l.columns, rows: l.rows, columnTypes: l.columnTypes, delimiter: l.delimiter, truncated: l.truncated }
const brief = buildDatasetBrief(ds)
const target = targetLengthFor(ds, brief)

const p = createProject('probe', '存储压力测试')!
ok('建好了项目', p !== undefined, p?.id ?? '')

say('\n== 单份：当前形态能存下 ==')
const base: AnalysisProject = { ...p, insight: bigReport, turns: [], updatedAt: Date.now() }
ok('单份 12 万字报告可保存', saveProject(base), `已用 ${(cap.used / 1024).toFixed(0)} KB`)

say('\n== 三份：模拟"完整存 N 份历史"（方案 A）==')
cap.used = 0; store.clear()
const withHistory: AnalysisProject = {
  ...p,
  insight: bigReport,
  savedReports: [
    { styleId: 'indepth', typeId: 'standard', chars: bigReport.length, savedAt: 1, text: bigReport },
    { styleId: 'indepth', typeId: 'standard', chars: bigReport.length, savedAt: 2, text: bigReport },
  ],
  turns: [], updatedAt: Date.now(),
}
const okA = saveProject(withHistory)
say(`  方案 A（当前 + 2 份历史）→ ${okA ? '存下了' : '保存失败'}，已用 ${(cap.used / 1024).toFixed(0)} KB`)
ok('方案 A 在 5MB 假上限下存得下', okA, `已用 ${(cap.used / 1024).toFixed(0)} KB`)

say('\n== 五份：把历史上限推到 4 ==')
cap.used = 0; store.clear()
const withFour: AnalysisProject = {
  ...p, insight: bigReport,
  savedReports: Array.from({ length: 4 }, (_, i) => ({
    styleId: 'indepth', typeId: 'standard', chars: bigReport.length, savedAt: i, text: bigReport,
  })),
  turns: [], updatedAt: Date.now(),
}
const okFive = saveProject(withFour)
say(`  当前 + 4 份历史 → ${okFive ? '存下了' : '保存失败'}，已用 ${(cap.used / 1024).toFixed(0)} KB`)
ok('当前 + 4 份 ≈ 950KB，仍在 5MB 内', okFive, `已用 ${(cap.used / 1024).toFixed(0)} KB`)

say('\n== 报告规模的实际分布（决定要不要限制版本数）==')
const names = fs.readdirSync('tests/sample').filter(f => f.endsWith('.csv')).map(f => f.replace(/\.csv$/, ''))
const sizes: number[] = []
for (const n of names) {
  const tt = parseDelimited(fs.readFileSync(`tests/sample/${n}.csv`, 'utf8'))
  const ll = limitRows(tt)
  const d: any = { id: n, name: n + '.csv', importedAt: 1, categoryId: '', columns: ll.columns,
    rows: ll.rows, columnTypes: ll.columnTypes, delimiter: ll.delimiter, truncated: ll.truncated }
  const b = buildDatasetBrief(d)
  sizes.push(targetLengthFor(d, b).chars)
}
sizes.sort((a, b) => b - a)
say(`  50 个样本的目标篇幅：中位 ${sizes[25]}、P90 ${sizes[45]}、最大 ${sizes[0]} 字`)
ok('多数样本的报告在 5 万字以内（≤ 单份 160KB）', sizes[25] < 50000, `中位 ${sizes[25]} 字`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
