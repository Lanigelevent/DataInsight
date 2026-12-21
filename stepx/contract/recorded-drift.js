/* =============================================================================
 * stepx/contract/recorded-drift.js —— 录制件对账（仓内两条腿，CI 常态执行）
 *
 * 为什么要有这一份：跨仓契约漂移检查（`test/contract-drift.js`）需要插件仓路径才能跑，
 * CI 里没有那个路径 ⇒ **整条腿跳过**，于是"宿主声明的插件能力面 ↔ 宿主实际见过的插件能力面"
 * 在 CI 里长期没人查（跳过的检查和没写的检查等价）。但这份对照其实**不需要插件仓**：
 * 仓里躺着一份插件能力面的录制快照（`test/fixtures/mcp-tools.str-agent.json`，
 * 来自 str-agent `bench/baseline/tools.snapshot.json` 的完整 tools/list），拿它当基准就能把仓内两份清单钉住：
 *
 *   腿 1 · 样例清单（`contract/sample-plugin-manifest.str-agent-mcp.json`）—— CI 里被
 *          validate/schema 验形状的那份"我要接入哪些插件能力"；
 *   腿 2 · 出厂真身清单（`host/manifests/str-agent.mcp.json`）—— 设备上实际注册的那份。
 *
 * 明说的限制（不许当成"跨仓已验"）：对照对象是**录制快照**，不是插件仓的实况。插件改了
 * 声明而快照没刷新时，这里看不出来——那一条仍归 `contract-drift.js` 的插件金标腿（需要
 * --plugin 路径，CI 打印跳过）。本模块把"仓内两份清单彼此自洽"这件事从没人查变成有人查。
 *
 * 用法：作为模块被 `contract/validate.js` 调用（闸门 [4] 节），也可单独跑：
 *   node stepx/contract/recorded-drift.js
 * 退出码：0 = 无漂移；1 = 有漂移。
 * ========================================================================== */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const RECORDED_PATH = path.join(__dirname, '..', 'test', 'fixtures', 'mcp-tools.str-agent.json')
const SAMPLE_PATH = path.join(__dirname, 'sample-plugin-manifest.str-agent-mcp.json')
const SHIPPED_PATH = path.join(__dirname, '..', 'host', 'manifests', 'str-agent.mcp.json')

/* 出厂清单相对录制快照“多出”的能力——登记制。
 * 当前录制件已升级为 str-agent 完整 52 条工具面，因此默认无豁免；新增未登记仍会红。 */
const EXTRA_IN_SHIPPED = []

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

/** 录制快照 → [{method, timeout}]；缺 timeout 就交 null（比的时候按"未声明"处理）。 */
function recordedFace(recorded) {
  return (recorded.tools || []).map((t) => ({ method: t.name, timeout: t.timeout === undefined ? null : t.timeout }))
}
/** 清单 abilities → [{method, timeout}]（清单里的 timeout 是宿主对接入超时的声明）。 */
const manifestFace = (manifest) =>
  (manifest.abilities || []).map((a) => ({ method: a.method, timeout: a.timeout === undefined ? null : a.timeout }))

/**
 * 纯对账：三条腿 + 登记闭合 + 防空转。入参是"面"（数组），不是文件，
 * 所以调用方既能拿真实文件跑，也能拿变异过的合成形状跑（判据自证，M3-C-023）。
 */
