import fs from 'node:fs'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const text = fs.readFileSync('tests/reports/reports-batch1.md','utf8')
const sections = text.split(/(?=## [A-C]\d\.)/).filter(s => /^## [A-C]\d\./.test(s))
const brief = 'Sales（数值）：合计 2,297,201.07\nWest：725,457.93（31.6%）'
const body = sections[0]
say('行数', body.split('\n').length, '字符数', body.length)
const lines = body.split('\n').map(l=>l.trim()).filter(l=>l!=='')
let acc = ''
for (let i = 0; i < lines.length; i++) {
  acc += (i > 0 ? '\n' : '') + lines[i]
  const start = Date.now()
  verifyReport(acc, brief)
  const ms = Date.now() - start
  if (ms > 300) { say(`第 ${i} 行后变慢 ${ms}ms，该行: ${lines[i].slice(0,90)}`); break }
}
say('完成')
