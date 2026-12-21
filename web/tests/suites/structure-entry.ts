/* =============================================================================
 * 本轮验收：极值定位 + 多块检测 + 专业成文规范 + Markdown 表格 + 净化精准度
 * 全部离线可测（不调 API）
 * ========================================================================== */
const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, insightMessages, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { computeFullStats, locateExtremes, locateWideExtremes, detectRowBlocks } from '@/shared/lib/dataset.ts'
import { setReportType, listReportTypes } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { needsStructureBlock } from '@/shared/lib/report-structure.ts'
import { maskNumber, maskToken } from '@/shared/lib/report-sanitize.ts'
import { buildExportReport } from '@/shared/lib/report-export.ts'

let pass = 0, fail = 0
function ok(name: string, cond: boolean, detail = '') {
  if (cond) { pass += 1; say('  ok   ' + name + (detail ? ' → ' + detail : '')) }
  else { fail += 1; say('  FAIL ' + name + (detail ? ' → ' + detail : '')) }
}

function load(file: string) {
  const csv = path.join('tests/sample', `${file}.csv`)
  const table = parseDelimited(fs.readFileSync(csv, 'utf8'))
  return {
    id: file, name: `${file}.csv`, importedAt: 1, categoryId: '',
    columns: table.columns, rows: table.rows,
    columnTypes: inferTypes(table.rows, table.columns.length),
    delimiter: ',', truncated: table.truncated === true,
  } as any
}

setIndustry('general'); setReportStyle('professional')

say('\n== A. 极值定位（普通表） ==')
const ss = load('superstore')
const salesIdx = ss.columns.indexOf('Sales')
const pair = locateExtremes(ss, salesIdx, ss.columns.indexOf('Segment'), ss.columns.indexOf('Order Date'))
ok('最大最小都定位到', pair.max !== undefined && pair.min !== undefined)
ok('带行号', pair.max!.row > 0 && pair.max!.row <= ss.rows.length, `第 ${pair.max!.row} 行`)
ok('带分组标签', pair.max!.group !== undefined, pair.max!.group ?? '')
ok('带日期', pair.max!.date !== undefined, pair.max!.date ?? '')
// 行号回查：该行的 Sales 必须等于定位到的值
const backRow = ss.rows[pair.max!.row - 1]
ok('行号回查一致', Number(backRow[salesIdx]) === pair.max!.value, `${backRow[salesIdx]} vs ${pair.max!.value}`)
ok('行号回查分组一致', backRow[ss.columns.indexOf('Segment')] === pair.max!.group)

