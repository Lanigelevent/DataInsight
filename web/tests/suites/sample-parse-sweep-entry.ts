import fs from 'node:fs'
import { parseTableFile } from '@/shared/lib/table-file.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { hasDistortedStats } from '@/shared/lib/dataset.ts'
async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
  const buf = fs.readFileSync(ATT)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  const t0 = Date.now()
  const parsed = await parseTableFile(ab, 'x.xlsx')
  say(`解析 ${((Date.now() - t0) / 1000).toFixed(1)}s：${parsed.table.rows.length} 行 × ${parsed.table.columns.length} 列，fullStats 有效行 ${parsed.fullStats?.validRows}`)
  const ds: any = {
    id: 'r', name: '地下空间三区一段汇总表.xlsx', importedAt: 1, categoryId: '',
    columns: parsed.table.columns, rows: parsed.table.rows,
    columnTypes: parsed.table.columnTypes, delimiter: '\t', truncated: false,
    fullStats: parsed.fullStats,
  }
  say('失真判定（应为 true，源文件行数 > 保存行数）：', hasDistortedStats(ds))
  const brief = buildDatasetBrief(ds)
  fs.writeFileSync('tests/fixtures/report-brief-full.txt', brief)
  const lines = brief.split('\n')
  let printing = false
  for (const line of lines) {
    if (line.startsWith('关键数值列的极值定位')) printing = true
    if (printing && line.startsWith('数据质量')) break
    if (printing) say(line)
  }
  say('--- 月度段 ---')
  let p2 = false
  for (const line of lines) {
    if (line.startsWith('按月汇总') || line.startsWith('按月均值')) p2 = true
    if (p2 && line.startsWith('数据质量')) break
    if (p2) say(line)
  }
}
main()
