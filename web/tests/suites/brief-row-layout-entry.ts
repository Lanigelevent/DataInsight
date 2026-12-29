import fs from 'node:fs'
import { parseTableFile } from '@/shared/lib/table-file.ts'
async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
  const buf = fs.readFileSync(ATT)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  const parsed = await parseTableFile(ab, 'x.xlsx')
  const rows = parsed.table.rows
  const cols = parsed.table.columns
  say('列数', cols.length, '行数', rows.length)
  for (let i = 0; i < 6; i += 1) {
    const r = rows[i] ?? []
    say(`行${i + 1} len=${r.length} 前6=[${r.slice(0, 6).map(v => JSON.stringify(v)).join(', ')}]`)
  }
  say('表头前6：', cols.slice(0, 6))
  // 统计每行长度分布
  const lens = new Map<number, number>()
  for (const r of rows) lens.set(r.length, (lens.get(r.length) ?? 0) + 1)
  say('行长分布：', [...lens.entries()])
  // 2020-07-12 列的值抽样
  const c2 = cols.indexOf('2020-07-12')
  say('「2020-07-12」列 index', c2, '前 8 个值：', rows.slice(0, 8).map(r => r[c2]))
  const c3 = c2 + 1
  say('下一列（' + cols[c3] + '）前 8 个值：', rows.slice(0, 8).map(r => r[c3]))
}
main()