function compareFaces({ recorded, sample, shipped, extraRegistry = EXTRA_IN_SHIPPED }) {
  const drifts = []
  const notes = []
  const methods = (face) => face.map((x) => x.method)
  const byMethod = (face) => new Map(face.map((x) => [x.method, x]))
  const rec = byMethod(recorded)
  const sam = byMethod(sample)
  const ship = byMethod(shipped)

  /* 腿 1 · 样例清单 ↔ 录制快照：method 集合必须**双向**一致。
   * 样例多出 = 宿主声明要接一个插件不再暴露的能力（真身可达时 tools/call 报未知工具）；
   * 样例缺 = 插件的新能力没人接入（宿主看不见它，界面也不会出现）。 */
  for (const m of methods(sample)) if (!rec.has(m)) drifts.push(`样例清单声明 ${m}，但录制快照里没有（插件不再暴露 / 快照待刷新 ⇒ 真身可达时这条调不通）`)
  for (const m of methods(recorded)) if (!sam.has(m)) drifts.push(`录制快照有 ${m}，样例清单未声明（宿主不会接入它 ⇒ 插件那条能力对本仓等于不存在）`)

  /* 腿 2 · 出厂真身清单 ↔ 录制快照：快照每条都必须被出厂清单接入，且超时口径一致。 */
  for (const m of methods(recorded)) {
    if (!ship.has(m)) drifts.push(`录制快照有 ${m}，出厂清单 host/manifests/str-agent.mcp.json 未接入（设备上不会出现在能力面里）`)
  }
  /* 出厂清单多出的部分必须逐条有登记：那是"录制范围"的边界，不是漂移；不登记就是没人认领的差额。 */
  const booked = extraRegistry.map((e) => e.method)
  for (const m of methods(shipped)) {
    if (rec.has(m)) continue
    if (!booked.includes(m))
      drifts.push(`出厂清单多出 ${m} 且未登记：录制快照里没有这条，得说明它为什么不在对照范围内（写进 EXTRA_IN_SHIPPED）`)
  }
  for (const m of booked) {
    if (!ship.has(m)) drifts.push(`登记已过时：EXTRA_IN_SHIPPED 还挂着 ${m}，但出厂清单里已经没有它了（要么接入、要么把登记一并抹掉）`)
  }

  /* 超时口径：三处同一个 method 只有一份该说的数。漂移的后果不是报错，而是宿主按清单
   * 的 timeout 判超时、插件按自己的跑——慢的那条永远在"超时"边缘（M3-C-025 那一族）。 */
  for (const [m, r] of rec) {
    for (const [name, face] of [['样例清单', sam], ['出厂清单', ship]]) {
      const x = face.get(m)
      if (!x || x.timeout === null || r.timeout === null) continue
      if (x.timeout !== r.timeout) drifts.push(`${m}：timeout 漂移（录制快照 ${r.timeout} vs ${name} ${x.timeout}）`)
    }
  }

  /* 样例 ⊆ 出厂：CI 里验的那份形状必须是真会出厂的形状的子集，否则绿的是个不上机的东西。 */
  for (const m of methods(sample)) if (!ship.has(m)) drifts.push(`样例清单声明 ${m}，出厂清单却没接入（CI 验的形状不会出现在设备上）`)

  /* 防空转：任何一面空了，上面的循环就都是"没有不对"，等于交出恒绿证书。 */
  if (methods(recorded).length === 0 || methods(sample).length === 0 || methods(shipped).length === 0) {
    drifts.push('录制件对账空转：录制快照 / 样例清单 / 出厂清单任一面为空（判据没牙，见 M3-C-023）')
  }
  const compared = methods(recorded).filter((m) => ship.has(m)).length
  notes.push(`对照口径=录制快照（test/fixtures/mcp-tools.str-agent.json），非插件仓实况；快照 ${methods(recorded).length} 条 × 样例 ${methods(sample).length} 条 × 出厂 ${methods(shipped).length} 条（登记豁免 ${booked.length} 条），逐条对上 ${compared} 条`)
  return { drifts, notes, compared }
}

/** 录制快照在不在场：设备上的 payload 不含 `test/`（`make-payload.mjs` 的 EXCLUDE），
 * 所以这条腿在设备上跑不了。跑不了就**明说跳过**——既不 ENOENT 炸掉整份 validate.js
 * （它是随包出厂的文件，运行时崩一次就多一条无人解释的栈），也不许把"没跑"算成通过
 * （跳过的检查和没写的检查等价，但**谎报成跑过**比两者都坏）。 */
const recordedAvailable = () => fs.existsSync(RECORDED_PATH)

/** 真实文件跑一遍（闸门 [4] 与单独 CLI 用）。快照不在场时交 skipped，调用方必须如实打印。 */
function runRecordedDrift() {
  if (!recordedAvailable()) {
    return {
      drifts: [],
      notes: [`录制快照不在场（${RECORDED_PATH}）——本环境没有 test/ 目录 ⇒ 这条腿**跳过，不算通过**（设备 payload 不含 test/；本机与 CI 会真的跑）`],
      skipped: true,
      compared: 0,
    }
  }
  return compareFaces({
    recorded: recordedFace(readJson(RECORDED_PATH)),
    sample: manifestFace(readJson(SAMPLE_PATH)),
    shipped: manifestFace(readJson(SHIPPED_PATH)),
  })
}

/**
 * 判据自证：同一份对账逻辑喂变异形状，每条腿都必须真的变红，
 * 并且一致的形状必须真的不红（否则这几条腿可以是恒红或恒绿的证书）。
 * `baseFace` 可注入（快照不在场的环境不必读盘）。
 */
