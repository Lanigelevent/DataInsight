/* TalkBack 焦点序采集（4.5 · 机器可采的那一半）。
 *
 * 为什么要收窄：S2 §5.1.2 已把三条本地通道都试穿——logcat / TTS / TalkBack 私有目录都拿不到
 * 播报文本。所以机器侧只交**能观察到的**：语义线索（可点/可聚焦节点的标签，按文档序）、
 * 未标注可点节点计数、以及 TalkBack 真绑定证据；逐字播报由人工走查对着清单核对。
 *
 * 纪律：
 * - 只写三个无障碍安全设置，动笔前逐格读原值、收尾逐格还原并再读回；不碰数据/prefs。
 * - uiautomator 偶发空树 ⇒ 重试；短帧不折成"界面没有"。
 * - 不是 TalkBack 的真实焦点轨迹：`uiautomator` 交不出 accessibility focus，
 *   本脚本把"文档序里的可聚焦标签"当**候选**，并在产物里明写这个边界。
 *
 * 用法：node android/a11y-order.mjs [--serial emulator-5554] [--out <log>]
 * 产物：android/build/a45-a11y-1/（每页一帧 xml + a11y-order.json）+ 指定日志。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ADB = process.env.ADB || 'adb'
const argv = process.argv.slice(2)
const argOf = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d)
const SERIAL = argOf('--serial', 'emulator-5554')
const OUT_LOG = argOf('--out', 'android/build/a45-a11y-1.log')
const OUT_DIR = argOf('--dir', 'android/build/a45-a11y-1')
fs.mkdirSync(OUT_DIR, { recursive: true })

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const lines = []
function say(s) { lines.push(s); console.log(s) }
function adb(args, ms) {
  try {
    return { ok: true, out: execFileSync(ADB, ['-s', SERIAL].concat(args), { encoding: 'utf8', timeout: ms || 30000, maxBuffer: 64 * 1024 * 1024 }) }
  } catch (e) {
    return { ok: false, out: String((e && e.stdout) || ''), error: String((e && e.message) || e).slice(0, 160) }
  }
}
const sh = (cmd, ms) => adb(['shell', cmd], ms)

function dump() {
  for (let i = 0; i < 3; i++) {
    const r = adb(['exec-out', 'uiautomator', 'dump', '/dev/tty'], 60000)
    const a = r.out.indexOf('<?xml'); const b = r.out.lastIndexOf('</hierarchy>')
    if (a >= 0 && b > a) return r.out.slice(a, b + '</hierarchy>'.length)
    sleep(700)
  }
  return ''
}

const QUOTES = ['"', "'"]
function attr(t, n) {
  for (const q of QUOTES) {
    const m = t.match(new RegExp('\\b' + n + '=' + q + '(.*?)' + q + '(?=\\s|>|/$)', 's'))
    if (m) return m[1]
  }
  return ''
}
const nodes = (xml) => Array.from(xml.matchAll(/<node\b[^>]*\/?>/g), (m) => m[0])
const label = (t) => (attr(t, 'text') || '').trim() || (attr(t, 'content-desc') || '').trim()
const boundsOf = (t) => {
  const m = (attr(t, 'bounds') || '').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/)
  return m ? { l: +m[1], t: +m[2], r: +m[3], b: +m[4] } : null
}
const isInteractive = (t) => ['clickable', 'selected', 'checkable', 'focusable'].some((k) => attr(t, k) === 'true')

/* 可聚焦/可点的标签序：文档序 + 有标签 + （自身可交互，或它是个带标签的文本行）。
 * 屏幕阅读器的真实轨迹拿不到（accessibility focus 不进 uiautomator），这里只交候选序。
 * 合并规则：可点行自身没有标签、而它的标签在子孙 Text 上时，取那颗子孙的标签（S2 同一口径）。 */
