/* 文件导入动线的设备侧驱动器（批 CT-0b 立案 · CT-0a-D 升成入库驱动）。
 *
 * 为什么要入库：批 CT-0b 的真机读数出自两份只活在 `android/build/`（被 .gitignore 挡着）的会话脚本，
 * 于是 D4 / 差异账里那些"设备侧已量到"的凭据，复跑路径不在仓库里——下一班只能重造驱动器。
 * 按既有纪律（凭据要有复跑路径），把动线取证收成一个入口。
 *
 * 零破坏口径：不 rm 应用私有目录、不清库、不覆盖引擎库（登记簿原文"用户真机永远不进来"）。
 * 唯一允许的删除是**自己推上去的夹具**（前缀 `di-probe-`），收尾按前缀清。
 *
 * 采样器四条纪律（每一条都对应一次真实误读，见 D5-T-370）：
 *   ① 回执/失败横幅是 LazyColumn 里靠后的 item ⇒ 要往下滚着找，取不到才能说"界面没说"；
 *   ② 值里含双引号时 uiautomator 改用单引号包 ⇒ 取话两种引号都认，点击定位只认双引号那一版
 *      （加引号回引用会让 text 与后一节点的 bounds 错配）；
 *   ③ `bounds="[x1,y1][x2,y2]"` 的捕获组别把 x/y 取反；
 *   ④ SAF 选择器进程不属于被测应用：`am force-stop 被测包` 关不掉它，
 *      每一趟先按名字停掉它，再启动应用，并核对前台真的是被测应用。
 *
 * 用法：
 *   node android/import-device-probe.mjs <serial> verify
 *   node android/import-device-probe.mjs <serial> push-import <本地文件>...   # 推进 Download 并逐个走界面
 *   node android/import-device-probe.mjs <serial> cleanup                     # 只删自己推上去的夹具
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ADB = process.env.ADB_PATH || 'adb'
const PKG = 'zcx.datainsight'
const PREFIX = 'di-probe-'
const MODE = process.argv[3] || 'verify'
const FILES = process.argv.slice(4)
const SERIAL = process.argv[2]

const run = (a, opts = {}) => execFileSync(ADB, ['-s', SERIAL, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts }).replace(/\r/g, '')
const runTolerant = (a) => { try { return run(a) } catch (e) { return String(e.stdout ?? e.output?.[1] ?? '') } }
/* adb push 的成功回执（`N file pushed`）写在 **stderr**，而 execFileSync 只回 stdout——
 * 只认 stdout 的判据会把每一次成功的推送读成"没成"（S4-A 设备轮第一跑 5/5 全黑，日志里
 * 同一行却是 `1 file pushed`）。所以推送这一处显式把两路合起来看。 */
