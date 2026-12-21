#!/usr/bin/env node
/* =============================================================================
 * 从 export/ 的分卷还原出工程文件（scripts/export-sources.mjs 的逆操作）
 *
 * 用法：
 *   node scripts/import-sources.mjs export/          # 还原到当前目录
 *   node scripts/import-sources.mjs export/ --dry-run # 只打印会写哪些文件
 *
 * 解析规则（与导出侧一一对应）：
 *   文件以 `### \`相对路径\`` 开头，紧跟一个代码块。代码块的围栏长度由导出侧按
 *   内容里最长的反引号串决定（内容里出现 ``` 时用 ```` 包），所以这里必须
 *   **读围栏长度**再匹配闭合，不能写死三反引号。
 *
 * 安全：只写 export 里出现过的路径；不跟随 `..`；不覆盖非空目录以外的冲突
 * （默认覆盖，因为还原的语义就是"把文件放成导出时的样子"）。
 * ========================================================================== */

import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, normalize, sep } from 'node:path'

const args = process.argv.slice(2)
const srcDir = args.find((a) => !a.startsWith('--')) ?? 'export'
const dryRun = args.includes('--dry-run')

if (!existsSync(srcDir)) {
  process.stderr.write(`✗ 目录不存在：${srcDir}\n`)
  process.exit(1)
}

const parts = readdirSync(srcDir)
  .filter((name) => /^part-\d+\.md$/.test(name))
  .sort()

if (parts.length === 0) {
  process.stderr.write(`✗ ${srcDir} 里没有 part-NN.md\n`)
  process.exit(1)
}

/** 从一卷里解析出 [{ path, content }] */
function parseVolume(text) {
  const out = []
  const lines = text.split('\n')
  let i = 0
  while (i < lines.length) {
    const heading = /^### `(.+)`$/.exec(lines[i])
    if (!heading) { i += 1; continue }
    const path = heading[1]
    i += 1
    // 跳过标题与围栏之间的空行
    while (i < lines.length && lines[i].trim() === '') i += 1
    if (i >= lines.length) break

    const open = /^(`{3,})[a-z]*$/.exec(lines[i])
    if (!open) {
      process.stderr.write(`✗ ${path}：标题后没有代码块围栏，跳过\n`)
      continue
    }
    const fence = open[1]
    i += 1
    const body = []
    while (i < lines.length && lines[i] !== fence) {
      body.push(lines[i])
      i += 1
    }
    if (i >= lines.length) {
      process.stderr.write(`✗ ${path}：代码块没有闭合，跳过\n`)
      continue
    }
    i += 1 // 跳过闭合围栏
    // 导出侧写回时去掉了末尾换行，这里补回来（源码文件都以 \n 结尾）
    out.push({ path, content: `${body.join('\n')}\n` })
  }
  return out
}

const entries = []
for (const name of parts) {
  entries.push(...parseVolume(readFileSync(join(srcDir, name), 'utf8')))
}

/** 只接受相对路径，且不能跳出当前目录 */
function safeTarget(rel) {
  const normalized = normalize(rel)
  if (normalized.startsWith('..') || normalized.includes(`..${sep}`)) return undefined
  if (normalized.startsWith(sep)) return undefined
  return normalized
}

let written = 0
const rejected = []
for (const { path, content } of entries) {
  const target = safeTarget(path)
  if (!target) { rejected.push(path); continue }
  if (dryRun) {
    process.stdout.write(`  ${target}  ${Buffer.byteLength(content)} B\n`)
    written += 1
    continue
  }
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, content)
  written += 1
}

const log = (line = '') => process.stdout.write(`${line}\n`)
log(`${dryRun ? '将写入' : '已写入'} ${written} 个文件（来自 ${parts.length} 卷）`)
if (rejected.length > 0) {
  log(`✗ 拒绝 ${rejected.length} 个不安全的路径：${rejected.join('、')}`)
  process.exit(1)
}
if (dryRun) log('\n去掉 --dry-run 即真正写入')
else log('\n下一步：npm install → npm run typecheck → npm test')
