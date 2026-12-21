/* 目标篇幅注入测试：证明模型真的收到了综合判断结果 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { insightMessages } from '@/shared/lib/ai-insight.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }
const load = (name: string) => {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${name}.csv`,'utf8'))
  return { id:name, name:`${name}.csv`, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
}
setIndustry('general')

say('\n== target_length 真的进了 system ==')
setReportStyle('indepth'); setReportType('deepdive')
const msgs = insightMessages('摘要占位', '', { chars: 2400, scale: '9,994 行 × 21 列，可分析数值列 4 个' })
const sys = msgs[0].content
ok('注入了 target_length 段', sys.includes('<target_length>'))
ok('带上了目标字数', sys.includes('目标篇幅约 2400 字'))
ok('带上了数据规模描述', sys.includes('9,994 行 × 21 列'))
ok('说明了不是硬上限', sys.includes('不是硬性上限'))
ok('允许内容不够时短着写', sys.includes('宁可少一条发现'))
ok('放在最前面（task 之后、行业块之前）',
   sys.indexOf('<target_length>') < sys.indexOf('<industry_framework') && sys.indexOf('<target_length>') > sys.indexOf('</task>'))

say('\n== 不传 target 时不注入（向后兼容）==')
const bare = insightMessages('x', '')[0].content
ok('没有 target_length 段', !bare.includes('<target_length>'))

say('\n== 同样偏好，数据量不同 → 目标不同 ==')
// 用 buildDatasetBrief 让 brief 真实，但这里只验证注入机制对规模描述的敏感度
const small = insightMessages('x', '', { chars: 900, scale: '244 行 × 7 列，可分析数值列 3 个' })[0].content
const big = insightMessages('x', '', { chars: 3000, scale: '9,994 行 × 21 列，可分析数值列 4 个' })[0].content
ok('小表目标更低', small.includes('约 900 字') && !small.includes('3000'))
ok('大表目标更高', big.includes('约 3000 字'))

say('\n== 3008 组合都能带 target 装配 ==')
let errors = 0
for (const ty of ['standard','executive','bulletin','deepdive','compare','anomaly','trend','quality']) {
  setReportType(ty)
  for (const st of ['professional','concise','indepth','executive','friendly','teaching','detective','news']) {
    setReportStyle(st)
    try {
      const m = insightMessages('x', '', { chars: 1500, scale: '1,000 行 × 5 列，可分析数值列 2 个' })
      if (!m[0].content.includes('<target_length>') || !m[1].content) errors += 1
    } catch { errors += 1 }
  }
}
ok('64 个类型×风格组合全部注入成功', errors === 0, `${errors} 个失败`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
