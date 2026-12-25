import { MAX_TABLE_FILE_BYTES, parseTableFile } from '@/shared/lib/table-file'

let pass = 0
let fail = 0
const ok = (label: string, cond: boolean, detail = '') => {
  if (cond) { pass++; say(`  ok   ${label}${detail ? ` → ${detail}` : ''}`) }
  else { fail++; say(`FAIL  ${label}${detail ? ` → ${detail}` : ''}`) }
}

say('== 文件解析大小上限（P0/P2） ==')
{
  const over = new ArrayBuffer(MAX_TABLE_FILE_BYTES + 1)
  let message = ''
  try {
    await parseTableFile(over, 'too-big.csv')
  } catch (error) {
    message = error instanceof Error ? error.message : String(error)
  }
  ok('超过 25MB 直接拒绝并说明上限', message.includes('25MB'), message || '(未抛错)')
}

{
  const bytes = new TextEncoder().encode('a,b\n1,2\n3,4\n')
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  const parsed = await parseTableFile(buf, 'small.csv')
  ok('小文件仍正常解析（阈值不误伤）', parsed.table.rows.length === 2 && parsed.table.columns.length === 2,
    `${parsed.table.rows.length}×${parsed.table.columns.length}`)
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
