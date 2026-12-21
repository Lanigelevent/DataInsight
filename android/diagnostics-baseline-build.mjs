/* 诊断包金标生成器（批 CT-1-e）：把引擎 `stepx/lib/diagnostics.js` 里可移植的那几件纯件
 * 在注入现场上的行为读数冻成入库金标。
 *
 * 期望值一律是**跑出来的**（D5-T-369）：本脚本调 `diagnostics-probe-harness.mjs` 现跑引擎取数，
 * 手写的期望在这份金标里一条都不许出现。
 *
 * 产物：android/app/src/test/resources/diagnostics-baseline/baseline.json
 *   · 该目录同批进 .gitattributes 的 -text 规则（逐字节对账件不许被行尾过滤器改写，D5-T-371）；
 *   · JVM 侧 DiagnosticsParityTest 拿同一份 input 喂本机件，与 reading 逐字比；
 *   · ci-probe 的 diagnostics-parity 用 checkDiagnosticsBaseline() 重跑引擎与金标比（引擎漂移当场红）。
 *
 * 深比那件不抄第四份：从 studio 那支 import（多处各写一遍就是多一个漂移源，C-001）。
 *
 * 用法：node android/diagnostics-baseline-build.mjs           （dry：只打印读数概要）
 *       DI_APPLY=1 node android/diagnostics-baseline-build.mjs（落盘冻结）
 *       node android/diagnostics-baseline-build.mjs --check   （重跑对账，退出码 0=一致）
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runDiagnosticsCases, DIAG_CASE_GROUPS } from './diagnostics-probe-harness.mjs'
import { firstDiff } from './studio-baseline-build.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const BASELINE = join(ROOT, 'android', 'app', 'src', 'test', 'resources', 'diagnostics-baseline', 'baseline.json')
const ENGINE_FILES = [join(ROOT, 'stepx', 'lib', 'diagnostics.js')]

/** 重跑引擎并与冻结金标对账（ci-probe 的 diagnostics-parity 消费这一支）。 */
export async function checkDiagnosticsBaseline(repo) {
  if (!existsSync(BASELINE)) {
    return { ok: false, caseCount: 0, detail: [`金标不在场：${BASELINE}（先跑 DI_APPLY=1 node android/diagnostics-baseline-build.mjs）`] }
  }
  let frozen
  try {
    frozen = JSON.parse(readFileSync(BASELINE, 'utf8'))
  } catch (err) {
    return { ok: false, caseCount: 0, detail: [`金标解析不了：${err.message}`] }
  }
  const cases = Array.isArray(frozen.cases) ? frozen.cases : []
  const fresh = await runDiagnosticsCases({ repo })
  const bad = []
  const frozenIds = cases.map((c) => c.id)
  const freshIds = fresh.map((c) => c.id)
  for (const id of frozenIds) if (!freshIds.includes(id)) bad.push(`金标里的用例「${id}」这次没跑出来：取数器与金标不是同一批`)
  for (const id of freshIds) if (!frozenIds.includes(id)) bad.push(`这次跑出了金标里没有的用例「${id}」：加了用例要重冻金标，不许只跑不记`)
  let compared = 0
  for (const c of cases) {
    const f = fresh.find((x) => x.id === c.id)
    if (!f) continue
    compared += 1
    const d = firstDiff(c.reading, f.reading)
    if (d) bad.push(`用例「${c.id}」行为漂了 ${d.path}：金标=${JSON.stringify(d.want)} 现跑=${JSON.stringify(d.got)}`)
    const di = firstDiff(c.input, f.input)
    if (di) bad.push(`用例「${c.id}」的输入现场漂了 ${di.path}（输入都变了，读数一致也没意义）`)
  }
  return {
    ok: bad.length === 0,
    detail: bad.length ? bad : [`引擎重跑与金标逐条一致：${compared} 条用例（输入现场与读数两侧都比），ID 两侧各数一遍无差集`],
    caseCount: compared,
  }
}

async function main() {
  const check = process.argv.includes('--check')
  if (check) {
    const r = await checkDiagnosticsBaseline(ROOT)
    for (const d of r.detail) console.log(d)
    console.log(r.ok ? '== DIAGNOSTICS BASELINE CHECK PASSED ==' : '== DIAGNOSTICS BASELINE CHECK FAILED ==')
    process.exit(r.ok ? 0 : 1)
  }
  const cases = await runDiagnosticsCases({ repo: ROOT })
  const meta = {
    generator: 'android/diagnostics-baseline-build.mjs 跑 stepx/lib/diagnostics.js（期望值是跑出来的，不是手写的）',
    takenAt: new Date().toISOString(),
    engineSha256: Object.fromEntries(ENGINE_FILES.map((f) => [f.split(/[\\/]/).pop(), createHash('sha256').update(readFileSync(f)).digest('hex')])),
    caseCount: cases.length,
    groups: DIAG_CASE_GROUPS,
    coverageLimits: [
      '只取纯件：redactText / collectSecrets（只比 secrets 列表）/ capText / makeZip',
      'buildBundle 与 exportDiagnostics 读盘读 process 读 logcat，manifest 含 pid/cwd/uptime ⇒ 不进金标；组装算法由 JVM DiagnosticsBundleTest 问，引擎侧由 stepx/test/diag-check.js 管',
      'fileStamp 与 pruneOld 不是引擎导出成员 ⇒ 不在金标里；由 JVM 单测 + 漂移尺钉常量与格式串',
      '截断按字节：用例含多字节字符，字符数相同而字节数不同不许被读成等价',
    ],
  }
  const groups = [...new Set(cases.map((c) => c.group))]
  console.log(`== dry：${cases.length} 条用例，组=${groups.join('/')} ==`)
  for (const c of cases) {
    const r = c.reading
    const brief = typeof r === 'string' ? r : (r?.hex ? `zip ${r.hex.length / 2} 字节` : (r?.threw ? `抛：${r.threw}` : JSON.stringify(r)))
    console.log(`  ${c.id} [${c.group}/${c.kind}] ${String(brief).slice(0, 84)}`)
  }
  if (process.env.DI_APPLY !== '1') {
    console.log('== 未落盘（DI_APPLY=1 才冻结） ==')
    return
  }
  mkdirSync(dirname(BASELINE), { recursive: true })
  writeFileSync(BASELINE, JSON.stringify({ meta, cases }, null, 2) + '\n', 'utf8')
  const back = JSON.parse(readFileSync(BASELINE, 'utf8'))
  if (back.cases.length !== cases.length) throw new Error('写后读回条数不符')
  console.log(`== 已冻结 ${BASELINE}（${back.cases.length} 条） ==`)
}

/* 被 ci-probe 动态 import 时不跑 main（它只要 checkDiagnosticsBaseline）。 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
