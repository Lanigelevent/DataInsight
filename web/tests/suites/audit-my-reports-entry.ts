/* 用数字溯源校验器审计我自己写的 22 份报告 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport, describeVerification } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'s', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds as any)
say(`摘要可引用数字 ${new Set(brief.match(/\d[\d,]*(\.\d+)?/g) ?? []).size} 个\n`)

let totalUnsourced = 0, totalFormula = 0, totalChecked = 0, totalArith = 0, totalRel = 0, totalField = 0
for (const file of ['reports-batch1.md','reports-batch2.md','reports-batch3.md']) {
  const text = fs.readFileSync(`tests/reports/${file}`,'utf8')
  // 按 "## Xn." 切分单份报告
  const sections = text.split(/(?=## [A-C]\d\.)/).filter(s => /^## [A-C]\d\./.test(s))
  for (const section of sections) {
    const title = section.split('\n')[0].trim()
    // 去掉自审备注（那是给我的说明，不是报告正文）
    const body = section.split('> **自审备注**')[0]
    const r = verifyReport(body, brief)
    totalUnsourced += r.unsourced.length; totalFormula += r.formula.length; totalChecked += r.checked; totalArith += r.arithmetic.length; totalRel += r.relations.length; totalField += r.fields.length
    const flag = r.unsourced.length > 0 ? '  ⚠ 疑似编造' : r.formula.length > 0 ? '  · 算式待确认' : '  ✓'
    say(`${title.padEnd(46)} 核对 ${String(r.checked).padStart(3)} 个，无依据 ${String(r.unsourced.length).padStart(2)}，算式 ${String(r.formula.length).padStart(2)}${flag}`)
    for (const issue of r.unsourced.slice(0, 4)) say(`      [${issue.value}] ${issue.context}`)
    for (const issue of r.formula.slice(0, 3)) say(`      (算式 ${issue.value}) ${issue.context.slice(0,60)}`)
    for (const err of r.arithmetic) say(`      ✗ 算错：写 ${err.claimed}，实际 ${err.expected}｜${err.context.slice(0,70)}`)
    for (const rel of r.relations) say(`      ✗ 关系错：称 ${rel.claimed}，实际 ${rel.expected}（${rel.pair}）`)
    for (const f of r.fields) say(`      ✗ 假字段：「${f.field}」`)
  }
}
say(`\n合计：核对 ${totalChecked} 个数字`)
say(`  疑似编造（摘要查不到且无算式）：${totalUnsourced}`)
say(`  算式算不通：${totalArith}`)
say(`  关系算不通：${totalRel}`)
say(`  假字段名：${totalField}`)
