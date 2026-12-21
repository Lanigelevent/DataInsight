import fs from 'node:fs'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const text = fs.readFileSync('tests/reports/reports-batch1.md','utf8')
const sections = text.split(/(?=## [A-C]\d\.)/).filter(s => /^## [A-C]\d\./.test(s))
const brief = 'Sales（数值）：合计 2,297,201.07\nWest：725,457.93（31.6%）'
// 逐行调用，找出卡住的那一行
const body = sections[0]
for (const line of body.split('\n')) {
  const t = line.trim()
  if (t === '') continue
  const start = Date.now()
  try { verifyReport(t, brief) } catch (e) { say('ERR', e) }
  const ms = Date.now() - start
  if (ms > 200) say(`慢行 ${ms}ms: ${t.slice(0,80)}`)
}
say('逐行完成')
