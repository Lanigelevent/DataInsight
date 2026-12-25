#!/usr/bin/env node
/**
 * 离线覆盖率门禁：读取 JaCoCo XML 并检查 LINE / BRANCH 覆盖率下限。
 *
 * 用法：node android/coverage-check.mjs [--report <xml>] [--min-line 40] [--min-branch 25]
 * 退出码：0 达标；1 低于下限或读数/报告缺失；2 用法错误。
 * 报告由 `:app:qaCoverageReport` 生成（android/app/build/reports/jacoco/qaCoverageReport/qaCoverageReport.xml）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_REPORT = path.join(HERE, 'app', 'build', 'reports', 'jacoco', 'qaCoverageReport', 'qaCoverageReport.xml')

function valueOf(flag, fallback) {
  const index = process.argv.indexOf(flag)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

const reportPath = valueOf('--report', DEFAULT_REPORT)
const minLine = Number(valueOf('--min-line', '40'))
const minBranch = Number(valueOf('--min-branch', '25'))
if (!Number.isFinite(minLine) || !Number.isFinite(minBranch) || minLine < 0 || minBranch < 0) {
  console.error('用法：node android/coverage-check.mjs [--report <xml>] [--min-line 40] [--min-branch 25]')
  process.exit(2)
}
if (!fs.existsSync(reportPath)) {
  console.error(`覆盖率报告不存在：${reportPath}（先跑 :app:qaCoverageReport）`)
  process.exit(1)
}

const xml = fs.readFileSync(reportPath, 'utf8')
const totals = { LINE: null, BRANCH: null }
for (const m of xml.matchAll(/<counter type="(LINE|BRANCH)" missed="(\d+)" covered="(\d+)"\/>/g)) {
  totals[m[1]] = { missed: Number(m[2]), covered: Number(m[3]) }
}
if (!totals.LINE || !totals.BRANCH) {
  console.error('报告里没有 LINE/BRANCH 汇总计数（报告格式变了或为空）')
  process.exit(1)
}

const pct = (c) => (c.covered + c.missed === 0 ? 0 : (c.covered / (c.covered + c.missed)) * 100)
const linePct = pct(totals.LINE)
const branchPct = pct(totals.BRANCH)
console.log(`覆盖率：LINE ${linePct.toFixed(1)}%（覆盖 ${totals.LINE.covered} / 未覆盖 ${totals.LINE.missed}），BRANCH ${branchPct.toFixed(1)}%（覆盖 ${totals.BRANCH.covered} / 未覆盖 ${totals.BRANCH.missed}）`)
if (linePct < minLine) console.error(`LINE 覆盖率 ${linePct.toFixed(1)}% 低于下限 ${minLine}%`)
if (branchPct < minBranch) console.error(`BRANCH 覆盖率 ${branchPct.toFixed(1)}% 低于下限 ${minBranch}%`)
if (linePct < minLine || branchPct < minBranch) process.exit(1)
console.log(`覆盖率门禁通过（LINE ≥ ${minLine}%，BRANCH ≥ ${minBranch}%）`)
