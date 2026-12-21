import fs from 'node:fs'
import { parseTableFile } from '@/shared/lib/table-file.ts'
import { summarize, pickDefaultColumns } from '@/shared/lib/dataset.ts'
async function main() {
const ATT = 'C:/Users/11408/.zcode/workspace/default/attachments/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：原业务 xlsx 夹具（attachments/26098215-*.xlsx）不在交接包内；本套件依赖该文件，无法运行'); process.exit(0) }
const buf = fs.readFileSync(ATT)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
const parsed = await parseTableFile(ab, 'x.xlsx')
const ds: any = { id:'r', name:'x', importedAt:1, categoryId:'', columns: parsed.table.columns,
  rows: parsed.table.rows, columnTypes: parsed.table.columnTypes, delimiter:'\t', truncated:false }
const stats = summarize(ds)
const textCols = stats.filter(s => s.type === 'text')
say('文本列 ' + textCols.length + ' 个，行数 ' + ds.rows.length + '：')
for (const c of textCols) {
  say('  ' + c.name.padEnd(12) + ' distinct=' + String(c.distinct ?? '?').padStart(4) + '  非空=' + c.count + '  前3=' + (c.topValues ?? []).slice(0,3).map(v=>v.value).join('/'))
}
const d = pickDefaultColumns(ds)
say('\npickDefaultColumns → category=' + ds.columns[d.category] + ' value=' + ds.columns[d.value] + ' x=' + ds.columns[d.x])
say('当前 upper = min(50, max(2, floor(67/5))) = ' + Math.min(50, Math.max(2, Math.floor(67/5))))
}
main()