const runBoth = (a) => {
  const r = spawnSync(ADB, ['-s', SERIAL, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return `${r.stdout ?? ''}${r.stderr ?? ''}`
}
const sleep = (ms) => execFileSync('ping', ['-n', String(Math.ceil(ms / 1000) + 1), '127.0.0.1'], { stdio: 'ignore' })

const model = run(['shell', 'getprop', 'ro.product.model']).trim()
const release = run(['shell', 'getprop', 'ro.build.version.release']).trim()
const size = run(['shell', 'wm', 'size']).match(/(\d+)x(\d+)/)
const W = Number(size[1]); const H = Number(size[2])
const focus = () => (run(['shell', 'dumpsys', 'window']).match(/mCurrentFocus=(.*)$/m)?.[1] ?? '?').trim()
console.log(`设备自证：${SERIAL} = ${model} / Android ${release} / 屏 ${W}x${H} / 模式 ${MODE}`)

const frame = () => { run(['shell', 'uiautomator', 'dump', '/sdcard/di-probe.xml']); return run(['shell', 'cat', '/sdcard/di-probe.xml']) }
/** ② 取话：两种引号都认 */
const texts = (xml) => [...xml.matchAll(/text=(['"])(.*?)\1/g)].map((m) => m[2]).filter((t) => t.trim())
/** ②③ 定位：只认双引号；x 取 2/4 组、y 取 3/5 组 */
const nodes = (xml) => [...xml.matchAll(/text="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)]
  .map((m) => ({ text: m[1], x: Math.trunc((+m[2] + +m[4]) / 2), y: Math.trunc((+m[3] + +m[5]) / 2) }))
const findText = (xml, sub) => nodes(xml).filter((n) => n.text.includes(sub))
const tap = (n) => run(['shell', 'input', 'tap', String(n.x), String(n.y)])
const swipe = (from, to) => run(['shell', 'input', 'swipe', String(Math.trunc(W / 2)), String(from), String(Math.trunc(W / 2)), String(to), '400'])
const toTop = () => { for (let i = 0; i < 8; i += 1) { swipe(Math.trunc(H * 0.3), Math.trunc(H * 0.78)); sleep(420) } }

/** ④ 回应用：先停选择器进程，再启动，并核对前台真的是被测应用。 */
function homeToApp() {
  runTolerant(['shell', 'am', 'force-stop', 'com.android.documentsui'])
  sleep(800)
  for (let i = 0; i < 3; i += 1) { run(['shell', 'input', 'keyevent', 'KEYCODE_BACK']); sleep(700) }
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    run(['shell', 'am', 'start', '-n', `${PKG}/.MainActivity`])
    sleep(6500)
    if (focus().includes(PKG) && !focus().includes('documentsui')) return true
    runTolerant(['shell', 'am', 'force-stop', 'com.android.documentsui'])
    sleep(1200)
  }
  return false
}

function datasetIds() {
  return runTolerant(['shell', `run-as ${PKG} sh -c 'ls files/datasets 2>/dev/null'`]).split('\n')
    .map((s) => s.trim()).filter((s) => /^ds_[0-9a-f]{12}\.json$/.test(s)).map((s) => s.slice(0, -5))
}
const catDs = (id) => runTolerant(['shell', `run-as ${PKG} sh -c 'cat files/datasets/${id}.json 2>/dev/null'`])

/** ① 往下滚着找横幅；返回逐字原文（不是归纳）。 */
function banner(max = 10) {
  for (let i = 0; i <= max; i += 1) {
    /* 两种回执开头不同：表格是「已导入《」，正文是「已按正文导入《」——少认一种就把"导入成功"
     * 读成"滚到底也没找到横幅"（S5-2 设备轮首次遇到）。 */
    const hit = texts(frame()).find((t) => /文件导入失败|已导入《|已按正文导入《/.test(t))
    if (hit) return hit
    swipe(Math.trunc(H * 0.78), Math.trunc(H * 0.3))
    sleep(650)
  }
  return null
}
const dismissBanner = () => {
  for (let i = 0; i < 6; i += 1) {
    const ok = nodes(frame()).filter((n) => n.text.trim() === '知道了').pop()
    if (!ok) return
    tap(ok); sleep(900)
  }
}

function openDatasets() {
  let xml = frame()
  /* UI-CHAT-1（2026-11-16）之后：底部导航只有 概览 / 分析 / 设置；数据集页由概览页底部那颗
   * 「去分析 / 去分析页导入第一份表格」按钮进入（AppRoot 的 onOpenAnalyze → nav "datasets"；
   * 卡片本身不可点）。旧驱动找的是曾经存在的「数据集」导航项——S4-A 第二/三跑 5/5 全黑就是它
   * （应用会恢复上次所在页，所以先回概览再点按钮）。 */
  const overview = nodes(xml).find((n) => n.text.trim() === '概览' && n.y > H - 340)
  if (overview) { tap(overview); sleep(1800); xml = frame() }
  /* CTA 是概览 LazyColumn 的最后一项：首屏在折线以下，不往下滚就找不到（driver 只在已渲染节点里找）。 */
  let cta = null
  for (let i = 0; i < 8 && !cta; i += 1) {
    cta = nodes(xml).find((n) => n.text.trim() === '去分析' || n.text.includes('去分析页导入第一份表格'))
    if (!cta) { swipe(Math.trunc(H * 0.78), Math.trunc(H * 0.3)); sleep(600); xml = frame() }
  }
  if (cta) { tap(cta); sleep(2400); xml = frame() }
  return xml
}

const rows = []
if (MODE === 'cleanup') {
  const mine = runTolerant(['shell', `ls /sdcard/Download`]).split('\n').map((s) => s.trim()).filter((s) => s.startsWith(PREFIX))
  for (const n of mine) runTolerant(['shell', `rm -f /sdcard/Download/${n}`])
  const left = runTolerant(['shell', 'ls /sdcard/Download']).split('\n').filter((s) => s.trim().startsWith(PREFIX))
  console.log(`  ${mine.length ? `删掉自己推上去的 ${mine.length} 份` : 'Download 里没有本驱动推上去的夹具'}；读回残留 ${left.length} 份`)
  process.exit(left.length === 0 ? 0 : 1)
}

if (MODE === 'verify') {
  const ids = datasetIds()
  console.log(`  沙箱现有数据集 ${ids.length} 枚：${ids.join(', ') || '（空）'}`)
  const engineCopies = runTolerant(['shell', `run-as ${PKG} sh -c 'ls files/data 2>/dev/null'`]).split('\n').filter((s) => /^ds_[0-9a-f]{12}\.json$/.test(s.trim()))
  console.log(`  引擎临时副本 ${engineCopies.length} 枚（导入不该往里加件；报告时才会）`)
  process.exit(0)
}

if (MODE !== 'push-import' || FILES.length === 0) {
  console.log(`[x] 用法：node android/import-device-probe.mjs <serial> push-import <本地文件>...`); process.exit(2)
}

for (const local of FILES) {
  const name = PREFIX + path.basename(local)
  console.log(`\n== ${name} ==`)
  if (!fs.existsSync(local)) { rows.push([name, null, '本地文件不在场']); continue }
  const host = path.resolve(local)
  const pushed = runBoth(['push', host.replace(/\\/g, '/'), `/sdcard/Download/${name}`])
  if (!/pushed/.test(pushed)) { rows.push([name, null, `推送没成：${pushed.trim().slice(0, 60)}`]); continue }
  if (!homeToApp()) { rows.push([name, null, `回不到被测应用（前台=${focus()}）`]); continue }
  dismissBanner()
  toTop()
  let xml = openDatasets()
  let btn = findText(xml, '导入一份表格')[0]
  if (!btn) {
    /* S2（R5）之后：已有数据集时次级导入方式默认收起，入口在「更多导入方式…」里。
     * 不展开就直接判"找不到导入按钮"，会把"收起态正常"读成界面缺陷（S4-A 第二跑 5/5 全黑的原因之一）。 */
    const more = findText(xml, '更多导入方式')[0]
    if (more) {
      tap(more)
      sleep(900)
      xml = frame()
      btn = findText(xml, '导入一份表格')[0]
    }
  }
  if (!btn) { rows.push([name, null, '数据集页找不到导入按钮']); continue }
  tap(btn); sleep(5200)
  xml = frame()
  if (!findText(xml, name).length) {
    const roots = findText(xml, '显示根目录')[0]
    if (roots) {
      tap(roots); sleep(2200)
      xml = frame()
      const dl = nodes(xml).find((n) => ['下载', 'Download'].includes(n.text.trim()) && n.y > 1000)
      if (dl) { tap(dl); sleep(2600); xml = frame() }
    }
  }
  let hit = findText(xml, name)[0]
  for (let i = 0; !hit && i < 12; i += 1) { swipe(Math.trunc(H * 0.7), Math.trunc(H * 0.34)); sleep(750); hit = findText(frame(), name)[0] }
  if (!hit) { rows.push([name, null, 'SAF 里找不到这一份（滚动 12 帧）']); continue }
  const before = datasetIds()
  tap(hit); sleep(2200)
  if (!focus().includes(PKG)) { rows.push([name, null, `交付后前台仍是选择器（${focus()}）`]); continue }
  const said = banner()
  const added = datasetIds().filter((x) => !before.includes(x))
  rows.push([name, said, added.length ? `沙箱新增 ${added.join(',')}` : '沙箱没新增'])
  console.log(`  界面说：${said || '（滚到底也没找到横幅）'}`)
  console.log(`  沙箱：${added.length ? `新增 ${added.join(',')}` : '没新增'}`)
  for (const id of added) fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'build', `import-device-${id}.json`), catDs(id))
}

console.log('\n== 逐条读数（设备侧原话，不与 JVM 读数合并）==')
for (const [f, said, note] of rows) console.log(`  ${said === null ? '[没测到]' : '[量到]'} ${f} —— ${note}`)
console.log(`\n== 量到 ${rows.filter((r) => r[1]).length} / ${rows.length} 条界面话 ==`)
process.exit(rows.some((r) => r[1] === null) ? 1 : 0)
