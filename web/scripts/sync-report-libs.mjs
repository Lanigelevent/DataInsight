/* 从 shudu/src/shared/lib 的三个库文件提取数据，生成 ReportLibData.kt。
 * 保证 Kotlin 侧的 prompt 文案与 TS 源码逐字一致（门 B 前提）。
 * 用法：node scripts/sync-report-libs.mjs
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

// esbuild 打包三个库文件（注入 localStorage mock），然后 import 拿数据
const entry = path.join(ROOT, '.diag', 'lib-dump-entry.ts')
writeFileSync(entry, `
import { REPORT_TYPES } from '@/shared/lib/report-types'
import { REPORT_STYLES } from '@/shared/lib/report-styles'
import { INDUSTRIES } from '@/shared/lib/industries'
export { REPORT_TYPES, REPORT_STYLES, INDUSTRIES }
`)
const outfile = path.join(ROOT, '.diag', 'lib-dump.cjs')
esbuild.buildSync({
  entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile,
  define: { 'import.meta.env': '{"DEV":false}' },
  absWorkingDir: ROOT, tsconfig: path.join(ROOT, 'tsconfig.json'), logLevel: 'silent',
})
const store = new Map()
globalThis.window = { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i], get length() { return store.size } } }
globalThis.localStorage = globalThis.window.localStorage
const { REPORT_TYPES, REPORT_STYLES, INDUSTRIES } = require(outfile)

const esc = (s) => s
  .replace(/\\/g, '\\\\')
  .replace(/"/g, '\\"')
  .replace(/\r\n/g, '\\n')
  .replace(/\n/g, '\\n')
  .replace(/\$/g, '\\$')

const out = []
out.push('package com.shudu.core.report')
out.push('')
out.push('/** 由 scripts/sync-report-libs.mjs 生成——文案与 TS 源码逐字一致，勿手改 */')
out.push('internal object ReportLibData {')
out.push('    internal val reportTypes = listOf(')
for (const t of REPORT_TYPES) {
  out.push(`        ReportType(id = "${esc(t.id)}", label = "${esc(t.label)}", hint = "${esc(t.hint)}", prompt = "${esc(t.prompt)}"),`)
}
out.push('    )')
out.push('    internal val reportStyles = listOf(')
for (const s of REPORT_STYLES) {
  out.push(`        ReportStyle(id = "${esc(s.id)}", label = "${esc(s.label)}", hint = "${esc(s.hint)}", tone = "${esc(s.tone)}", length = "${esc(s.length)}", prompt = "${esc(s.prompt)}"),`)
}
out.push('    )')
out.push('    internal val industries = listOf(')
for (const i of INDUSTRIES) {
  out.push(`        IndustryProfile(id = "${esc(i.id)}", label = "${esc(i.label)}", category = "${esc(i.category)}", hint = "${esc(i.hint)}", focus = "${esc(i.focus)}", format = "${esc(i.format)}", prompt = "${esc(i.prompt)}"),`)
}
out.push('    )')
out.push('}')
out.push('')

const dest = path.resolve(here, '..', '..', 'shudu-android', 'core', 'src', 'main', 'kotlin', 'com', 'shudu', 'core', 'report', 'ReportLibData.kt')
writeFileSync(dest, out.join('\n'))
console.log(`written: ${dest} (${REPORT_TYPES.length} types / ${REPORT_STYLES.length} styles / ${INDUSTRIES.length} industries)`)
