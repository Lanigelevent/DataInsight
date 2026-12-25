/* =============================================================================
 * 回归测试入口（Windows / 无 bash 环境版）：行为与 tests/run.sh 一致。
 *
 * 差异（两处，均为修正而非行为变更）：
 *   1. 用 esbuild 的 JS API 代替 npx 子进程（Windows 下 npm shim 不可靠）；
 *      "Top-level await" 回退 esm 的逻辑保持不变。
 *   2. 打包失败**计入失败**（run.sh 里 continue 跳过、不进 fail 计数——
 *      那会让"打包不了"的套件从汇总里消失，看着全绿其实没跑）。
 *
 * 用法：
 *   node tests/run.mjs              # 全量
 *   node tests/run.mjs <关键字>      # 只跑名字含关键字的套件
 * =============================================================================
 */
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(ROOT) // 套件里的相对路径 tests/sample/ 才找得到

const FILTER = process.argv[2] ?? ''
const OUT = '.test-build'
fs.mkdirSync(OUT, { recursive: true })

const requireFromRoot = createRequire(path.join(ROOT, 'package.json'))
const esbuild = requireFromRoot('esbuild')

const BASE = {
  bundle: true,
  platform: 'node',
  define: { 'import.meta.env': '{"DEV":false}' },
  inject: [path.join(ROOT, 'tests', 'say.ts')],
  loader: { '.svg': 'dataurl' },
  logLevel: 'silent',
  absWorkingDir: ROOT,
}

async function bundle(entry, format, outfile) {
  await esbuild.build({ ...BASE, entryPoints: [entry], format, outfile })
}

let pass = 0
let fail = 0
const failed = []
const skipped = []

for (const src of fs.readdirSync(path.join(ROOT, 'tests', 'suites')).sort()) {
  if (!src.endsWith('-entry.ts')) continue
  const name = src.slice(0, -'-entry.ts'.length)
  if (FILTER && !name.includes(FILTER)) continue

  const entry = path.join(ROOT, 'tests', 'suites', src)
  let outfile = path.join(ROOT, OUT, `${name}.cjs`)
  try {
    await bundle(entry, 'cjs', outfile)
  } catch (error) {
    const text = (error?.errors ?? []).map((e) => e.text).join('\n')
    if (!/Top-level await/.test(text)) {
      fail += 1
      failed.push(name)
      console.log(`🔧 ${name} 打包失败`)
      console.log(text.split('\n').slice(0, 3).map((l) => '    ' + l).join('\n'))
      continue
    }
    outfile = path.join(ROOT, OUT, `${name}.mjs`)
    try {
      await bundle(entry, 'esm', outfile)
    } catch (error2) {
      fail += 1
      failed.push(name)
      console.log(`🔧 ${name} 打包失败`)
      console.log((error2?.errors ?? []).map((e) => e.text).slice(0, 3).map((l) => '    ' + l).join('\n'))
      continue
    }
  }

  const run = spawnSync(process.execPath, [outfile], { encoding: 'utf8', timeout: 10 * 60 * 1000 })
  const result = `${run.stdout ?? ''}${run.stderr ?? ''}`
  // 外部夹具缺席的套件会在第一行打「跳过：…」并 exit 0；单独计入 skipped，不冒充通过。
  if (run.status === 0 && /^跳过：/m.test(result)) {
    skipped.push(name)
  } else if (run.status !== 0 || /✗|FAIL:/.test(result)) {
    fail += 1
    failed.push(name)
    console.log(`❌ ${name} (exit ${run.status ?? 'timeout'})`)
    console.log(result.split('\n').slice(-10).map((l) => '    ' + l).join('\n'))
  } else {
    pass += 1
  }
}

console.log('')
console.log(`======== 通过 ${pass}，失败 ${fail}，跳过 ${skipped.length} ========`)
if (failed.length) console.log(`失败：${failed.join(' ')}`)
if (skipped.length) console.log(`跳过（外部夹具不在交接包内）：${skipped.join(' ')}`)
fs.rmSync(OUT, { recursive: true, force: true })
process.exit(fail === 0 ? 0 : 1)
