import fs from 'node:fs'
import { parseTableFile } from '@/shared/lib/table-file.ts'
async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
  const buf = fs.readFileSync(ATT)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  const parsed = await parseTableFile(ab, 'x.xlsx')
  const rows = parsed.table.rows
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i]
    say(`行${String(i + 1).padStart(2)} A=${JSON.stringify((r[0] ?? '').slice(0, 10))} B=${JSON.stringify((r[1] ?? '').slice(0, 10))} C=${JSON.stringify((r[2] ?? '').slice(0, 10))} D=${JSON.stringify((r[3] ?? '').slice(0, 10))}`)
  }
}
main()