function focusOrder(xml) {
  const all = nodes(xml)
  const inter = all.filter(isInteractive)
  const inAny = (b) => inter.some((t) => {
    const ib = boundsOf(t)
    return ib && b && b.l >= ib.l && b.r <= ib.r && b.t >= ib.t && b.b <= ib.b
  })
  const seen = new Set()
  const out = []
  for (const t of all) {
    const lab = label(t)
    if (!lab) continue
    const b = boundsOf(t)
    if (!b) continue
    const self = isInteractive(t)
    if (!self && !inAny(b)) continue
    const key = `${b.l},${b.t},${lab}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ label: lab.slice(0, 80), cls: attr(t, 'class'), bounds: b, y: b.t, x: b.l })
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x)
}

/* 未标注可点节点（S2 s2-a11y 同一把尺）：自身无 text/desc，后代也没有带标签者。 */
function unlabelled(xml) {
  const all = nodes(xml)
  const bad = []
  for (const t of all) {
    if (!isInteractive(t)) continue
    if (label(t)) continue
    const idx = xml.indexOf(t)
    const tail = xml.slice(idx, idx + 4000)
    const kids = Array.from(tail.matchAll(/<node\b[^>]*\/?>/g), (m) => m[0]).slice(1)
    const labelledKid = kids.some((k) => {
      const d = (attr(k, 'bounds') || '')
      const mb = boundsOf(t); const kb = boundsOf(k)
      // 只把落在外框里的后代当作它的子（正则平铺没有真树，按 bounds 包含判）
      return label(k) && mb && kb && kb.l >= mb.l && kb.r <= mb.r && kb.t >= mb.t && kb.b <= mb.b
    })
    if (labelledKid) continue
    bad.push({ cls: attr(t, 'class'), bounds: attr(t, 'bounds'), clickable: attr(t, 'clickable'), focusable: attr(t, 'focusable') })
  }
  return bad
}

const SECURE_KEYS = ['enabled_accessibility_services', 'accessibility_enabled', 'touch_exploration_enabled']
function snapshot() {
  const snap = {}
  for (const k of SECURE_KEYS) snap[k] = sh(`settings get secure ${k}`).out.trim()
  return snap
}
function restore(snap) {
  for (const k of SECURE_KEYS) {
    const v = snap[k]
    if (!v || v === 'null') sh(`settings delete secure ${k}`)
    else sh(`settings put secure ${k} ${JSON.stringify(v)}`)
  }
}
function talkbackOn() {
  sh('settings put secure enabled_accessibility_services com.google.android.marvin.talkback/com.google.android.marvin.talkback.TalkBackService')
  sh('settings put secure accessibility_enabled 1')
  sh('settings put secure touch_exploration_enabled 1')
  /* 服务绑定不是瞬时：轮询到 bound 或 5 秒；没绑上就如实记 false，不冒充"TalkBack 在场"。 */
  for (let i = 0; i < 10 && !talkbackBound(); i++) sleep(500)
}
function talkbackOff() {
  sh('settings put secure enabled_accessibility_services null')
  sh('settings put secure touch_exploration_enabled 0')
  sh('settings put secure accessibility_enabled 0')
  sleep(900)
}
function talkbackBound() {
  const d = sh('dumpsys accessibility').out
  return /Bound services:.*TalkBack/.test(d) || /TalkBack/.test((d.match(/Bound services:[^\n]*/) || [''])[0])
}

function tapLabel(frame, needle, { last = false } = {}) {
  const hits = nodes(frame).filter((t) => label(t).includes(needle))
  const pick = last ? hits[hits.length - 1] : hits[0]
  const b = pick && boundsOf(pick)
  if (!b) return false
  adb(['shell', 'input', 'tap', String(Math.round((b.l + b.r) / 2)), String(Math.round((b.t + b.b) / 2))])
  return true
}
/* 底部导航（文字与卡片标题可能同字）：只认落在屏底那一条里的那颗。 */
function tapBottom(frame, text) {
  const H = (boundsOf(nodes(frame)[0]) || {}).b || 2670
  const hits = nodes(frame)
    .filter((t) => label(t) === text && boundsOf(t))
    .map((t) => ({ t, b: boundsOf(t) }))
    .filter((x) => x.b.t > H * 0.8)
  const pick = hits[hits.length - 1]
  if (!pick) return false
  adb(['shell', 'input', 'tap', String(Math.round((pick.b.l + pick.b.r) / 2)), String(Math.round((pick.b.t + pick.b.b) / 2))])
  return true
}
/* 只点**表格数据集**卡的主按钮：prose 卡点进去是阅读页，不是聊天（第 1 次实抓）。 */
function tapTableCard(frame) {
  const titles = nodes(frame)
    .filter((t) => /\.csv|\.xlsx|\.xlsm/i.test(label(t)) && boundsOf(t))
    .map((t) => ({ t, b: boundsOf(t) }))
    .filter((x) => x.b.t > 300)
  for (const title of titles) {
    const btns = nodes(frame)
      .filter((t) => label(t) === '交给智能体分析' && boundsOf(t))
      .map((t) => boundsOf(t))
      .filter((b) => b.t > title.b.b && b.t - title.b.b < 500)
      .sort((a, b) => a.t - b.t)
    if (!btns.length) continue
    const b = btns[0]
    adb(['shell', 'input', 'tap', String(Math.round((b.l + b.r) / 2)), String(Math.round((b.t + b.b) / 2))])
    return label(title.t)
  }
  /* 当前卡片标题不再保证带扩展名：退回按「交给智能体分析」按露出位置点第一颗。 */
  const fallback = nodes(frame)
    .filter((t) => label(t) === '交给智能体分析' && boundsOf(t))
    .map((t) => boundsOf(t))
    .filter((b) => b.t > 300)
    .sort((a, b) => a.t - b.t)[0]
  if (fallback) {
    adb(['shell', 'input', 'tap', String(Math.round((fallback.l + fallback.r) / 2)), String(Math.round((fallback.t + fallback.b) / 2))])
    return '交给智能体分析'
  }
  return ''
}

/* 每页：先关 TalkBack 导航（触探索会把单击当"聚焦"，点不动按钮），到页后再开 TalkBack 取一帧。 */
const pages = []
function capture(page, xmlName) {
  /* 先在 TalkBack 在场时取一帧：绑定证据 + 语义候选序。 */
  talkbackOn()
  const bound = talkbackBound()
  const frame = dump()
  if (frame) fs.writeFileSync(path.join(OUT_DIR, xmlName), frame, 'utf8')
  const order = frame ? focusOrder(frame) : []
  talkbackOff()

  /* 未标注嫌疑按 S2 §5.1.1 的定性法：先在当前帧数，有嫌疑就**滚到全露再数**——
   * 底边被裁的 16px 残片（NAF 容器 + bounds=[0,0] 的子按钮）是尺子伪影，不是无标签控件。
   * 滚动要在 TalkBack 关掉时做（触探索会把滑动当成导航手势）。 */
  const base = dump()
  const badBefore = base ? unlabelled(base) : []
  let bad = badBefore
  let scrolledAfter = badBefore.length
  if (badBefore.length) {
    for (let i = 0; i < 2; i++) {
      adb(['shell', 'input', 'swipe', '600', '1700', '600', '1100', '300'])
      sleep(700)
    }
    const scrolled = dump()
    if (scrolled) { bad = unlabelled(scrolled); scrolledAfter = bad.length }
  }
  pages.push({ page, xml: xmlName, talkbackBound: bound, frameBytes: frame.length, order,
    unlabelled: bad, unlabelledBeforeScroll: badBefore.length, unlabelledAfterScroll: scrolledAfter })
  say(`PAGE=${page} talkbackBound=${bound} bytes=${frame.length} order=${order.length} unlabelled=${badBefore.length}` +
    (badBefore.length ? `（滚到全露后 ${scrolledAfter}）` : ''))
  if (!frame) say(`  [!] ${page}: 空树（重试 3 次仍空）——这一页不折成"没有可读节点"`)
}

const snap = snapshot()
say(`== TalkBack 焦点序采集（${SERIAL}）==`)
say(`原值：${SECURE_KEYS.map((k) => `${k}=${snap[k] || '(空)'}`).join(' · ')}`)

try {
  sh('am force-stop zcx.datainsight')
  adb(['shell', 'am', 'start', '-n', 'zcx.datainsight/.MainActivity'])
  sleep(2600)
  let f = dump()
  /* 概览 */
  capture('overview', 'overview.xml')

  /* 分析页（fresh launch 起在概览；点底部「分析」） */
  tapBottom(f, '分析')
  sleep(1600)
  f = dump()
  if (!f.includes('导入数据或文字')) {
    /* 可能恢复了上次的阅读页/聊天：按返回回列表（只在不是列表时按） */
    for (let i = 0; i < 2 && !f.includes('导入数据或文字'); i++) {
      sh('input keyevent 4'); sleep(1000); f = dump()
    }
  }
  capture('datasets', 'datasets.xml')

  /* 聊天 + 设置气泡：只点表格卡（prose 卡进的是阅读页）；卡片可能在首屏折叠线下方，先滚动再点 */
  let openedCard = tapTableCard(f)
  for (let i = 0; i < 3 && !openedCard; i++) {
    adb(['shell', 'input', 'swipe', '600', '1900', '600', '900', '350'])
    sleep(700); f = dump(); openedCard = tapTableCard(f)
  }
  sleep(2200)
  f = dump()
  if (!f.includes('分析设定') && !f.includes('开始分析')) {
    openedCard = tapTableCard(f); sleep(2200); f = dump()
  }
  say(`CHAT_OPENED_CARD=${openedCard || '(没点到表格卡)'}`)
  capture('chat', 'chat.xml')
  if (!f.includes('收起设置')) {
    tapLabel(f, '改设置'); sleep(1200); f = dump()
  }
  capture('chat-settings', 'chat-settings.xml')

  /* 设置页：只在**阅读/聊天页**按 BACK（列表页按 BACK 会把应用退回桌面），再点底部「设置」 */
  for (let i = 0; i < 2; i++) {
    f = dump()
    const inChatLike = /收起设置|选数据：|分析设定|返回分析列表/.test(f)
    if (!inChatLike) break
    sh('input keyevent 4'); sleep(1600)
  }
  f = dump()
  if (!f.includes('报告历史（') && !f.includes('导入数据或文字')) {
    tapBottom(f, '分析'); sleep(1500); f = dump()
  }
  tapBottom(f, '设置'); sleep(1800)
  capture('settings', 'settings.xml')
} finally {
  restore(snap)
  sleep(900)
  const after = snapshot()
  const back = SECURE_KEYS.every((k) => (after[k] || '') === (snap[k] || ''))
  const bound = talkbackBound()
  say(`RESTORE=${back ? 'OK' : 'MISMATCH'} · 现读 ${SECURE_KEYS.map((k) => `${k}=${after[k] || '(空)'}`).join(' · ')}`)
  say(`TALKBACK_BOUND_AFTER_RESTORE=${bound}`)
  fs.writeFileSync(path.join(OUT_DIR, 'a11y-order.json'), JSON.stringify({ serial: SERIAL, pages }, null, 1), 'utf8')
  const totalOrder = pages.reduce((n, p) => n + p.order.length, 0)
  const totalBad = pages.reduce((n, p) => n + p.unlabelled.length, 0)
  say(`A11Y_ORDER_PAGES=${pages.length} ORDER_TOTAL=${totalOrder} UNLABELLED_TOTAL=${totalBad}`)
  say('NOTE: 机器侧只交语义候选顺序与未标注计数；逐字播报需人工走查对照（S2 §5.1.2）。')
  say(back ? 'A11Y_ORDER_EXIT=0' : 'A11Y_ORDER_EXIT=2')
  fs.writeFileSync(OUT_LOG, lines.join('\n') + '\n', 'utf8')
  process.exit(back ? 0 : 2)
}