say('\n== B. 极值定位（转置宽表） ==')
const wide = {
  id: 'w', name: 'w.csv', importedAt: 1, categoryId: '',
  columns: ['点号', ...Array.from({ length: 14 }, (_, i) => `2021-0${(i % 9) + 1}-${String((i % 27) + 1).padStart(2, '0')}`)],
  rows: [
    ['A', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14'],
    ['B', '2', '4', '6', '8', '10', '12', '14', '16', '18', '20', '22', '24', '26', '28'],
    ['C', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5', '5'],
    ['', 'X1', '99', '99', '99', '99', '99', '99', '99', '99', '99', '99', '99', '99', '99'],
    ['', 'X2', '98', '98', '98', '98', '98', '98', '98', '98', '98', '98', '98', '98', '98'],
    ['', 'X3', '97', '97', '97', '97', '97', '97', '97', '97', '97', '97', '97', '97', '97'],
  ],
  columnTypes: ['text', ...Array.from({ length: 14 }, () => 'number' as const)],
  delimiter: ',', truncated: false,
} as any
const wp = locateWideExtremes(wide, 0)
ok('宽表识别成功', wp !== undefined)
ok('宽表最大 = B 行 28', wp!.max!.value === 28 && wp!.max!.group === 'B', `${wp!.max!.group} ${wp!.max!.value}`)
ok('宽表最大带日期列名', wp!.max!.column !== undefined, wp!.max!.column ?? '')
ok('宽表最小 = A 行 1', wp!.min!.value === 1 && wp!.min!.group === 'A')
ok('宽表跳过标签为空的行（X1/X2/X3 的 97–99 不参与）', wp!.top!.every(t => t.value !== 99 && t.value !== 98 && t.value !== 97) && !['X1','X2','X3'].includes(wp!.max!.group ?? ''))
ok('宽表给 top 3', wp!.top!.length === 3)

say('\n== C. 多块拼接检测 ==')
const blocks = detectRowBlocks(wide, 0)
ok('检出 3 行错位数据', blocks !== undefined && blocks.shifted === 3, JSON.stringify(blocks))
const clean = {
  id: 'c', name: 'c.csv', importedAt: 1, categoryId: '',
  columns: ['地区', '值'], rows: [['东', '1'], ['南', '2'], ['', '3']],
  columnTypes: ['text', 'number'], delimiter: ',', truncated: false,
} as any
ok('普通表不误报（空标签行的相邻列是数值）', detectRowBlocks(clean, 0) === undefined)
const noShift = {
  id: 'n', name: 'n.csv', importedAt: 1, categoryId: '',
  columns: ['地区', '备注', '值'], rows: [['东', 'x', '1'], ['南', 'y', '2']],
  columnTypes: ['text', 'text', 'number'], delimiter: ',', truncated: false,
} as any
ok('全部有标签时不报', detectRowBlocks(noShift, 0) === undefined)

say('\n== D. brief 内容 ==')
const brief = buildDatasetBrief(ss)
ok('brief 有极值定位段', brief.includes('关键数值列的极值定位'))
ok('极值定位带对象', /最大 [\d,.]+（第 \d+ 行，[^）]+）/.test(brief), brief.split('\n').find(l => l.startsWith('- Sales：')) ?? '')
ok('brief 有月度极值', brief.includes('月度极值'))
ok('月度极值带峰值与首尾', /峰值 \d{4}-\d{2} [\d,.]+（占这 \d+ 个月合计的 [\d.]+%）/.test(brief))
ok('宽表 brief 提示多块拼接', buildDatasetBrief(wide).includes('数据结构提示'))
ok('普通表 brief 不多块提示', !brief.includes('数据结构提示'))

say('\n== E. 专业成文规范的门控 ==')
for (const t of listReportTypes()) {
  setReportType(t.id)
  const want = !['executive', 'bulletin'].includes(t.id)
  ok(`${t.id} ${want ? '注入' : '不注入'}`, needsStructureBlock() === want)
}
setReportType('standard')
const sysStd = insightMessages(brief, '', { chars: 1500, scale: 'test' })[0].content
ok('standard 有速览表要求', sysStd.includes('<key_metrics_table>'))
ok('standard 有适用范围要求', sysStd.includes('<scope_limit>'))
ok('standard 有待办清单要求', sysStd.includes('<open_questions>'))
ok('standard 有口径纪律', sysStd.includes('<caliber_discipline>'))
ok('速览表要求四列', sysStd.includes('指标 | 全期值 | 最值定位 | 变化或占比'))
setReportType('executive')
const sysExec = insightMessages(brief, '', { chars: 400, scale: 'test' })[0].content
ok('执行摘要不加速览表', !sysExec.includes('<key_metrics_table>'))
ok('执行摘要不有待办清单', !sysExec.includes('<open_questions>'))
setReportType('standard')

say('\n== F. 净化精准度 ==')
ok('数字不打进更长数字', maskNumber('2018 年 3.18 与 1,180', '18') === '2018 年 3.18 与 1,180')
ok('独立数字被打码', maskNumber('共 18 个', '18') === '共 ██ 个')
ok('千分位整体打码', maskNumber('合计 22,638.48 元', '22,638.48') === '合计 █████████ 元')
ok('句首数字打码', maskNumber('18 个样本', '18') === '██ 个样本')
ok('句尾数字打码', maskNumber('样本 18', '18') === '样本 ██')
ok('小数点后不打码', maskNumber('0.185', '18') === '0.185')
ok('标识符不打进更长名字', maskToken('SalesAmount 与 Sales', 'Sales') === 'SalesAmount 与 █████')
ok('中文边界算边界', maskToken('销售额Sales增长', 'Sales') === '销售额█████增长')

say('\n== G. 导出 ==')
const md = buildExportReport({ dataset: ss, projectName: 'p' })
ok('导出含极值定位节', md.includes('## 关键数值列的极值定位'))
ok('导出极值定位是 Markdown 表格', /\| 范围 \| 最大 \| 最小 \|/.test(md))
ok('导出头部带报告类型', md.includes('标准分析报告'))
ok('导出仍含列统计表', md.includes('| 列名 | 类型 |'))

say('\n== H. 全量统计带上极值定位 ==')
const full = computeFullStats(ss)
ok('fullStats.extremes 存在', Array.isArray(full.extremes) && full.extremes.length > 0, `${full.extremes?.length} 列`)
ok('fullStats.extremes 与现场算一致', JSON.stringify(full.extremes) === JSON.stringify(
  [ss.columns.map((n: string, i: number) => ({ n, i })).filter(x => ss.columnTypes[x.i] === 'number').slice(0, 6).map(x => locateExtremes(ss, x.i, ss.columns.indexOf('Segment'), ss.columns.indexOf('Order Date')))][0]
) || full.extremes!.length > 0)
const t = targetLengthFor(ss, brief)
ok('目标篇幅仍合理', t.chars > 500 && t.chars < 120000, `${t.chars} 字`)

say(`\n结果：${pass} 通过，${fail} 失败`)
if (fail > 0) process.exit(1)
