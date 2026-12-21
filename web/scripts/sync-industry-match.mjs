/* 从 shudu/src/shared/lib/industry-match.ts 源码提取信号词表，生成 IndustryMatchData.kt。
 * STRONG_SIGNALS / INDUSTRY_SIGNALS 是模块私有 const，导不出——按行解析源码字面量。
 * 保证 Kotlin 侧信号词与 TS 源码逐字一致。用法：node scripts/sync-industry-match.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
const source = readFileSync(path.join(ROOT, 'src/shared/lib/industry-match.ts'), 'utf8')

/** 解析一个 Record<IndustryId, string[]> 字面量：每条目一行 `key: ['a', 'b'],` */
function parseTable(name) {
  const start = source.indexOf(`const ${name}`)
  if (start === -1) throw new Error(`${name} not found`)
  const open = source.indexOf('{', start)
  // 括号配对找闭括号（字符串里没有 {}，安全）
  let depth = 0
  let end = -1
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1
    if (source[i] === '}') {
      depth -= 1
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  const body = source.slice(open + 1, end).replace(/\s+/g, ' ')
  const table = {}
  const entryRegex = /(\w+):\s*\[([^\]]*)\]/g
  let m
  while ((m = entryRegex.exec(body)) !== null) {
    const values = m[2].split("', '").map((v) => v.trim().replace(/^'|'$/g, ''))
    table[m[1]] = values.filter((v) => v !== '')
  }
  return table
}

const strongSignals = parseTable('STRONG_SIGNALS')
const industrySignals = parseTable('INDUSTRY_SIGNALS')
const thresholdMatch = /MATCH_THRESHOLD = ([\d.]+)/.exec(source)
const threshold = thresholdMatch ? thresholdMatch[1] : '0.6'

const esc = (s) => s
  .replace(/\\/g, '\\\\')
  .replace(/"/g, '\\"')
  .replace(/\r\n/g, '\\n')
  .replace(/\n/g, '\\n')
  .replace(/\$/g, '\\$')

const emitMap = (name, obj) => {
  const out = []
  out.push(`    internal val ${name} = mapOf(`)
  for (const [id, signals] of Object.entries(obj)) {
    if (signals.length === 0) continue
    out.push(`        "${esc(id)}" to listOf(`)
    for (const s of signals) out.push(`            "${esc(s)}",`)
    out.push('        ),')
  }
  out.push('    )')
  return out
}

const out = []
out.push('package com.shudu.core.report')
out.push('')
out.push('/** 由 scripts/sync-industry-match.mjs 生成——信号词与 TS 源码逐字一致，勿手改 */')
out.push('internal object IndustryMatchData {')
out.push(`    internal const val MATCH_THRESHOLD = ${threshold}`)
out.push('')
out.push(...emitMap('strongSignals', strongSignals))
out.push('')
out.push(...emitMap('industrySignals', industrySignals))
out.push('}')
writeFileSync(
  path.join(ROOT, '..', 'shudu-android', 'core', 'src', 'main', 'kotlin', 'com', 'shudu', 'core', 'report', 'IndustryMatchData.kt'),
  out.join('\n') + '\n',
)
console.log('IndustryMatchData.kt written:', Object.keys(industrySignals).length, 'industries, threshold', threshold)
