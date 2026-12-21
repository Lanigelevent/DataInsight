/* 全量文档测试：对每个样本，从 brief 自动提取真实标签值，
   系统性构造**确定错**的断言，看校验器抓不抓。抓不到的就是盲区。

   「确定错」的口径：一个标签可能有多个值（多个数值列各有一段分组聚合），
   校验器任一口径相符就放过。所以构造的错必须在**所有口径组合下**都不成立
   ——那才是实现应当抓住的。第一版用单口径构造，报出的 66 条"漏检"里大部分
   在别的口径下其实成立，是假失败。 */
import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
setIndustry('general'); setReportStyle('indepth'); setReportType('standard')

const names = fs.readdirSync('tests/sample').filter(f => f.endsWith('.csv')).map(f => f.replace(/\.csv$/, '')).sort()
const briefs = new Map<string, string>()
for (const name of names) {
  const t = parseDelimited(fs.readFileSync(path.join('tests/sample', name + '.csv'), 'utf8'))
  const limited = limitRows(t)
  const ds: any = { id: name, name: name + '.csv', importedAt: 1, categoryId: '', columns: limited.columns,
    rows: limited.rows, columnTypes: limited.columnTypes, delimiter: limited.delimiter, truncated: limited.truncated }
  briefs.set(name, buildDatasetBrief(ds))
}
say(`已为 ${briefs.size} 个样本生成 brief\n`)

interface Pair { a: string; vas: number[]; b: string; vbs: number[] }
const pairsOf = (brief: string): Pair[] => {
  const seen = new Map<string, number[]>()
  for (const m of brief.matchAll(/^-\s*([^：:]+)[：:]\s*合计\s*([\d,]+(?:\.\d+)?)/gm)) {
    const label = m[1].trim()
    const value = Number(m[2].replace(/,/g, ''))
    if (label === '' || !Number.isFinite(value)) continue
    const list = seen.get(label) ?? []
    if (!list.some(v => Math.abs(v - value) < 1e-9)) list.push(value)
    seen.set(label, list)
  }
  const groups = [...seen.entries()].map(([label, values]) => ({ label, values }))
  const out: Pair[] = []
  for (let i = 0; i < groups.length - 1; i += 1) {
    for (let j = i + 1; j < groups.length; j += 1) {
      out.push({ a: groups[i].label, vas: groups[i].values, b: groups[j].label, vbs: groups[j].values })
    }
  }
  return out
}
const combos = (p: Pair, f: (av: number, bv: number) => number): number[] =>
  p.vas.flatMap(av => p.vbs.map(bv => f(av, bv))).filter(v => Number.isFinite(v))

interface Finding { kind: string; name: string; detail: string }
const findings: Finding[] = []
let tested = 0, caught = 0

for (const [name, brief] of briefs) {
  const pairs = pairsOf(brief)
  if (pairs.length === 0) continue
  for (const p of pairs.slice(0, 3)) {
    // 错误 1：方向说反。要"所有口径下都说反"才构造——只要有一个口径下方向
    // 成立，校验器放过就是对的。
    const hi = p.vas.some(av => p.vbs.some(bv => av > bv))
    const lo = p.vas.some(av => p.vbs.some(bv => av < bv))
    if (hi !== lo) {
      const wrong = `## 分组\n\n${p.a}的销售额${hi ? '低于' : '高于'}${p.b}，差距明显。\n`
      const r1 = verifyReport(wrong, brief)
      tested += 1
      if (r1.relations.some(i => i.claimed.includes('低于') || i.claimed.includes('高于'))) caught += 1
      else findings.push({ kind: '方向说反未抓', name,
        detail: `${p.a}(${p.vas.join('/')}) ${hi ? '低于' : '高于'} ${p.b}(${p.vbs.join('/')})` })
    }

    // 错误 2：倍数算错。取所有口径的倍数都远离的一个数
    const ratios = combos(p, (av, bv) => (bv === 0 ? NaN : av / bv))
    if (ratios.length > 0) {
      const bad = (Math.max(...ratios) * 5 + 1).toFixed(1)
      const r2 = verifyReport(`## 分组\n\n${p.a}是${p.b}的 ${bad} 倍。\n`, brief)
      tested += 1
      if (r2.relations.length > 0) caught += 1
      else findings.push({ kind: '倍数算错未抓', name,
        detail: `${p.a} 是 ${p.b} 的 ${bad} 倍（各口径 ${ratios.map(r => r.toFixed(2)).join('/')}）` })
    }

    // 错误 3：百分比算错。同理
    const pcts = combos(p, (av, bv) => (bv === 0 ? NaN : Math.abs((av - bv) / bv) * 100))
    if (pcts.length > 0) {
      const badPct = (Math.max(...pcts) * 3 + 50).toFixed(1)
      const r3 = verifyReport(`## 分组\n\n${p.a}比${p.b}高 ${badPct}%。\n`, brief)
      tested += 1
      if (r3.relations.length > 0) caught += 1
      else findings.push({ kind: '百分比算错未抓', name,
        detail: `${p.a} 比 ${p.b} 高 ${badPct}%（各口径 ${pcts.map(v => v.toFixed(1)).join('/')}）` })
    }
  }
}

say(`构造 ${tested} 条确定错断言，抓到 ${caught} 条，漏 ${findings.length} 条\n`)
const byKind = new Map<string, Finding[]>()
for (const f of findings) byKind.set(f.kind, [...(byKind.get(f.kind) ?? []), f])
for (const [kind, list] of byKind) {
  say(`【${kind}】${list.length} 条，涉及样本：`)
  const byName = new Map<string, number>()
  for (const f of list) byName.set(f.name, (byName.get(f.name) ?? 0) + 1)
  say('  ' + [...byName.entries()].map(([n, c]) => `${n}×${c}`).join('、'))
  say('  样例：')
  for (const f of list.slice(0, 4)) say(`    ${f.name}: ${f.detail}`)
  say('')
}
