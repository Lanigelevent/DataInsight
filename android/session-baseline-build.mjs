/* 会话金标生成器（批 CT-1-c）：把引擎 session-store 的行为读数冻成入库金标。
 *
 * 期望值一律是**跑出来的**（D5-T-369）。产物：
 *   android/app/src/test/resources/session-baseline/baseline.json（-text 规则同批进 .gitattributes）
 * 消费者：JVM 的 SessionParityTest（Kotlin 实现逐条对账）与 ci-probe 的 session-store-parity（引擎漂移）。
 *
 * 用法：node android/session-baseline-build.mjs           （dry：打印读数概要）
 *       DI_APPLY=1 node android/session-baseline-build.mjs （落盘冻结）
 *       node android/session-baseline-build.mjs --check    （重跑对账，退出码 0=一致）
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHarness } from './session-probe-harness.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const BASELINE = join(ROOT, 'android', 'app', 'src', 'test', 'resources', 'session-baseline', 'baseline.json')
const INPUTS = [
  join(ROOT, 'stepx', 'lib', 'session-store.js'),
  join(ROOT, 'android', 'session-probe-harness.mjs'),
  BASELINE,
]

/** 深比（键序无关）：返回第一处差的路径与两侧值；全同返回 null。 */
export function firstDiff(want, got, path = '$') {
  if (want === got) return null
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
  if (Array.isArray(want) && Array.isArray(got)) {
    if (want.length !== got.length) return { path, want: `array[${want.length}]`, got: `array[${got.length}]` }
    for (let i = 0; i < want.length; i += 1) {
      const d = firstDiff(want[i], got[i], `${path}[${i}]`)
      if (d) return d
    }
    return null
  }
  if (isObj(want) && isObj(got)) {
    const keys = new Set([...Object.keys(want), ...Object.keys(got)])
    for (const k of [...keys].sort()) {
      if (!(k in want)) return { path: `${path}.${k}`, want: '（缺键）', got: got[k] }
      if (!(k in got)) return { path: `${path}.${k}`, want: want[k], got: '（缺键）' }
      const d = firstDiff(want[k], got[k], `${path}.${k}`)
      if (d) return d
    }
    return null
  }
  return { path, want, got }
}

export async function checkSessionBaseline(repo) {
  if (!existsSync(BASELINE)) return { ok: false, detail: [`金标不在场：${BASELINE}（先跑 DI_APPLY=1 node android/session-baseline-build.mjs）`], caseCount: 0 }
  let frozen
  try { frozen = JSON.parse(readFileSync(BASELINE, 'utf8')) } catch (err) {
    return { ok: false, detail: [`金标解析不了：${err.message}`], caseCount: 0 }
  }
  const cases = Array.isArray(frozen.cases) ? frozen.cases : []
  const fresh = await createHarness(repo).runCases()
  const bad = []
  const frozenIds = cases.map((c) => c.id)
  const freshIds = fresh.map((c) => c.id)
  for (const id of frozenIds) if (!freshIds.includes(id)) bad.push(`金标里的用例「${id}」这次没跑出来：取数器与金标不是同一批`)
  for (const id of freshIds) if (!frozenIds.includes(id)) bad.push(`这次跑出了金标里没有的用例「${id}」：加了用例要重冻金标`)
  let compared = 0
  for (const c of cases) {
    const f = fresh.find((x) => x.id === c.id)
    if (!f) continue
    compared += 1
    const d = firstDiff(c.reading, f.reading)
    if (d) bad.push(`用例「${c.id}」行为漂了 ${d.path}：金标=${JSON.stringify(d.want)} 现跑=${JSON.stringify(d.got)}`)
  }
  return {
    ok: bad.length === 0,
    detail: bad.length ? bad : [`引擎重跑与金标逐条一致：${compared} 条用例，ID 两侧各数一遍无差集`],
    caseCount: compared,
  }
}

async function main() {
  if (process.argv.includes('--check')) {
    const r = await checkSessionBaseline(ROOT)
    for (const d of r.detail) console.log(d)
    console.log(r.ok ? '== SESSION BASELINE CHECK PASSED ==' : '== SESSION BASELINE CHECK FAILED ==')
    process.exit(r.ok ? 0 : 1)
  }
  const cases = await createHarness(ROOT).runCases()
  const meta = {
    generator: 'android/session-baseline-build.mjs + stepx/lib/session-store.js（期望值是跑出来的，不是手写的）',
    takenAt: new Date().toISOString(),
    engineSha256: createHash('sha256').update(readFileSync(INPUTS[0])).digest('hex'),
    caseCount: cases.length,
    canonRules: [
      'id → sess_<id>', 'createdAt/updatedAt/timestamp → <ts>', 'freedBytes → <bytes>',
      'status.dir 与字符串里的临时目录 → <dir>', '默认标题里的时刻 → <time>',
      '损坏原因前缀（JS 的 JSON 错误措辞不可移植）→ <reason>',
    ],
  }
  console.log(`== dry：${cases.length} 条用例 ==`)
  for (const c of cases) {
    const r = c.reading || {}
    const tag = r.threw ? `threw:${r.threw.slice(0, 40)}` : (r.ok === false ? `fail:${String(r.error).slice(0, 30)}` : 'ok')
    console.log(`  ${c.id} ${tag}`)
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()