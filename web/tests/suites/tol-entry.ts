/* 容差分档实验：按数量级收紧，看能否在抓住撞数的同时不误报四舍五入 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'s', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
const brief = buildDatasetBrief(ds)

// brief 数字集合（含百分数/小数互换）
const briefNums: number[] = []
for (const m of brief.matchAll(/[+-]?\d[\d,]*(?:\.\d+)?/g)) {
  const v = Number(m[0].replace(/,/g, ''))
  if (!Number.isFinite(v)) continue
  briefNums.push(v)
  if (v > 0 && v < 1) briefNums.push(Number((v*100).toFixed(6)))
  if (v > 1 && v < 100) briefNums.push(Number((v/100).toFixed(8)))
}
const hits = (v: number, tol: (n:number)=>number) => briefNums.some(c => Math.abs(c - v) <= tol(v))

const OLD = (v: number) => Math.max(Math.abs(v) * 0.005, 0.05)
const NEW = (v: number) => {
  const a = Math.abs(v)
  if (a < 100) return Math.max(a * 0.005, 0.05)   // 小数：0.5%（两位小数的四舍五入）
  if (a < 10000) return a * 0.001                  // 中数：0.1%（撞行数/计数的主战场）
  return a * 0.0005                                // 大数：0.05%（绝对误差本来就小）
}
say('=== 撞数是否被抓住 ===')
for (const probe of [777.7, 12.47, 31.6, 229.86]) {
  say(`  ${probe}：旧${hits(probe, OLD) ? '命中(放过)' : '未命中(抓)'} 新${hits(probe, NEW) ? '命中(放过)' : '未命中(抓)'}`)
}
say('\n=== 四舍五入是否仍被容忍（报告常把 brief 值四舍五入）===')
const roundings = [
  [229.8586, 229.86], [54.4948, 54.49], [1161401.34, 1161401.3], [0.1615, 0.16],
  [31.62, 31.6], [2297201.07, 2297201], [8.47, 8.5], [3932.8, 3933],
]
for (const [exact, rounded] of roundings) {
  const okOld = Math.abs(exact - rounded) <= OLD(exact)
  const okNew = Math.abs(exact - rounded) <= NEW(exact)
  say(`  ${exact} → 报告写 ${rounded}：旧${okOld ? '容忍' : '误报!'} 新${okNew ? '容忍' : '误报!'}`)
}
