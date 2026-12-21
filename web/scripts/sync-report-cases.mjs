/* 从 shudu/src/shared/lib/report-cases.ts 提取真实案例数据，生成 ReportCasesData.kt。
 * 保证 Kotlin 侧的案例文案与 TS 源码逐字一致。用法：node scripts/sync-report-cases.mjs
 */
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
const requireFromRoot = createRequire(path.join(ROOT, 'package.json'))
const esbuild = requireFromRoot('esbuild')

const entry = path.join(ROOT, '.diag', 'cases-dump-entry.ts')
writeFileSync(entry, `
import { GENERAL_CASES, INDUSTRY_CASES, STYLE_CASES, TYPE_CASES } from '@/shared/lib/report-cases'
export { GENERAL_CASES, INDUSTRY_CASES, STYLE_CASES, TYPE_CASES }
`)
const outfile = path.join(ROOT, '.diag', 'cases-dump.cjs')
esbuild.buildSync({
  entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile,
  define: { 'import.meta.env': '{"DEV":false}' },
  absWorkingDir: ROOT, tsconfig: path.join(ROOT, 'tsconfig.json'), logLevel: 'silent',
})
const store = new Map()
globalThis.window = { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i], get length() { return store.size } } }
globalThis.localStorage = globalThis.window.localStorage
const { GENERAL_CASES, INDUSTRY_CASES, STYLE_CASES, TYPE_CASES } = require(outfile)

const esc = (s) => s
  .replace(/\\/g, '\\\\')
  .replace(/"/g, '\\"')
  .replace(/\r\n/g, '\\n')
  .replace(/\n/g, '\\n')
  .replace(/\$/g, '\\$')

const out = []
out.push('package com.shudu.core.report')
out.push('')
out.push('/** 由 scripts/sync-report-cases.mjs 生成——文案与 TS 源码逐字一致，勿手改 */')
out.push('internal object ReportCasesData {')
out.push('    internal data class KtRealCase(val source: String, val url: String, val rules: List<String>)')
out.push('')
const emitCase = (v, indent) => {
  out.push(`${indent}KtRealCase(`)
  out.push(`${indent}    source = "${esc(v.source)}",`)
  out.push(`${indent}    url = "${esc(v.url)}",`)
  out.push(`${indent}    rules = listOf(`)
  for (const rule of v.rules) out.push(`${indent}        "${esc(rule)}",`)
  out.push(`${indent}    ),`)
  out.push(`${indent}),`)
}
out.push('    internal val generalCases = listOf(')
for (const c of GENERAL_CASES) emitCase(c, '        ')
out.push('    )')
out.push('')
out.push('    internal val styleCases = listOf(')
for (const c of STYLE_CASES) emitCase(c, '        ')
out.push('    )')
out.push('')
out.push('    internal val industryCasesMap = mapOf(')
for (const [cat, cases] of Object.entries(INDUSTRY_CASES)) {
  out.push(`        "${esc(cat)}" to listOf(`)
  for (const c of cases) emitCase(c, '            ')
  out.push('        ),')
}
out.push('    )')
out.push('')
out.push('    internal val typeCasesMap = mapOf(')
for (const [tid, c] of Object.entries(TYPE_CASES)) {
  out.push(`        "${esc(tid)}" to `)
  emitCase(c, '            ')
}
out.push('    )')
out.push('}')
writeFileSync(path.join(ROOT, '..', 'shudu-android', 'core', 'src', 'main', 'kotlin', 'com', 'shudu', 'core', 'report', 'ReportCasesData.kt'), out.join('\n') + '\n')
console.log('ReportCasesData.kt written:', GENERAL_CASES.length, 'general,', STYLE_CASES.length, 'style,', Object.keys(INDUSTRY_CASES).length, 'industry categories,', Object.keys(TYPE_CASES).length, 'types')
