/* audio-guard.mjs —— 测试期间**不许设备出声**的守卫（2026-11-01 用户硬约束）。
 *
 * 为什么要有这个文件：静音如果只写在注释里、只靠"我记得先调音量"，那它就是一句承诺。
 * 承诺在日志里看不见——判据全绿、退出码 0，用户那边却被打扰了。所以这里把它做成
 * **会被检查的东西**：跑前取备份并置静、跑后还原并逐值核对，两件事各领一条设备判据。
 *
 * 本文件零副作用、零 adb：只做"读数 → 计划 → 核对"三段纯计算，所以能在离线闸门里
 * 拿固定输入正反两试（与 device-guard.mjs 同一族）。真正下 `settings put` 的落在
 * device-check.mjs 里，它只按这里给的计划动手。
 *
 * 一条刻意的保守：**读不到的那一格不去动它**。Android 的 `volume_*` 在用户从没改过音量时
 * 返回 `null`（不是 0）——那是"这台机器还没写过这个键"，不是"音量为 0"。为了静音去
 * `put` 一个 0，等于把"没写过"变成"写过 0"，还原时无从恢复原状。宁可少压一格音量，
 * 也不给用户留下一个恢复不了的改动。
 */

/** 我们关心、且真会去读/去写的键。`ringer` 是唯一可靠的总闸（1 = 静音）。 */
export const AUDIO_KEYS = [
  { key: 'mode_ringer', table: 'global', label: '铃声模式' },
  { key: 'volume_music', table: 'system', label: '媒体音量' },
  { key: 'volume_notification', table: 'system', label: '通知音量' },
  { key: 'volume_ring', table: 'system', label: '铃声音量' },
  { key: 'volume_alarm', table: 'system', label: '闹钟音量' },
  { key: 'volume_system', table: 'system', label: '系统音效音量' },
]

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * `settings get` 的原始输出 → 读数。
 *
 * 三种形状分开，不合并：数字（真实的当前值）、`null`（这台机器没写过这个键）、
 * 读失败（`adb` 挂了 / 权限不够 / 输出被截）。第三种最危险——把它当"没有这个键"
 * 就会漏掉一整格音量，而界面上一切正常。
 */
export function parseReadings(raw = {}) {
  const readings = {}
  const unreadable = []
  for (const { key } of AUDIO_KEYS) {
    const text = raw[key]
    if (text === undefined || text === null) {
      unreadable.push(key)
      continue
    }
    const t = String(text).trim()
    if (t === 'null' || t === '') {
      readings[key] = null
      continue
    }
    const n = Number(t)
    if (Number.isFinite(n)) readings[key] = n
    else unreadable.push(key)
  }
  return { readings, unreadable }
}

/**
 * 置静计划。
 *
 * - `mode_ringer` 一定写 1（静音）——它是唯一能盖住铃声/通知音的那一格；
 * - 音量键**只写当前读得到数字的那些**（见文件头那条保守）；
 * - 计划里每一项都带上它的原值，还原时逐格写回。
 */
export function planSilence({ readings = {}, unreadable = [] } = {}) {
  const writes = []
  const restored = []
  for (const { key, table, label } of AUDIO_KEYS) {
    if (key === 'mode_ringer') {
      const current = readings[key]
      if (current === 1) {
        restored.push({ key, table, value: current, already: true })
      } else {
        writes.push({ key, table, value: 1, label, before: isNum(current) ? current : null })
      }
      continue
    }
    const current = readings[key]
    if (!isNum(current)) continue
    if (current === 0) restored.push({ key, table, value: current, already: true })
    else writes.push({ key, table, value: 0, label, before: current })
  }
  const skipped = AUDIO_KEYS
    .filter(({ key }) => key !== 'mode_ringer' && !isNum(readings[key]))
    .map(({ key, label }) => ({ key, label, reason: unreadable.includes(key) ? '读不到' : '这台机器没写过这个键（null）' }))
  return { writes, skipped, restored }
}

/**
 * 还原核对：把"跑前备份"与"跑后读数"逐格比。
 *
 * 三态而不是两态：`ok` / `mismatch`（没还原成原样，必须点名）/ `unknown`
 * （跑前就读不到，谈不还原——它按未覆盖进汇总，不算绿也不算红）。
 */
export function verifyRestore({ before = {}, after = {} } = {}) {
  const items = []
  for (const { key, label } of AUDIO_KEYS) {
    const b = before[key]
    const a = after[key]
    if (b === undefined) {
      items.push({ key, label, state: 'unknown', note: `${label}：跑前就读不到，谈不上还原` })
      continue
    }
    if (b === null) {
      items.push({ key, label, state: 'unknown', note: `${label}：跑前这台机器没写过它（null）` })
      continue
    }
    if (a === undefined) {
      items.push({ key, label, state: 'invalid', note: `${label}：跑后读不回来了` })
      continue
    }
    if (a === null) {
      items.push({ key, label, state: 'invalid', note: `${label}：跑后变成"没写过"，原值 ${b} 已经找不回来` })
      continue
    }
    items.push(a === b
      ? { key, label, state: 'ok', note: `${label} 回到 ${b}` }
      : { key, label, state: 'mismatch', note: `${label} 备份是 ${b}、现在是 ${a}` })
  }
  const bad = items.filter((i) => i.state === 'mismatch' || i.state === 'invalid')
  const unknown = items.filter((i) => i.state === 'unknown')
  return {
    ok: bad.length === 0,
    items,
    bad,
    unknown,
    note: bad.length
      ? `${bad.length} 格没还原成原样：${bad.map((i) => i.note).join('；')}`
      : `逐格核对过 ${items.length - unknown.length} 格${unknown.length ? `（另有 ${unknown.length} 格跑前就读不到，按未覆盖记）` : ''}`,
  }
}
