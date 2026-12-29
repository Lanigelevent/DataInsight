/* 真实文件实测：地下空间三区一段汇总表.xlsx（11MB） */
import fs from 'node:fs'
import { parseTableFile } from '@/shared/lib/table-file.ts'
import { buildDatasetBrief, planBriefBudget, profileDataset, outputCeilingFor, estimateTokens, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { hasDistortedStats } from '@/shared/lib/dataset.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { insightMessages } from '@/shared/lib/ai-insight.ts'

const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
const FILE = ATT
const buf = fs.readFileSync(FILE)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
say(`文件大小 ${(buf.length / 1024 / 1024).toFixed(1)} MB\n`)

say('== 1. 解析（含截断前全量统计）==')
const t0 = Date.now()
const parsed = await parseTableFile(ab, '地下空间三区一段汇总表.xlsx')
say(`   耗时 ${Date.now() - t0} ms`)
say(`   origin: ${parsed.origin ?? '（无）'}`)
say('   保留行数 ' + parsed.table.rows.length + '（上限 10000）')
say(`   列数 ${parsed.table.columns.length}`)
say(`   truncated=${parsed.table.truncated} totalRows=${parsed.table.totalRows}`)
say(`   fullStats: ${parsed.fullStats ? '有' : '无'}`)
if (parsed.fullStats) {
  say(`   fullStats.totalRows=${parsed.fullStats.totalRows} validRows=${parsed.fullStats.validRows}`)
  say(`   fullStats.density=${parsed.fullStats.density.toFixed(3)}`)
  say(`   fullStats 体积 ${JSON.stringify(parsed.fullStats).length} 字节`)
  say(`   grouped: ${parsed.fullStats.grouped ? parsed.fullStats.grouped.dimension + ' × ' + parsed.fullStats.grouped.metric + `（${parsed.fullStats.grouped.items.length} 组）` : '无'}`)
  say(`   monthly: ${parsed.fullStats.monthly ? parsed.fullStats.monthly.metric + `（${parsed.fullStats.monthly.points.length} 点）` : '无'}`)
  say(`   correlations: ${parsed.fullStats.correlations?.length ?? 0} 对`)
}

say('\n== 3. fullStats 体积构成 ==')
if (parsed.fullStats) {
  const colsSize = JSON.stringify(parsed.fullStats.columns).length
  const groupedSize = JSON.stringify(parsed.fullStats.grouped ?? null).length
  const monthlySize = JSON.stringify(parsed.fullStats.monthly ?? null).length
  const corrSize = JSON.stringify(parsed.fullStats.correlations ?? null).length
  say('   columns ' + colsSize + ' 字节（' + parsed.fullStats.columns.length + ' 列）')
  say('   grouped ' + groupedSize + ' / monthly ' + monthlySize + ' / correlations ' + corrSize)
  say('   合计 ' + JSON.stringify(parsed.fullStats).length + ' 字节')
  const textCols = parsed.fullStats.columns.filter(c => c.type === 'text' && c.topValues)
  say('   带 topValues 的文本列 ' + textCols.length + ' 个，平均每个 ' + Math.round(JSON.stringify(textCols.map(c=>c.topValues)).length / Math.max(textCols.length,1)) + ' 字节')
}

say('\n== 4. 摘要与预算 ==')
const dataset: any = { id:'real', name:'地下空间三区一段汇总表.xlsx', importedAt:1, categoryId:'',
  columns: parsed.table.columns, rows: parsed.table.rows, columnTypes: parsed.table.columnTypes,
  delimiter: parsed.table.delimiter, truncated: parsed.table.truncated,
  sourceRows: parsed.fullStats?.totalRows, fullStats: parsed.fullStats }
const brief = buildDatasetBrief(dataset)
const monthlyLine = brief.split('\n').find(l => l.startsWith('按月'))
say('   brief 月度序列: ' + (monthlyLine ? monthlyLine.slice(0, 200) : '无'))
say('   摘要长度 ' + brief.length + ' 字')
const budget = planBriefBudget(dataset)
say('   预算 ' + budget.total + ' 字 / 列上限 ' + budget.maxColumns + ' / ' + budget.detail + ' / 样本 ' + budget.sampleRows + ' 行 / 白名单 ' + budget.listedNumbers)
const prof = profileDataset(dataset)
say('   有效行 ' + prof.validRows + ' / 有效列 ' + prof.validColumns + ' / 密度 ' + prof.density.toFixed(3) + ' / 数值列 ' + prof.numericColumns + ' / 分组维度 ' + prof.groupColumns)
say('   失真判定: ' + hasDistortedStats(dataset))
say('\n== 5. 提示词体量与天花板 ==')
setIndustry('general'); setReportType('standard'); setReportStyle('professional')
const msgs = insightMessages(brief, '')
const inputText = msgs.map(m => m.content).join('\n')
const target = targetLengthFor(dataset, brief)
say('   system ' + msgs[0].content.length + ' 字 / user ' + msgs[1].content.length + ' 字')
say('   输入合计 ' + estimateTokens(inputText) + ' token')
say('   目标篇幅 ' + target.chars + ' 字（' + target.scale + '）')
say('   天花板 ' + outputCeilingFor(target.chars, inputText) + ' token')

say('\n== 2. 列清单 ==')
parsed.table.columns.forEach((c, i) => {
  say(`   ${String(i + 1).padStart(2)}. ${c}  [${parsed.table.columnTypes[i]}]`)
})
}
main()
