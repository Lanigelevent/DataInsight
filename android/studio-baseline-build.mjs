/* Studio 协议金标生成器（批 CT-1-b）：把引擎模块在本地 mock 上的行为读数冻成入库金标。
 *
 * 期望值一律是**跑出来的**（D5-T-369）：本脚本起 mock 登录宿主 + 受信第二宿主 + trap，
 * 调 `stepx/lib/studio-login.js` 的真实现取数，归一后落盘。手写的期望在这份金标里一个都没有。
 *
 * 产物：android/app/src/test/resources/studio-baseline/baseline.json
 *   · 该目录同批进 .gitattributes 的 -text 规则（逐字节对账件不许被行尾过滤器改写，D5-T-371）；
 *   · JVM 侧 StudioLoginParityTest 拿同一份金标逐条比 Kotlin 实现；
 *   · ci-probe 的 studio-protocol-parity 用 checkStudioBaseline() 重跑引擎与金标比（引擎漂移当场红）。
 *
 * 用法：node android/studio-baseline-build.mjs          （dry：只打印读数概要）
 *       DI_APPLY=1 node android/studio-baseline-build.mjs（落盘冻结）
 *       node android/studio-baseline-build.mjs --check  （重跑对账，退出码 0=一致）
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runStudioCases, STUDIO_CASE_GROUPS } from './studio-probe-harness.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const BASELINE = join(ROOT, 'android', 'app', 'src', 'test', 'resources', 'studio-baseline', 'baseline.json')

/** 深比（对象键序无关）：返回第一处差的路径与两侧值；全同返回 null。 */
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

/**
 * 重跑引擎并与冻结金标对账（ci-probe 的 studio-protocol-parity 消费这一支）。
 * 用例 ID 两侧各数一遍：金标里多一条 = 引擎侧没人对账了；重跑里多一条 = 忘了重冻。
 */
export async function checkStudioBaseline(repo) {
  if (!existsSync(BASELINE)) return { ok: false, detail: [`金标不在场：${BASELINE}（先跑 DI_APPLY=1 node android/studio-baseline-build.mjs）`], caseCount: 0 }
  let frozen
  try { frozen = JSON.parse(readFileSync(BASELINE, 'utf8')) } catch (err) {
    return { ok: false, detail: [`金标解析不了：${err.message}`], caseCount: 0 }
  }
  const cases = Array.isArray(frozen.cases) ? frozen.cases : []
  const fresh = await runStudioCases({ repo })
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
    const de = firstDiff(c.evidence ?? null, f.evidence ?? null)
    if (de) bad.push(`用例「${c.id}」边界证据漂了 ${de.path}：金标=${JSON.stringify(de.want)} 现跑=${JSON.stringify(de.got)}`)
  }
  return {
    ok: bad.length === 0,
    detail: bad.length ? bad : [`引擎重跑与金标逐条一致：${compared} 条用例（含边界证据），ID 两侧各数一遍无差集`],
    caseCount: compared,
  }
}

async function main() {
  const check = process.argv.includes('--check')
  if (check) {
    const r = await checkStudioBaseline(ROOT)
    for (const d of r.detail) console.log(d)
    console.log(r.ok ? '== STUDIO BASELINE CHECK PASSED ==' : '== STUDIO BASELINE CHECK FAILED ==')
    process.exit(r.ok ? 0 : 1)
  }
  const cases = await runStudioCases({ repo: ROOT })
  const engineFile = join(ROOT, 'stepx', 'lib', 'studio-login.js')
  const meta = {
    generator: 'android/studio-baseline-build.mjs + stepx/lib/studio-login.js（期望值是跑出来的，不是手写的）',
    takenAt: new Date().toISOString(),
    engineSha256: createHash('sha256').update(readFileSync(engineFile)).digest('hex'),
    caseCount: cases.length,
    groups: STUDIO_CASE_GROUPS,
    canonRules: [
      'savedAt（非空串）→ <ts>',
      'device_id（非空串）→ <device>',
      '请 \\d+ 秒后再试 → 请 <wait> 秒后再试',
      '127\\.0\\.0\\.1:\\d+ → 127.0.0.1:<port>',
      '原因码 [A-Z][A-Z0-9_-]* → 原因码 <code>',
    ],
  }
  const groups = [...new Set(cases.map((c) => c.group))]
  console.log(`== dry：${cases.length} 条用例，组=${groups.join('/')} ==`)
  for (const c of cases) {
    const r = c.reading || {}
    const tag = r.threw ? `threw:${r.threw}` : (r.ok === false ? `fail:${r.code}` : 'ok')
    console.log(`  ${c.id} [${c.group}] ${tag}${c.evidence ? ` evidence=${JSON.stringify(c.evidence)}` : ''}`)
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

/* 被 ci-probe 动态 import 时不跑 main（它只要 checkStudioBaseline）。 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()