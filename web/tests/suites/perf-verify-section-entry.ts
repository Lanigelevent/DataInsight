import fs from 'node:fs'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const text = fs.readFileSync('tests/reports/reports-batch1.md','utf8')
const sections = text.split(/(?=## [A-C]\d\.)/).filter(s => /^## [A-C]\d\./.test(s))
const brief = 'Sales（数值）：有效样本 9994，最小 0.44，最大 22,638.48，合计 2,297,201.07\n按「Region」分组求和：West：725,457.93（31.6%），3203 行'
say('开始校验', sections.length, '段')
const started = Date.now()
const r = verifyReport(sections[0], brief)
say('完成', Date.now()-started, 'ms', JSON.stringify({checked:r.checked, unsourced:r.unsourced.length, formula:r.formula.length, arith:r.arithmetic.length}))
