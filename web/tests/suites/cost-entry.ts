/* 量化评估：token 成本、多轮增长、行业覆盖缺口 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { INDUSTRIES, industryPromptBlock } from '@/shared/lib/industries.ts'
import { REPORT_TYPES, reportTypePromptBlock } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES, stylePromptBlock } from '@/shared/lib/report-styles.ts'
import { humanWritingBlock } from '@/shared/lib/writing-rules.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'

const store = new Map()
globalThis.window = { localStorage: { getItem:(k)=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:(k)=>store.delete(k), clear:()=>store.clear(), key:(i)=>[...store.keys()][i], get length(){return store.size} } }

// 1) token 估算（中文约 1.5 字/token，英文约 4 字符/token；取混合保守值）
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const d = { id:'x', name:'x.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes: inferTypes(t.rows, t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(d)
setIndustry('finance'); setReportType('standard'); setReportStyle('professional')
const sys = industryPromptBlock(INDUSTRIES.find(i=>i.id==='finance')!) + reportTypePromptBlock(REPORT_TYPES[0]) + stylePromptBlock(REPORT_STYLES[0]) + humanWritingBlock()
const est = (s:string) => Math.ceil(s.length / 1.6)
say('=== 单次请求体量（9994 行数据集）===')
say(`system ${sys.length} 字 ≈ ${est(sys)} token`)
say(`user(数据摘要) ${brief.length} 字 ≈ ${est(brief)} token`)
say(`单次输入合计 ≈ ${est(sys)+est(brief)} token`)

// 2) 多轮增长：每轮都带全量 brief + 累积对话
say('\n=== 多轮追问的上下文增长 ===')
let ctx = est(sys) + est(brief)
say(`第 1 轮（首轮报告）: ${ctx} token`)
for (let turn = 1; turn <= 6; turn++) {
  ctx += est('## 总体概览\n一段约 600 字的报告内容，包含数字与结论。') + est('用户的一个问题约 30 字') + est('AI 的回答约 200 字')
  say(`第 ${turn+1} 轮: 累计 ${ctx} token`)
}

// 3) 行业覆盖缺口
say('\n=== 行业 prompt 覆盖 vs 测试数据覆盖 ===')
const tested = new Set(['government','travel','healthcare','logistics','automotive','securities','fashion','research','environment','manufacturing','realestate','telecom','banking','general','ecommerce','consulting'])
const untested = INDUSTRIES.filter(i=>!tested.has(i.id))
say(`47 个行业中，有真实测试数据的: ${tested.size} 个`)
say(`仅有 prompt、无真实数据验证的: ${untested.length} 个 → ${untested.map(i=>i.label).join('、')}`)

// 4) 组合覆盖率
say('\n=== 3008 种组合的实际验证覆盖 ===')
say(`组合总数: ${INDUSTRIES.length} × ${REPORT_TYPES.length} × ${REPORT_STYLES.length} = ${INDUSTRIES.length*REPORT_TYPES.length*REPORT_STYLES.length}`)
say('node 层验证: 全部 3008 种的长度范围（900~1300 字）')
say('端到端验证: 1 种（通用×异常排查×专业严谨）+ 1 种（金融财会×标准×高管摘要）')
say('即: 语义层验证覆盖率 = 2/3008 = 0.07%')
