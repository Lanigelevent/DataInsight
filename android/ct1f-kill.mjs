/* CT-1-f 删除刀：第 5 步的"落件"半边——删件 + 生成器申报 retired，再重生成账。
 * 断言先行：件必须在盘上、名字必须在生成器里出现一次；任何一条不对就整批不动。 */
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const AND = 'android/'
const MAIN = AND + 'app/src/main/java/zcx/datainsight/'
const TEST = AND + 'app/src/test/java/zcx/datainsight/'
const bad = []

/* 名单缺项的孤儿件（设计件 §2.1 逐符号现读补正）：
 * EngineCycleObserver / EngineCycleState 只被退役件消费；ProbePolicy 只被 EngineCyclePorts 与它自己那支测试消费；
 * engine/EngineState 只被 EngineSupervisor 与界面那三格消费（界面已同批摘）⇒ 留下就是引用已删符号的孤儿件。 */
const EXTRA = ['platform/EngineCycleObserver.kt', 'platform/EngineCycleState.kt', 'platform/ProbePolicy.kt', 'engine/EngineState.kt']
const TESTS = [
  'platform/EngineClientTest.kt', 'platform/EngineCycleTest.kt', 'platform/EngineLauncherTest.kt',
  'platform/EngineSecretMaskTest.kt', 'platform/HostSigningTest.kt', 'platform/ProbePolicyTest.kt',
  'platform/LivenessRulesTest.kt',
]

const genPath = AND + 'engine-retirement-build.mjs'
let gen = readFileSync(genPath, 'utf8')

/* ① 名单在生成器里逐条命中一次 */
const ledger = JSON.parse(readFileSync(AND + 'engine-retirement.json', 'utf8'))
const ids = ledger.surfaces.map((s) => s.id)
if (ledger.surfaces.length !== 13) bad.push(`账上退役面是 ${ledger.surfaces.length} 件（要求 13）`)
const files = ledger.surfaces.map((s) => s.file)
for (const f of files.concat(EXTRA)) {
  if (!existsSync(MAIN + f.replace('app/src/main/java/zcx/datainsight/', ''))) {
    const abs = f.startsWith('../') ? '' + f.slice(3) : MAIN + f.replace('app/src/main/java/zcx/datainsight/', '')
    if (!existsSync(abs)) bad.push(`名单里的件不在盘上：${f}`)
  }
}
for (const t of TESTS) if (!existsSync(TEST + t)) bad.push(`测试件不在盘上：${t}`)
for (const id of ids) {
  const re = new RegExp(`    id: '${id}', file: `, 'g')
  if ((gen.match(re) || []).length !== 1) bad.push(`生成器里「${id}」的 SURFACES 条目命中不是 1 次`)
}

if (bad.length) {
  console.log('== 未执行删除（先修断言）==')
  for (const m of bad) console.log('  [FAIL] ' + m)
  process.exit(1)
}

/* ② 生成器：13 件全申报 retired（会话五件已在第 3 步拆到 SessionApi.kt、本机供给已在第一刀搬到
 *    LocalServices.kt ⇒ 这两个文件里只剩回环 HTTP 运输与流式/心跳，可以整件退）。 */
const flagged = []
for (const s of ids) {
  const anchor = new RegExp(`(\\n\\s*id: '${s}',[\\s\\S]*?)\\n  \\}`)
  const m = anchor.exec(gen)
  if (!m) { bad.push(`生成器里读不到 ${s} 那一格`); continue }
  const cell = m[1]
  if (/retired:\s*true/.test(cell)) { bad.push(`${s} 已申报过 retired（不该跑两遍）`); continue }
  gen = gen.replace(cell, `${cell}\n    retired: true,`)
  flagged.push(s)
}
if (bad.length) {
  console.log('== 未执行（生成器断言先修）==')
  for (const m of bad) console.log('  [FAIL] ' + m)
  process.exit(1)
}
if (flagged.length !== 13) { console.log(`[FAIL] 申报数 ${flagged.length}/13`); process.exit(1) }
writeFileSync(genPath, gen)

/* ③ 删件：13 面里除 host-application-entry 之外全删（§2 明写"只删一行"，Application 类整件留）
 *      + 名单缺项的孤儿件（EXTRA）+ 测试件（TESTS）。绝对路径按生成器同一规则推（../ 起头的走上层根）。 */
/* 整件留着的两格：host-application-entry（宿主类，退役的只是那一行 bootstrap）
 * 与 engine-host-security（PC 侧门禁夹具——2026-11-13 现读改判：真删它会让七道 stepx 闸门装配塌，
 * 设计件 §7.4 明写 stepx 作为门禁与金标源的那部分留着）。两格都走生成器的 keepFile 例外 + lock 锚。 */
const KEEP_WHOLE = new Set(['host-application-entry', 'engine-host-security'])
const absOf = (f) => (f.startsWith('../') ? '' + f.slice(3) : AND + f)
const removed = []
for (const s of ledger.surfaces) {
  if (KEEP_WHOLE.has(s.id)) continue
  const abs = absOf(s.file)
  if (!existsSync(abs)) { console.log(`[FAIL] 账上件不在盘上：${s.id} ${s.file}`); process.exit(1) }
  rmSync(abs); removed.push(s.id)
}
for (const f of EXTRA) { rmSync(MAIN + f.replace('app/src/main/java/zcx/datainsight/', '')); removed.push(f) }
for (const t of TESTS) { rmSync(TEST + t.replace('app/src/test/java/zcx/datainsight/', '')); removed.push(t) }
const keptWhole = ledger.surfaces.filter((s) => KEEP_WHOLE.has(s.id)).length
console.log(`  ✓ 落件：${removed.length} 件删除（${ledger.surfaces.length - keptWhole} 面 + ${EXTRA.length} 孤儿件 + ${TESTS.length} 测试件；整件留 ${keptWhole} 面）`)

/* ④ 重生成账（DI_APPLY=1）——A4 正反锁在此当场判"申报与盘一致" */
const r = spawnSync('node', [genPath], { cwd: AND, env: { ...process.env, DI_APPLY: '1' }, encoding: 'utf8' })
console.log(r.stdout.trim().split('\n').slice(-1)[0] || '(生成器无输出)')
if (r.status !== 0) {
  console.log('== 生成器失败：账没跟上盘（把上一步的删除与申报回读一遍）==')
  console.log(r.stderr.slice(0, 700))
  process.exit(1)
}
const after = JSON.parse(readFileSync(AND + 'engine-retirement.json', 'utf8'))
const st = after.surfaces.map((s) => s.status).sort().join(',')
console.log(`  ✓ 账上 status：${st}`)