function selfProof(baseFace) {
  const base = (baseFace || (recordedAvailable()
    ? recordedFace(readJson(RECORDED_PATH))
    : ['a', 'b', 'c', 'd'].map((m) => ({ method: `m_${m}`, timeout: 15 }))))
    .map((x) => ({ method: x.method, timeout: x.timeout ?? 15 }))
  const face = (list) => list.map((x) => ({ method: x.method, timeout: x.timeout }))
  const clean = face(base)
  const cleanShipped = [...clean, { method: 'agent_tool_a', timeout: 150 }, { method: 'agent_tool_b', timeout: 150 }]
  const extra = [{ method: 'agent_tool_a' }, { method: 'agent_tool_b' }]
  const cases = []
  const push = (name, cond, detail) => cases.push({ name, pass: cond, detail })

  const green = compareFaces({ recorded: clean, sample: clean, shipped: cleanShipped, extraRegistry: extra })
  push('一致形状必须不报（否则这几条腿恒红）', green.drifts.length === 0, JSON.stringify(green.drifts))

  const added = compareFaces({ recorded: clean, sample: [...clean, { method: 'ghost_tool', timeout: 5 }], shipped: cleanShipped, extraRegistry: extra })
  push('样例声明一条快照里没有的能力 ⇒ 必须红', added.drifts.some((d) => d.includes('ghost_tool')), JSON.stringify(added.drifts))

  const missing = compareFaces({ recorded: clean, sample: clean.slice(1), shipped: cleanShipped, extraRegistry: extra })
  push('样例漏接一条快照里的能力 ⇒ 必须红', missing.drifts.some((d) => d.includes('未声明') || d.includes('未接入')), JSON.stringify(missing.drifts))

  const shippedGap = compareFaces({ recorded: clean, sample: clean, shipped: clean.slice(0, -1), extraRegistry: [] })
  push('出厂清单漏接一条快照里的能力 ⇒ 必须红', shippedGap.drifts.some((d) => d.includes('出厂清单')), JSON.stringify(shippedGap.drifts))

  const timeoutDrift = compareFaces({
    recorded: clean,
    sample: clean.map((x, i) => (i === 0 ? { ...x, timeout: x.timeout + 1 } : x)),
    shipped: cleanShipped,
    extraRegistry: extra,
  })
  push('样例的 timeout 与快照差 1 秒 ⇒ 必须红', timeoutDrift.drifts.some((d) => d.includes('timeout 漂移')), JSON.stringify(timeoutDrift.drifts))

  const unbooked = compareFaces({ recorded: clean, sample: clean, shipped: [...cleanShipped, { method: 'sneaky', timeout: 9 }], extraRegistry: extra })
  push('出厂清单多出一条未登记的能力 ⇒ 必须红', unbooked.drifts.some((d) => d.includes('未登记') && d.includes('sneaky')), JSON.stringify(unbooked.drifts))

  const stale = compareFaces({ recorded: clean, sample: clean, shipped: cleanShipped, extraRegistry: [...extra, { method: 'gone' }] })
  push('登记挂着一条出厂清单里已不存在的能力 ⇒ 必须红', stale.drifts.some((d) => d.includes('登记已过时') && d.includes('gone')), JSON.stringify(stale.drifts))

  const empty = compareFaces({ recorded: [], sample: [], shipped: [], extraRegistry: [] })
  push('三面皆空 ⇒ 必须红（判据不许空转）', empty.drifts.some((d) => d.includes('空转')), JSON.stringify(empty.drifts))

  return cases
}

if (require.main === module) {
  const { drifts, notes, skipped } = runRecordedDrift()
  const proof = selfProof()
  const failed = proof.filter((c) => !c.pass)
  console.log('== 录制件对账（仓内两条腿）==')
  for (const n of notes) console.log(`· ${n}`)
  console.log(`· 判据自证：${proof.length} 种变异形状，${failed.length === 0 ? '全部命中 ✓' : '有失效 ✗'}`)
  for (const f of failed) console.log(`  ✗ 自证失效：${f.name}（实际 ${f.detail}）`)
  if (skipped) {
    console.log('\n== 结果：本环境跳过对账（快照不在场，不计通过）✗ ==')
    process.exit(1)
  }
  if (drifts.length === 0 && failed.length === 0) {
    console.log('\n== 结果：仓内三份声明面自洽，无漂移 ✓ ==')
    process.exit(0)
  }
  console.log(`\n== 结果：${drifts.length} 处漂移 / ${failed.length} 处自证失效 ✗ ==`)
  for (const d of drifts) console.log(`  ✗ ${d}`)
  process.exit(1)
}

module.exports = { RECORDED_PATH, SAMPLE_PATH, SHIPPED_PATH, EXTRA_IN_SHIPPED, recordedAvailable, recordedFace, manifestFace, compareFaces, runRecordedDrift, selfProof }
