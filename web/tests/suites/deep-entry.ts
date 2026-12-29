/* 深度实测：把这份 787 列文件的所有问题摸全 */
import fs from 'node:fs'
import { parseTableFile } from '@/shared/lib/table-file.ts'
import { buildDatasetBrief, planBriefBudget, profileDataset, targetLengthFor, outputCeilingFor, estimateTokens } from '@/shared/lib/ai-insight.ts'
import { insightMessages } from '@/shared/lib/ai-insight.ts'
import { hasDistortedStats } from '@/shared/lib/dataset.ts'
import { recommendIndustry } from '@/shared/lib/industry-match.ts'
import { summarize, correlate, aggregateBy, detectAllOutliers, analyzeQuality } from '@/shared/lib/dataset.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'

async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
const FILE = ATT
const buf = fs.readFileSync(FILE)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
const t0 = Date.now()
const parsed = await parseTableFile(ab, 'x.xlsx')
const parseMs = Date.now() - t0
const dataset: any = { id:'r', name:'地下空间三区一段汇总表.xlsx', importedAt:1, categoryId:'',
  columns: parsed.table.columns, rows: parsed.table.rows, columnTypes: parsed.table.columnTypes,
  delimiter: parsed.table.delimiter, truncated: parsed.table.truncated,
  sourceRows: parsed.fullStats?.totalRows, fullStats: parsed.fullStats }

say('== A. 导入 ==')
say('   耗时 ' + parseMs + ' ms / 文件 ' + (buf.length/1024/1024).toFixed(1) + ' MB')
say('   工作表 ' + (parsed.origin ?? ''))
say('   ' + parsed.table.rows.length + ' 行 × ' + parsed.table.columns.length + ' 列')
say('   落盘体积(JSON) ' + JSON.stringify(dataset).length + ' 字节 ≈ ' + (JSON.stringify(dataset).length/1024).toFixed(0) + ' KB')
say('   fullStats ' + (parsed.fullStats ? JSON.stringify(parsed.fullStats).length + ' 字节' : '无'))

say('\n== B. 数据质量 ==')
const q = analyzeQuality(dataset)
say('   空值率 ' + (q.emptyRate*100).toFixed(1) + '% / 重复行 ' + q.duplicateRows + ' / 空列 ' + (dataset.columns.length - dataset.columns.filter((c:string,i:number)=>dataset.rows.some((r:string[])=>(r[i]??'').trim()!=='')).length))
const stats = summarize(dataset)
const idCols = stats.filter(s => /^(列\\d+|\\d+)$/.test(s.name))
say('   疑似空名/编号列 ' + idCols.length + ' 个: ' + idCols.slice(0,8).map(s=>s.name).join(', '))
const numCols = stats.filter(s => s.type === 'number')
const textCols = stats.filter(s => s.type === 'text')
say('   数值列 ' + numCols.length + ' / 文本列 ' + textCols.length)
// 文本列里其实是数值的（类型误判）
const misTyped = textCols.filter(s => s.topValues && s.topValues.length > 0 && s.topValues.slice(0,3).every(v => /^-?[\\d,.]+%?$/.test(v.value)))
say('   疑似类型误判（文本列但取值是数字）: ' + misTyped.map(s=>s.name).join(', ') || '无')

say('\n== C. 摘要与预算 ==')
const tb = Date.now()
const brief = buildDatasetBrief(dataset)
const briefMs = Date.now() - tb
say('   摘要 ' + brief.length + ' 字 / 耗时 ' + briefMs + ' ms')
const b = planBriefBudget(dataset)
say('   预算 ' + b.total + ' / 列上限 ' + b.maxColumns + ' ' + b.detail + ' / 样本 ' + b.sampleRows + ' 行 / 分组 ' + b.groupTopN + ' / 月度 ' + b.monthlyPoints)
const p = profileDataset(dataset)
say('   有效行 ' + p.validRows + ' / 有效列 ' + p.validColumns + ' / 密度 ' + p.density.toFixed(3))
say('   失真: ' + hasDistortedStats(dataset))

say('\n== D. 摘要实际内容抽样 ==')
const monthly = brief.split('\\n').find(l => l.startsWith('按月'))
say('   ' + (monthly ? monthly.slice(0, 150) : '无月度序列'))
const grouped = brief.split('\\n').find(l => l.startsWith('按「'))
say('   ' + (grouped ? grouped.slice(0, 150) : '无分组聚合'))
const outlier = brief.split('\\n').find(l => l.startsWith('- ') && l.includes('IQR'))
say('   ' + (outlier ? outlier.slice(0, 150) : '无异常'))
say('   样本行数 ' + (brief.match(/^\\d+,/gm) ?? []).length)

say('\n== E. 行业推荐 ==')
const rec = recommendIndustry(dataset.columns)
say('   推荐 ' + rec.industryId + '（把握 ' + rec.confidence.toFixed(2) + '）')
say('   理由: ' + rec.reason)
say('   命中信号: ' + (rec.alternatives ?? []).flatMap(a => a.hits).slice(0,6).join(', '))

say('\n== F. 提示词与天花板 ==')
setIndustry(rec.industryId); setReportType('standard'); setReportStyle('professional')
const msgs = insightMessages(brief, '')
const inputText = msgs.map(m => m.content).join('\\n')
const tgt = targetLengthFor(dataset, brief)
say('   system ' + msgs[0].content.length + ' 字 / user ' + msgs[1].content.length + ' 字')
say('   输入 ' + estimateTokens(inputText) + ' token')
say('   目标 ' + tgt.chars + ' 字（' + tgt.scale + '）')
say('   天花板 ' + outputCeilingFor(tgt.chars, inputText) + ' token')

say('\n== G. 自校验（拿摘要当 brief 自审）==')
const v = verifyReport(brief.slice(0, 3000), brief)
say('   ' + JSON.stringify({ checked: v.checked, unsourced: v.unsourced.length, arithmetic: v.arithmetic.length, relations: v.relations.length, fields: v.fields.length }))
}
main()
