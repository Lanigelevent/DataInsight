#!/usr/bin/env node
/*
 * parse-check.mjs —— 装载解析闸门（批 AU / D7 **T-PARSE-1 档甲**）
 *
 * 为什么要有这一道（立案现场 **D5-T-277**，2026-11-04）：批 AT 给面板加"软键盘状态"那一格时，
 * 在同一个 `.mjs` 里写了**第二份顶层 `function imeShown()`**。这一层的闸门当时**从不解析**驱动脚本
 * ——`ci-probe` 只按文本读（`ctx.read` + 正则），`node --check` 只出现在变异自证的护栏里、
 * 跑在**变异副本**上——而 ES module 里顶层重名是**装载那一刻的 `SyntaxError`**（当场用合成样本量过：
 * `Identifier 'imeShown' has already been declared`）。于是这种错第一次出声的地点是真机那一轮，
 * 而每一次真机窗口都要单独授权（`--allow-model` 一轮一授权、不继承）。
 * 这一道闸门的职责就一句话：**在花钱之前先证明这些文件装得起来**。
 *
 * 三条口径：
 *  ① **名单只有一份权威**：`device-guard.PARSE_TARGETS`。本脚本与 `ci-probe` 都从那张表取数，
 *     不各抄一份（**C-036**：一处定义，别处只读）。"看盘上有什么就查什么"不是名单——
 *     一枚文件被改名或漏提交时，那种写法恰好安静少一份，而那一枚才是最需要被解析的；
 *     所以判定拿 `expected` 对账，缺读数就点名（`judgeParseGate`）。
 *  ② **判定不住在这里**：`device-guard.judgeParseGate` 是纯函数，固定输入正反两试归 `ci-probe`；
 *     本脚本只做"取数 + 打印 + 落退出码"这一层薄壳（判定住纯层，工具只取数——
 *     与 `mutation-expect-audit.mjs` 那类盘点工具同一分工）。
 *  ③ **三态退出码**：0 全过 / 1 有解析不过或名单里某份没有读数 / 2 声明的缺口（部分检出、树里没有那份文件）。
 *     缺口**不拦**（`di-gate.cmd` 用 `if not errorlevel 2 if errorlevel 1` 只让红拦），但要说出来——
 *     与批 AE 那道的分档完全同形（**D5-T-236** 同族：缺口不是通过）。
 *
 * `--selftest`：不碰本仓，在临时目录里造一份**故意写坏**的脚本再解析一次，要求它**必须**被这份
 * 尺子判红。这一格是给"解析器根本没工作"准备的负向对照——`node --check` 换个参数拼错、
 * 或将来有人把 `spawnSync` 的返回值读错，都会表现成"永远全过"，而那种绿比没有这道闸门更糟。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PARSE_TARGETS, judgeParseGate } from './device-guard.mjs'

const ANDROID_DIR = path.dirname(fileURLToPath(import.meta.url))
const rootArgIdx = process.argv.indexOf('--root')
const ANDROID_ROOT = rootArgIdx >= 0 ? path.resolve(process.argv[rootArgIdx + 1]) : ANDROID_DIR

function checkOne(absPath) {
  const r = spawnSync(process.execPath, ['--check', absPath], { encoding: 'utf8' })
  return { exit: r.status ?? 1, stderr: String(r.stderr ?? '') + String(r.error?.message ?? '') }
}

/* 自证：临时目录里造"重名顶层函数"这一形（本批立案的那枚），要求尺子必须判红。 */
function selftest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-parse-selftest-'))
  const badPath = path.join(dir, 'dup-decl.mjs')
  const goodPath = path.join(dir, 'clean.mjs')
  try {
    fs.writeFileSync(badPath, 'export function f(a = 1) {\n}\nexport function f(a = 1) {\n}\n', 'utf8')
    fs.writeFileSync(goodPath, 'export function g(a = 1) {\n  return a;\n}\n', 'utf8')
    const bad = { file: 'dup-decl.mjs', present: true, ...checkOne(badPath) }
    const good = { file: 'clean.mjs', present: true, ...checkOne(goodPath) }
    const verdict = judgeParseGate({ checks: [bad, good], expected: ['dup-decl.mjs', 'clean.mjs'] })
    const caught = bad.exit !== 0 && verdict.ok === false && verdict.failed.some((x) => x.file === 'dup-decl.mjs')
    const spared = good.exit === 0
    console.log(`  [selftest] 造出来的重名那份：node --check 退 ${bad.exit}，判定=${verdict.ok ? '说它过（尺子在空转）' : '判红'}，点名=${verdict.failed.map((x) => x.file).join('、') || '（没人被点名）'}`)
    console.log(`  [selftest] 干净那份：node --check 退 ${good.exit}`)
    if (!caught) { console.log('== 自证未过：把重名声明写成这样，这道闸门仍然说"过"⇒ 它没在解析 ==' ); return 1 }
    if (!spared) { console.log('== 自证未过：干净的那份被解析器判红 ⇒ 命令行拼错了（读 stderr 首行）=='); return 1 }
    console.log('== 自证通过：一份判红、一份放过 ==' )
    return 0
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function main() {
  if (process.argv.includes('--selftest')) return selftest()
  const checks = []
  for (const rel of PARSE_TARGETS) {
    const abs = path.join(ANDROID_ROOT, rel)
    if (!fs.existsSync(abs)) {
      checks.push({ file: rel, present: false, exit: null, stderr: '' })
      continue
    }
    const r = checkOne(abs)
    checks.push({ file: rel, present: true, ...r })
  }
  const v = judgeParseGate({ checks, expected: PARSE_TARGETS })
  for (const c of checks) {
    if (c.present === false) console.log(`  [缺口] ${c.file}：名单里有这一份，而树里读不到它（部分检出？被改名？）`)
    else if (c.exit === 0) console.log(`  [ok] ${c.file}`)
    else console.log(`  [FAIL] ${c.file}：node --check 退 ${c.exit} — ${(v.failed.find((f) => f.file === c.file)?.reason ?? '').slice(0, 140)}`)
  }
  console.log(`== 解析检查：${v.green} / ${PARSE_TARGETS.length} 过（红 ${v.failed.length} · 缺口 ${v.gaps.length} · 没读数 ${v.missing.length}）==`)
  console.log(`  ${v.note}`)
  if (v.ok) return 0
  const onlyGaps = v.failed.length === 0 && v.missing.length === 0 && v.gaps.length > 0
  return onlyGaps ? 2 : 1
}

process.exit(main())
