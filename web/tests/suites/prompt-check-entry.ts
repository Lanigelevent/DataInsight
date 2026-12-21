/* 提示词完整性检查：每个选项都必须有自足的完整提示词 */
import { INDUSTRIES, industryPromptBlock, getIndustry, setIndustry } from '@/shared/lib/industries.ts'
import { REPORT_STYLES, stylePromptBlock, getReportStyle, setReportStyle } from '@/shared/lib/report-styles.ts'
import { REPORT_TYPES, reportTypePromptBlock, getReportType, setReportType, listReportTypes } from '@/shared/lib/report-types.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import fs from 'node:fs'

const store = new Map()
globalThis.window = { localStorage: {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(),
  key: (i) => [...store.keys()][i], get length() { return store.size },
} }

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

say(`\n行业 ${INDUSTRIES.length} 个 / 风格 ${REPORT_STYLES.length} 个`)
ok('行业数量 47', INDUSTRIES.length === 47, String(INDUSTRIES.length))
ok('风格数量 8', REPORT_STYLES.length === 8, String(REPORT_STYLES.length))

// 每个行业的 prompt 都必须自足：够长、含必备要素、不与 focus/format 重复堆砌
let shortInd = INDUSTRIES.filter((i) => !i.prompt || i.prompt.length < 350)
ok('每个行业提示词 ≥ 350 字（含角色上下文与反例）', shortInd.length === 0, shortInd.map((i) => i.id).join(','))
const KEY_PARTS = ['<must_answer>', '<caliber>', '<structure>']
let badParts = INDUSTRIES.filter((i) => !KEY_PARTS.every((p) => i.prompt.includes(p)))
ok('每个行业提示词含「必须回答 / 口径要求 / 结构」三段', badParts.length === 0, badParts.map((i) => i.id).join(','))
let shortType = REPORT_TYPES.filter((t) => !t.prompt || t.prompt.length < 350)
ok('每个类型提示词 ≥ 350 字（含反例）', shortType.length === 0, shortType.map((t) => t.id).join(','))
const sectionCount = (text) => (text.match(/<[a-z_]+>[\s\S]*?<\/[a-z_]+>/g) ?? []).length
let badType = REPORT_TYPES.filter((t) => sectionCount(t.prompt) < 3)
ok('每个类型提示词有分段结构', badType.length === 0, badType.map((t) => t.id).join(','))
let shortStyle = REPORT_STYLES.filter((s) => !s.prompt || s.prompt.length < 300)
ok('每个风格提示词 ≥ 300 字（含反例）', shortStyle.length === 0, shortStyle.map((s) => s.id).join(','))
let badTone = REPORT_STYLES.filter((s) => sectionCount(s.prompt) < 3)
ok('每个风格提示词有分段结构', badTone.length === 0, badTone.map((s) => s.id).join(','))

// 行业 id 唯一
ok('行业 id 唯一', new Set(INDUSTRIES.map((i) => i.id)).size === INDUSTRIES.length)
ok('风格 id 唯一', new Set(REPORT_STYLES.map((s) => s.id)).size === REPORT_STYLES.length)

// 注入块：整段完整提示词进 system，不再只是 tone+length 拼接
const blocks = INDUSTRIES.map((i) => industryPromptBlock(i))
ok('行业块都以 <industry_framework name> 开头', blocks.every((b, idx) => b.startsWith(`\n<industry_framework name="${INDUSTRIES[idx].label}">`)))
ok('行业块含完整提示词正文', blocks.every((b, idx) => b.includes(INDUSTRIES[idx].prompt.slice(0, 30))))
ok('行业块不再出现旧的「指标口径重点关注」拼接', blocks.every((b) => !b.includes('指标口径重点关注')))
ok('行业块都带反例约束', blocks.every((b) => b.includes('<counter_example>')))
const tBlocks = REPORT_TYPES.map((t) => reportTypePromptBlock(t))
ok('类型块都以 <report_type name> 开头', tBlocks.every((b, i) => b.startsWith(`\n<report_type name="${REPORT_TYPES[i].label}">`)))
ok('类型块含完整提示词正文', tBlocks.every((b, i) => b.includes(REPORT_TYPES[i].prompt.slice(0, 30))))
const sBlocks = REPORT_STYLES.map((s) => stylePromptBlock(s))
ok('风格块以 <writing_style name> 开头', sBlocks.every((b, idx) => b.startsWith(`\n<writing_style name="${REPORT_STYLES[idx].label}">`)))
ok('风格块含完整提示词正文', sBlocks.every((b, idx) => b.includes(REPORT_STYLES[idx].prompt.slice(0, 30))))

// 组合去重：任意行业 × 风格的 system 都是「三段完整提示词 + 通用要求 + 数据摘要」
const table = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const dataset = { id: 'x', name: 'x.csv', importedAt: 1, categoryId: '', columns: table.columns, rows: table.rows,
  columnTypes: inferTypes(table.rows, table.columns.length), delimiter: ',', truncated: false }
const brief = buildDatasetBrief(dataset)
let minLen = Infinity, maxLen = 0
let combos = 0
for (const ind of INDUSTRIES) {
  for (const ty of REPORT_TYPES) {
    for (const st of REPORT_STYLES) {
      setIndustry(ind.id); setReportType(ty.id); setReportStyle(st.id)
      const sys = industryPromptBlock(getIndustry()) + reportTypePromptBlock(getReportType()) + stylePromptBlock(getReportStyle())
      minLen = Math.min(minLen, sys.length); maxLen = Math.max(maxLen, sys.length)
      combos += 1
    }
  }
}
say(`      ${combos} 种三维组合的注入长度：${minLen} ~ ${maxLen} 字`)
ok('三维组合数 = 47 × 8 × 8', combos === 3008, String(combos))
ok('所有组合的注入都达到完整提示词体量（≥900 字）', minLen > 900, `最短 ${minLen} 字`)
ok('注入体量不失控（prompt 不被撑爆）', maxLen < 2200, `最长 ${maxLen} 字`)
ok('数据摘要在 user 侧（不占 system）', brief.includes('Sales') && !industryPromptBlock(getIndustry()).includes('Sales'))

// 默认值仍可回落
setIndustry('不存在的id'); ok('行业 id 非法时回落通用', getIndustry().id === 'general')
setReportStyle('不存在的id'); ok('风格 id 非法时回落专业严谨', getReportStyle().id === 'professional')
setReportType('不存在的id'); ok('类型 id 非法时回落标准分析报告', getReportType().id === 'standard')
ok('listReportTypes 顺序即展示顺序', listReportTypes().map((t) => t.id).join() === REPORT_TYPES.map((t) => t.id).join())

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
