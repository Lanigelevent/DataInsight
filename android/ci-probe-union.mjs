#!/usr/bin/env node
/* CI 变异分片并集闸门：只认每片自己的退出标记、汇总与贪婪变异名，不认外层任务退出码。 */
import fs from 'node:fs'

const files = process.argv.slice(2)
if (files.length < 2) {
  console.error('用法：node android/ci-probe-union.mjs <shard-log>...（至少 2 片）')
  process.exit(2)
}

const problems = []
const names = []
let expectedTotal = 0
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8')
  const exit = text.match(/SHARD_(\d+)_EXIT=(\d+)/)
  if (!exit) problems.push(`${file}: 缺 SHARD_i_EXIT 标记`)
  else if (Number(exit[2]) !== 0) problems.push(`${file}: SHARD_${exit[1]}_EXIT=${exit[2]}`)

  const summary = text.match(/== 汇总：正向 (\d+)\/(\d+) 通过，变异自证 (\d+)\/(\d+) 有效/)
  if (!summary) {
    problems.push(`${file}: 缺正向/变异汇总`)
  } else {
    const [, posGreen, posTotal, mutGreen, mutTotal] = summary
    if (posGreen !== posTotal || mutGreen !== mutTotal) {
      problems.push(`${file}: 汇总不是全绿（正向 ${posGreen}/${posTotal}，变异 ${mutGreen}/${mutTotal}）`)
    }
    expectedTotal += Number(mutTotal)
  }

  const local = []
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[(FAIL|x)\]/.test(line)) problems.push(`${file}: 失败行 ${line.slice(0, 120)}`)
    const match = line.match(/变异「(.+)」(?=→|没落到点上|把)/)
    if (match) local.push(match[1])
  }
  if (summary && local.length !== Number(summary[4])) {
    problems.push(`${file}: 贪婪抽取 ${local.length} 支，汇总声明 ${summary[4]} 支`)
  }
  names.push(...local)
}

const counts = new Map()
for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
const duplicates = [...counts.entries()].filter(([, count]) => count > 1)
if (duplicates.length) problems.push(`重复变异 ${duplicates.length} 支：${duplicates.slice(0, 5).map(([name]) => name).join('；')}`)
if (names.length !== counts.size) problems.push(`总数 ${names.length} ≠ 唯一 ${counts.size}`)
if (expectedTotal !== counts.size) problems.push(`汇总合计 ${expectedTotal} ≠ 并集唯一 ${counts.size}`)

if (problems.length) {
  console.error('== CI 变异并集不过 ==')
  for (const problem of problems) console.error(`  · ${problem}`)
  process.exit(1)
}
console.log(`== CI 变异并集：${counts.size}/${expectedTotal} 唯一，0 重复，0 FAIL，${files.length} 片全绿 ==`)
