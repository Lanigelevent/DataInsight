/* P0 实验：收窄 isFormatExample 前，先量化影响。
   收窄会让原本被豁免的行进入校验——要看清会新增多少 unsourced。 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'s', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
const brief = buildDatasetBrief(ds)

// 与 verifyReport 同套判据，但词表可调
const mk = (fmtWords: RegExp, hypWords: RegExp) => (line: string) => {
  if (/^#{1,6}\s/.test(line) || /^\|?[\s:|-]+\|?$/.test(line) || line.trim() === '') return null
  const hyp = hypWords.test(line), fmt = fmtWords.test(line)
  if (hyp || fmt) return 'exempt'
  const p = /[+-]?\d[\d,]*(?:\.\d+)?\s*(万|亿|千|百万|%|％)?/g
  let n = 0
  for (let m = p.exec(line); m !== null; m = p.exec(line)) {
    if (m.index > 0 && /[\d/\-]/.test(line[m.index-1])) continue
    n += 1
  }
  return { n }
}

const OLD_FMT = /写法|书写|格式|形态|混着|两种.{0,8}(负号|格式|写法|符号)|解析不出|非数值|文本型|千分位|百分号|记为|写作/
const HYP = /假设|若该|如果是|假如|例如|比如|打个比方|设 .{0,8} 为|待查/
// 收窄：去掉「形态」「格式」两个通用词（它们在数据分析里几乎必现）
const NEW_FMT = /写法|书写|混着|两种.{0,8}(负号|格式|写法|符号)|解析不出|非数值|文本型|千分位|百分号|记为|写作/

const bodies: string[] = []
for (const file of fs.readdirSync('tests/reports').filter(f => f.endsWith('.md'))) {
  const text = fs.readFileSync(`tests/reports/${file}`, 'utf8')
  for (const section of text.split(/(?=## [A-C]\d\.)/).filter(s => /^## [A-C]\d\./.test(s))) {
    bodies.push(section.split('> **自审备注**')[0])
  }
}

for (const [name, fmt] of [['现状（含形态/格式）', OLD_FMT], ['收窄（去形态/格式）', NEW_FMT]] as [string, RegExp][]) {
  const judge = mk(fmt, HYP)
  let total = 0, exempt = 0
  for (const b of bodies) {
    for (const raw of b.split(/\r\n|\r|\n/)) {
      const line = raw.trim()
      const r = judge(line)
      if (r === null) continue
      if (r === 'exempt') exempt += 1
      else total += (r as {n:number}).n
    }
  }
  say(`${name}：进入校验 ${total} 个数字，豁免 ${exempt} 行`)
}

// 关键：收窄后，那些新进入校验的数字里有多少在 brief 里找不到？
say('\n=== 收窄后新增的 unsourced（按行看）===')
const judge = mk(NEW_FMT, HYP)
const briefSet = new Set<number>()
for (const m of brief.matchAll(/[+-]?\d[\d,]*(?:\.\d+)?/g)) {
  const v = Number(m[0].replace(/,/g, ''))
  if (Number.isFinite(v)) {
    briefSet.add(v)
    if (v > 0 && v < 1) briefSet.add(Number((v*100).toFixed(6)))
    if (v > 1 && v < 100) briefSet.add(Number((v/100).toFixed(8)))
  }
}
let newUnsourced = 0, samples: string[] = []
for (const b of bodies) {
  for (const raw of b.split(/\r\n|\r|\n/)) {
    const line = raw.trim()
    const oldR = OLD_FMT.test(line) || HYP.test(line)
    if (oldR) continue   // 只看原本被豁免、收窄后进入的行
    const r = judge(line)
    if (r === null || r === 'exempt') continue
    // 该行原被 FMT 豁免（不含 HYP）才会因收窄而进入
    if (!OLD_FMT.test(line)) continue
    const p = /[+-]?\d[\d,]*(?:\.\d+)?\s*(万|亿|千|百万|%|％)?/g
    for (let m = p.exec(line); m !== null; m = p.exec(line)) {
      if (m.index > 0 && /[\d/\-]/.test(line[m.index-1])) continue
      const v = Number(m[0].replace(/,/g,'').replace(/[%％]$/, ''))
      if (!Number.isFinite(v)) continue
      let hit = false
      for (const c of briefSet) if (c === v || Math.abs(c - v) <= Math.max(Math.abs(v)*0.005, 0.05)) { hit = true; break }
      if (!hit) { newUnsourced += 1; if (samples.length < 6) samples.push(`${m[0]} ← ${line.slice(0, 60)}`) }
    }
  }
}
say(`新增查不到依据的数字：${newUnsourced} 个`)
samples.forEach(s => say('  ' + s))
