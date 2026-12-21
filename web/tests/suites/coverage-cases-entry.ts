import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { insightMessages, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { INDUSTRIES } from '@/shared/lib/industries.ts'
import { REPORT_TYPES } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES } from '@/shared/lib/report-styles.ts'
import { realExamplesBlock, GENERAL_CASES, INDUSTRY_CASES, TYPE_CASES, STYLE_CASES } from '@/shared/lib/report-cases.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass=0, fail=0
const ok=(l:string,c:boolean,d='')=>{ if(c){pass++;say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++;say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

say('== 三个维度的案例覆盖 ==')
const cats = [...new Set(INDUSTRIES.map(i => i.category))]
ok('行业大类全覆盖', cats.filter(c=>c!=='常用').every(c => INDUSTRY_CASES[c] !== undefined), `${cats.length - 1} 个大类`)
const typeIds = REPORT_TYPES.map(t => t.id)
const missingTypes = typeIds.filter(t => TYPE_CASES[t] === undefined && t !== 'standard')
ok('报告类型全覆盖（standard 除外）', missingTypes.length === 0,
   `${typeIds.filter(t=>TYPE_CASES[t]).length}/${typeIds.length}：${typeIds.filter(t=>TYPE_CASES[t]).join('、')}`)
ok('文风范式非空', STYLE_CASES.length > 0, `${STYLE_CASES.length} 组 ${STYLE_CASES[0].rules.length} 条`)
ok('文风维度有真实来源', STYLE_CASES.every(c => c.url.startsWith('http')), STYLE_CASES[0].source)
ok('所有案例都带来源链接', [...GENERAL_CASES, ...STYLE_CASES, ...Object.values(INDUSTRY_CASES).flat(), ...Object.values(TYPE_CASES)]
  .every(c => c.url.startsWith('http') && c.source.length > 6), '')

say('\n== 每个类型都能注入自己的范式 ==')
for (const t of REPORT_TYPES) {
  setIndustry('ecommerce')
  const block = realExamplesBlock({ industryCategory: '零售消费', typeId: t.id, withStyle: true })
  const own = TYPE_CASES[t.id] !== undefined ? block.includes(TYPE_CASES[t.id]!.source) : true
  ok(`${t.id}${TYPE_CASES[t.id] ? '（有专属范式）' : '（无，走通用）'}`, block.length > 500 && own, `${block.length} 字`)
}
ok('standard 不注入任何类型范式', !realExamplesBlock({ industryCategory: '零售消费', typeId: 'standard' }).includes('异常定义'), '')

say('\n== 最大组合的 prompt 体量 ==')
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds:any = { id:'s', name:'s.csv', importedAt:1, columns:t.columns, rows:t.rows,
  columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
let worst = 0, worstCombo = ''
for (const ind of INDUSTRIES) {
  for (const ty of REPORT_TYPES) {
    setIndustry(ind.id); setReportType(ty.id); setReportStyle('indepth')
    const msgs = insightMessages(ds, '', targetLengthFor(ds, ''))
    if (msgs[0].content.length > worst) { worst = msgs[0].content.length; worstCombo = `${ind.label}×${ty.label}` }
  }
}
ok('最大组合的 system 仍在 10500 内', worst < 10500, `${worst} 字（${worstCombo}）`)
ok('最小组合的 system 仍有实质指令', (() => { setIndustry('general'); setReportType('executive'); const m = insightMessages(ds, '', targetLengthFor(ds, '')); return m[0].content.length > 3000 })(), '')
say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
