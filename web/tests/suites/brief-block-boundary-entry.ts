import fs from 'node:fs'
import { parseTableFile } from '@/shared/lib/table-file.ts'
async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
  const buf = fs.readFileSync(ATT)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  const parsed = await parseTableFile(ab, 'x.xlsx')
  const rows = parsed.table.rows
  for (const i of [0, 1, 11, 30, 34, 35, 36, 47, 55, 66]) {
    const r = rows[i]
    const nonEmptyObs = r.slice(2).filter(v => (v ?? '').trim() !== '').length
    say(`行${i + 1} A=${JSON.stringify(r[0])} B=${JSON.stringify(r[1])} 非空观测列=${nonEmptyObs}/785`)
  }
  // 第一块 vs 第二块 的非空观测列总数
  let b1 = 0, b2 = 0
  for (let i = 0; i < 32; i += 1) b1 += rows[i].slice(2).filter(v => (v ?? '').trim() !== '').length
  for (let i = 34; i < 67; i += 1) b2 += rows[i].slice(2).filter(v => (v ?? '').trim() !== '').length
  say(`块一（行1-32，点号在A列）非空观测 = ${b1}`)
  say(`块二（行35-67，点号在B列）非空观测 = ${b2}`)
}
main()
