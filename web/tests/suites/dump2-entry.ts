import fs from 'node:fs'
import { parseTableFile } from '@/shared/lib/table-file.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
async function main() {
const ATT = 'C:/Users/11408/.zcode/workspace/default/attachments/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：原业务 xlsx 夹具（attachments/26098215-*.xlsx）不在交接包内；本套件依赖该文件，无法运行'); process.exit(0) }
const buf = fs.readFileSync(ATT)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
const parsed = await parseTableFile(ab, 'x.xlsx')
const dataset: any = { id:'r', name:'x.xlsx', importedAt:1, categoryId:'',
  columns: parsed.table.columns, rows: parsed.table.rows, columnTypes: parsed.table.columnTypes,
  delimiter: parsed.table.delimiter, truncated: parsed.table.truncated,
  sourceRows: parsed.fullStats?.totalRows, fullStats: parsed.fullStats }
const brief = buildDatasetBrief(dataset)
const lines = brief.split('\n')
say('总行数 ' + lines.length)
// 打印非列统计行
say('\n--- 非「- 列名（...）」行 ---')
lines.forEach((l, i) => {
  if (!/^- .+[（(]/.test(l)) say(`  ${i}: ${l.slice(0, 180)}`)
})
say('\n--- 最后 8 行 ---')
lines.slice(-8).forEach(l => say('  ' + l.slice(0, 200)))
}
main()
