/* 以"模型视角"导出真实请求体：3 个代表性组合的完整 system + user */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { INDUSTRIES, setIndustry, industryPromptBlock } from '@/shared/lib/industries.ts'
import { REPORT_TYPES, setReportType, reportTypePromptBlock } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES, setReportStyle, stylePromptBlock } from '@/shared/lib/report-styles.ts'
import { humanWritingBlock } from '@/shared/lib/writing-rules.ts'

const store = new Map()
globalThis.window = { localStorage: { getItem:(k)=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:(k)=>store.delete(k), clear:()=>store.clear(), key:(i)=>[...store.keys()][i], get length(){return store.size} } }

const COMBOS = [
  { ind:'finance', type:'standard', style:'professional', file:'telco_churn.csv', tag:'A-金融×标准×专业' },
  { ind:'general', type:'executive', style:'concise', file:'car_crashes.csv', tag:'B-通用×一页纸×简明' },
  { ind:'telecom', type:'anomaly', style:'executive', file:'telco_churn.csv', tag:'C-电信×异常排查×高管' },
]
for (const c of COMBOS) {
  setIndustry(c.ind); setReportType(c.type); setReportStyle(c.style)
  const t = parseDelimited(fs.readFileSync(`tests/sample/${c.file}`, 'utf8'))
  const d = { id:'x', name:c.file, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes: inferTypes(t.rows, t.columns.length), delimiter:',', truncated:false }
  const REASONING = '\n<reasoning>先算后写</reasoning>\n<counter_example>通用反例</counter_example>\n<confidence>分级</confidence>\n<methodology>六条</methodology>\n<self_check>五项</self_check>'
  const sys = '<role>你是资深数据分析师，同时擅长把结论写得清楚有力。</role>\n<task>请基于用户给出的数据统计摘要（可能附带外部检索资料）输出一份中文分析报告。</task>\n' +
    industryPromptBlock(INDUSTRIES.find(i=>i.id===c.ind)!) + reportTypePromptBlock(REPORT_TYPES.find(t=>t.id===c.type)!) + stylePromptBlock(REPORT_STYLES.find(s=>s.id===c.style)!) + humanWritingBlock() +
    '\n<conflict_resolution>裁决顺序</conflict_resolution>\n' + REASONING + '\n<general_requirements>通用要求</general_requirements>'
  const user = buildDatasetBrief(d)
  say(`\n${'='.repeat(70)}\n【组合 ${c.tag}】 system ${sys.length} 字 / user ${user.length} 字\n${'='.repeat(70)}`)
  say('----- SYSTEM 全文 -----')
  say(sys)
  say('----- USER 前 900 字 -----')
  say(user.slice(0, 900))
}
