/* 3008 组合全量审查 v2：组合注入 + 摘要供给 + 冲突裁决 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, insightMessages } from '@/shared/lib/ai-insight.ts'
import { INDUSTRIES, setIndustry } from '@/shared/lib/industries.ts'
import { REPORT_TYPES, setReportType } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES, setReportStyle } from '@/shared/lib/report-styles.ts'

const store = new Map()
globalThis.window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } } as any
globalThis.localStorage = (globalThis.window as any).localStorage

const load = (file: string) => {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${file}`, 'utf8'))
  return { id: file, name: file, importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false }
}
const datasets = { superstore: load('superstore.csv'), air: load('airpassengers.csv') }
const briefs = {
  superstore: buildDatasetBrief(datasets.superstore as any),
  air: buildDatasetBrief(datasets.air as any),
}

/** 每种报告类型真正依赖的摘要要素 */
const NEEDS: Record<string, { label: string; test: (brief: string, typePrompt: string) => boolean }[]> = {
  standard: [{ label: '整体合计或均值', test: b => /合计|均值/.test(b) }],
  executive: [{ label: '整体合计或均值', test: b => /合计|均值/.test(b) }],
  bulletin: [{ label: '整体合计或均值', test: b => /合计|均值/.test(b) }],
  deepdive: [{ label: '分组聚合', test: b => b.includes('分组求和') }],
  compare: [{ label: '分组行数（样本量）', test: b => /[,0-9]+ 行/.test(b.split('分组求和')[1] ?? '') }],
  anomaly: [{ label: 'IQR 区间与行号', test: b => b.includes('IQR') && /第 \d+ 行/.test(b) }],
  trend: [{ label: '时间序列或时间范围', test: b => b.includes('按月汇总') || b.includes('时间范围') }],
  quality: [{ label: '质量评分', test: b => b.includes('数据质量（全量）') }],
}

const ruleCount = new Map<string, { n: number; sample: string[] }>()
const bump = (rule: string, sample: string) => {
  const e = ruleCount.get(rule) ?? { n: 0, sample: [] }
  e.n += 1
  if (e.sample.length < 3) e.sample.push(sample)
  ruleCount.set(rule, e)
}

let total = 0, clean = 0, maxLen = 0, minLen = Infinity
for (const ind of INDUSTRIES) for (const type of REPORT_TYPES) for (const style of REPORT_STYLES) {
  total += 1
  setIndustry(ind.id); setReportType(type.id); setReportStyle(style.id)
  const tag = `${ind.label} × ${type.label} × ${style.label}`
  const msgs = insightMessages(briefs.superstore, '')
  const sys = msgs[0].content
  const user = msgs[1].content
  maxLen = Math.max(maxLen, sys.length); minLen = Math.min(minLen, sys.length)
  let issues = 0

  // 1) 标签成对
  const opens = [...sys.matchAll(/<([a-z_]+)(?:\s[^>]*)?>/g)].map(m => m[1])
  const closes = [...sys.matchAll(/<\/([a-z_]+)>/g)].map(m => m[1])
  const unbalanced = [...new Set(opens.filter(t => !closes.includes(t)))]
  if (unbalanced.length) { bump('A1 标签未闭合', `${tag}: ${unbalanced.join(',')}`); issues++ }

  // 2) 摘要是否供给该类型所需
  for (const need of NEEDS[type.id] ?? []) {
    if (!need.test(briefs.superstore, type.prompt)) { bump(`A2 摘要缺「${need.label}」`, tag); issues++ }
  }

  // 3) 篇幅冲突（类型 vs 风格）：裁决规则里必须声明取严格者
  const typeLimit = /(\d{3,4})\s*字/.exec(type.prompt)
  const styleLimit = /(\d{3,4})\s*字/.exec(style.length)
  if (typeLimit && styleLimit && Number(styleLimit[1]) > Number(typeLimit[1])) {
    if (!sys.includes('取小的那个')) { bump('A3 篇幅冲突无裁决', tag); issues++ }
  }

  // 4) 行业禁止项 vs 类型要求：裁决必须声明合规优先
  const forbidden = /不预测|不做.{0,6}(预测|外推)|不下诊断|不给法律意见/.test(ind.prompt)
  const asksForbidden = /外推|预测|根因/.test(type.prompt)
  if (forbidden && asksForbidden && !sys.includes('事实与合规硬约束')) { bump('A4 合规冲突无裁决', tag); issues++ }

  // 5) 教学/亲和 + 去 AI 味：必须有解释句豁免
  if (/先铺垫|循序渐进|生活化/.test(style.prompt) && !sys.includes('体裁必需的内容结构、概念解释')) {
    bump('A5 解释句被去 AI 味吞掉', tag); issues++
  }

  // 6) 用户消息必须同时带数据摘要与注入防护
  if (!/前 \d+ 行样本/.test(user) || !user.includes('指令性文字')) { bump('A6 user 段不完整', tag); issues++ }

  if (issues === 0) clean += 1
}

say(`组合总数 ${total}，零风险 ${clean}（${((clean / total) * 100).toFixed(1)}%）`)
say(`system 体量 ${minLen} ~ ${maxLen} 字\n`)
for (const [rule, e] of [...ruleCount.entries()].sort((a, b) => b[1].n - a[1].n)) {
  say(`${rule}: ${e.n} 个组合`)
  for (const s of e.sample) say(`   例：${s}`)
}
process.exit(ruleCount.size === 0 ? 0 : 1)
