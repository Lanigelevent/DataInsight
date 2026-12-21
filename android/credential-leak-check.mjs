/* 批 CW-3 第二刀：零泄漏的**产物侧**读数（D7 `T-MODEL-DEVICE-ENTRY-1` 约束①的后半）。
 *
 * 为什么不能只有静态那一头：静态能拦"代码里多写一次引用"，拦不住"某条路径把整包文本原样落盘"。
 * 计划原文点名的形状就是——零泄漏判据最容易做成"grep 一下没有"，所以这里**真读字节**：
 * 植一把假 Key，然后逐面把它取出来扫，读不到就按未跑记账，绝不折成绿。
 *
 * 扫的六面：
 *   0) 界面回显本身（无障碍树里那一格——截图与读屏软件带走的正是这份）
 *   1) 凭据文件本身（必须**不含**明文——加密那一步的产物侧证明）
 *   2) 诊断包 zip（files/export/DataInsight-diagnostics-*.zip，**单数**那个 export，
 *      由引擎从审计目录派生，不是宿主的导出箱 files/exports）
 *   3) /health 响应（经宿主转发口取一次原文）
 *   4) logcat（main buffer 的当前尾巴）
 *   5) 应用私有目录里的产物文件（`find files -type f` 现取，不猜目录名）——报告与导出件的产物形态
 *
 * 只允许对着**专用模拟器登记簿**上的 AVD 跑（真机按 N5 归统一轮，且这里不申请任何破坏性授权）；
 * 多设备时必须显式 --serial，不猜。收尾：清除植进去的 Key、删掉本轮新建的诊断包、撤转发。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
/* 送字这一手必须走全仓那一道闸（`input-safety` 那把锁现在**按发字所在的文件逐个查顺序**，
 * 探针不是豁免名单上的第二处，而是必须同形的第二处）：`input text` 的实参会被设备 shell
 * 再解析一次，元字符进去就不是"打几个字"而是"在设备上拼命令"。 */
import { inputSafety, normalizeForTyping } from './device-guard.mjs'

const ROOT = import.meta.dirname
const ADB = process.env.ADB_BIN || 'adb'
const PACKAGE = 'zcx.datainsight'
const HOST_PORT = 17890
const ENGINE_PORT = 7788
const PLANT = 'sk-PLANT0123456789abcdef'
/* 诊断包**不在** `files/exports` 里。那个"导出箱"是宿主侧多格式导出件的落点
 * （`EngineLauncher.kt` 的 `DATAINSIGHT_OUTBOX_DIR`），而诊断包由引擎自己算：
 * `stepx/lib/diagnostics.js:exportDir()` = `dirname(DATAINSIGHT_AUDIT_DIR) + '/export'`，
 * 审计目录被指到 `files/audit` ⇒ 包落 `files/export`（单数）。
 * 这一枚目录名在 Kotlin 侧**没有任何常量**指向它——写错一个 s 就是"扫了个空目录"，
 * 而空目录在读法上和"扫过且干净"长得一模一样，所以这里连出处一起钉住。 */
const DIAG_DIR = 'files/export'
const DIAG_CANARY = 'datainsight-diagnostics/1'
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'emulator/dedicated-avds.json'), 'utf8'))
const args = process.argv.slice(2)
const serialFlag = args.indexOf('--serial')
const givenSerial = serialFlag >= 0 ? args[serialFlag + 1] : null
let SERIAL = givenSerial

function adbRaw(a, input, ms = 30000) {
  const full = ['-s', SERIAL, ...a]
  try {
    const out = execFileSync(ADB, full, { encoding: 'utf8', timeout: ms, maxBuffer: 64 * 1024 * 1024, input })
    return { code: 0, out: out.replace(/\r/g, '') }
  } catch (e) {
    return { code: e.status ?? 1, out: String(e.stdout || '').replace(/\r/g, '') + String(e.stderr || '') }
  }
}
function adbBytes(a, ms = 30000) {
  try {
    return { code: 0, buf: execFileSync(ADB, ['-s', SERIAL, ...a], { timeout: ms, maxBuffer: 256 * 1024 * 1024 }) }
  } catch (e) {
    return { code: e.status ?? 1, buf: null }
  }
}
const sleep = (ms) => spawnSync('ping', ['-n', String(Math.ceil(ms / 100) + 1), '127.0.0.1'], { stdio: 'ignore' })

function pickSerial() {
  const listed = execFileSync(ADB, ['devices'], { encoding: 'utf8' }).split(/\r?\n/)
    .map((l) => l.split(/\s+/)[0]).filter((s) => s && s !== 'List' && !s.startsWith('*'))
  if (givenSerial) return listed.includes(givenSerial) ? givenSerial : null
  if (listed.length !== 1) return null
  return listed[0]
}

function avdOf(serial) {
  try {
    return execFileSync(ADB, ['-s', serial, 'emu', 'avd', 'name'], { encoding: 'utf8', timeout: 15000 }).split(/\r?\n/)[0].trim()
  } catch {
    return ''
  }
}

const results = []
function verdict(surface, state, note) {
  results.push({ surface, state, note })
  console.log(`  [${state}] ${surface} —— ${note}`)
}

/* 扫描器自己要先证明"有它就能抓到"：一把抓不住植入串的尺子，
 * 对每一面都会报"干净"——那是全绿版的恒真尺子，比红危险得多。 */
function selfTestDetector() {
  const planted = Buffer.concat([Buffer.from('before '), Buffer.from(PLANT), Buffer.from(' after')])
  const clean = Buffer.from('before sk-OTHER00000000000000 after')
  const hits = planted.includes(PLANT) || planted.toString('latin1').toLowerCase().includes(PLANT.toLowerCase())
  const misses = clean.includes(PLANT) || clean.toString('latin1').toLowerCase().includes(PLANT.toLowerCase())
  if (!hits || misses) {
    console.log(`[x] 植入串自检没过（含植入串=${hits} / 不含却命中=${misses}）⇒ 扫描器是瞎的，停手：后面每一条"干净"都不作数`)
    process.exit(1)
  }
  console.log('扫描器自检：植入样本命中、对照样本不命中 ⇒ 后面的"干净"有资格谈')
}

function scanBytes(label, buf, canary) {
  if (!buf || buf.length === 0) return verdict(label, '未跑', '取不到字节：这一面没被观察过，不折成"干净"')
  /* canary 是"这一面真读得进明文"的正向凭据：诊断包当前是 STORED-only zip（写器不压缩），
   * 内容原样躺在字节里，所以那句必然存在的标记应当读得到。读不到 ⇒ 不是"包里没有 Key"，
   * 而是**我这把尺子量不进去**（写器哪天改成压缩，字节就会变成这样）。这一区分不能省，
   * 否则一次格式变更就把整面变成没人察觉的假绿。 */
  if (canary && !buf.toString('latin1').includes(canary)) {
    return verdict(label, '未跑', `${buf.length} 字节里连必然在场的「${canary}」都读不到 ⇒ 内容不可见（压缩？换格式？），这一面按扫不动记账，不报"干净"`)
  }
  const hit = buf.includes(PLANT)
  const hitFold = buf.toString('latin1').toLowerCase().includes(PLANT.toLowerCase())
  verdict(label, hit || hitFold ? '泄漏' : '干净', `${buf.length} 字节${canary ? `· 可读性有正向凭据（${canary}）` : ''}${hitFold && !hit ? '（大小写变体命中）' : ''}`)
  return hit || hitFold
}

async function fetchHealth() {
  return await new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: HOST_PORT, path: '/health', timeout: 8000 }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve(Buffer.concat(chunks)))
    })
    req.on('timeout', () => { req.destroy(); resolve(null) })
    req.on('error', () => resolve(null))
  })
}

async function main() {
  selfTestDetector()
  const serial = pickSerial()
  if (!serial) {
    console.log('[x] 设备不明确（多设备必须显式 --serial，或只留一台）⇒ 停手不猜')
    process.exit(2)
  }
  const avd = avdOf(serial)
  if (!registry.avds.includes(avd)) {
    console.log(`[x] ${serial} 自证为「${avd}」，不在专用模拟器登记簿 ${JSON.stringify(registry.avds)} 里 ⇒ 拒绝操作`)
    process.exit(2)
  }
  SERIAL = serial
  console.log(`目标自证：${serial} = ${avd}（登记簿内）；植入口=界面，因为盘上那份是密文，手写进去解不开`)

  /* —— 界面操作件（全部"找不到就滚一下再找"，不是固定滚 N 次）——
   * 为什么不能像第一版那样"滚 8 下然后认一次"：那一版要么滚过接入卡、要么还没滚到，
   * 两种都只得到一句没有信息量的"读不到"，而它长得和"功能不在了"一模一样。
   * 顺带把 D5-T-048 那笔账落在这里：键盘弹着时按钮在屏外，uiautomator 却照样报 bounds
   * ⇒ 送完字必须先收键盘，再按"整枚节点在视口内"才算露脸。 */
  const SH = (() => {
    const m = /(\d+)x(\d+)/.exec(adbRaw(['shell', 'wm', 'size']).out)
    return m ? Number(m[2]) : 0
  })()
  if (!SH) {
    console.log('[x] 读不到屏幕高度（wm size 没回形状）⇒ 无法判"露没露脸"，停手')
    process.exit(2)
  }
  const frame = () => {
    adbRaw(['shell', 'uiautomator', 'dump', '/sdcard/w.xml'])
    return adbRaw(['shell', 'cat', '/sdcard/w.xml']).out
  }
  const allNodes = (xml, re) => {
    const out = []
    const g = new RegExp(re.source, 'g')
    for (let m = g.exec(xml); m; m = g.exec(xml)) {
      out.push({ x: Math.trunc((Number(m[1]) + Number(m[3])) / 2), y: Math.trunc((Number(m[2]) + Number(m[4])) / 2), y2: Number(m[4]) })
    }
    return out
  }
  const tap = (n) => adbRaw(['shell', 'input', 'tap', String(n.x), String(n.y)])
  const dismissKeyboard = () => {
    if (!/mInputShown=true/.test(adbRaw(['shell', 'dumpsys', 'input_method']).out)) return false
    adbRaw(['shell', 'input', 'keyevent', '4'])
    sleep(900)
    return true
  }
  /** 滚到那枚节点整个进视口为止（最多 maxScrolls 下）。返回 {node, scrolls}。 */
  const seek = (re, maxScrolls = 12) => {
    for (let i = 0; i <= maxScrolls; i += 1) {
      const xml = frame()
      const onScreen = allNodes(xml, re).filter((n) => n.y2 > 0 && n.y2 <= SH)
      if (onScreen.length) return { node: onScreen[0], scrolls: i, xml }
      if (i === maxScrolls) return { node: null, scrolls: i, xml }
      adbRaw(['shell', 'input', 'swipe', '540', String(Math.trunc(SH * 0.72)), '540', String(Math.trunc(SH * 0.34)), '400'])
      sleep(700)
    }
    return { node: null, scrolls: 0, xml: '' }
  }

  adbRaw(['shell', 'am', 'force-stop', PACKAGE])
  adbRaw(['shell', 'am', 'start', '-n', `${PACKAGE}/.MainActivity`])
  sleep(6000)
  /* 底部导航那一枚用 y 位置认（页面上别处也可能出现"设置"两个字），与回归脚本同一口径。 */
  let nav = null
  for (let i = 0; i < 6 && !nav; i += 1) {
    nav = allNodes(frame(), /text="设置"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).find((n) => n.y > SH - 320) ?? null
    if (!nav) sleep(1500)
  }
  if (!nav) {
    verdict('植 Key', '未跑', '冷启动后仍读不到底部导航「设置」那枚带 bounds 的节点：不猜坐标')
    return finish()
  }
  tap(nav)
  sleep(2500)
  const field = seek(/text="API Key（只写不读回）"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
  if (!field.node) {
    verdict('植 Key', '未跑', `滚了 ${field.scrolls} 帧仍没让 Key 输入框那格进视口（label 文案改了？现读 label 是「API Key（只写不读回）」）`)
    return finish()
  }
  tap(field.node)
  sleep(1500)
  /* 顺序固定成 **归一化 → 裁决 → 发送**，与 device-check 的 `typeText` 同形：
   * 摘掉裁决那一支的变异因此真会把元字符发出去，两层不互相顶包。 */
  const norm = normalizeForTyping(PLANT)
  const safeVerdict = inputSafety(norm.canonical)
  if (!safeVerdict.safe) {
    verdict('植 Key', '未跑', `植入串没过打字安全闸门（${safeVerdict.reasons.join('；')}）⇒ 不发：这一面量不到，但绝不把元字符送进设备 shell`)
    return finish()
  }
  adbRaw(['shell', 'input', 'text', norm.canonical])
  sleep(1000)
  /* 0) 界面本身：无障碍树里那一格回显了什么，就是截图 / 录屏 / 读屏软件会带走的东西。
     这一面是本轮现读**新增**的：批 CW-2 只设了 `KeyboardType.Password`（那管输入法），
     没设 visualTransformation ⇒ 实测树里逐字躺着整把明文 Key。掩码补上之后这一面才转成证据。 */
  scanBytes('界面回显（无障碍树里的那一格）', Buffer.from(frame(), 'utf8'))
  const kbHidden = dismissKeyboard()
  const save = seek(/text="保存这把 Key"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
  if (!save.node) {
    verdict('植 Key', '未跑', `送字后（收键盘=${kbHidden ? '已收' : '本来就没弹'}）滚了 ${save.scrolls} 帧仍读不到「保存这把 Key」那颗按钮`)
    return finish()
  }
  tap(save.node)
  sleep(2500)
  /* 保存成没成，第一证据是**盘上那枚文件**而不是界面上那句话：状态那一行在卡片头部，
   * 刚点完按钮时它多半已经滚到视口外了（Compose 不把视口外节点交给无障碍树）。
   * 拿"读不到回执"判"没植进去"，量的其实是滚动位置——所以先看盘，再回顶部补界面那一面。 */
  const onDisk = adbRaw(['shell', `run-as ${PACKAGE} ls files/credential`]).out
  const planted = /\bmodel-key\b/.test(onDisk)
  if (!planted) {
    const notice = (frame().match(/text="([^"]*(?:已保存|已配置|太短|不合格|空白|拒写|读不出)[^"]*)"/) ?? [])[1]
    verdict('植 Key', '未跑', `点了「保存这把 Key」但 files/credential 里没有 model-key（清单现读：${onDisk.trim() || '空目录'}）${notice ? `· 界面上那句话：${notice.slice(0, 60)}` : ''}`)
    return finish()
  }
  verdict('植 Key', '干净', `已落盘 files/credential/model-key（清单：${onDisk.trim().replace(/\n/g, ' ')}）`)
  for (let i = 0; i < 12; i += 1) {
    adbRaw(['shell', 'input', 'swipe', '540', String(Math.trunc(SH * 0.34)), '540', String(Math.trunc(SH * 0.72)), '300'])
    sleep(300)
  }
  const receiptFrame = frame()
  const receipt = /text="([^"]*已配置[^"]*)"/.exec(receiptFrame)
  if (!receipt) verdict('界面回执', '未跑', '回到顶部后仍没读到"已配置（尾号 …）"那句：植进去已由盘上证明文件确认，但界面这一面没看到')
  else if (receipt[1].includes(PLANT)) verdict('界面回执', '泄漏', `回执里出现明文：${receipt[1].slice(0, 60)}`)
  else verdict('界面回执', '干净', `${receipt[1].slice(0, 70)}（Key 走完整个界面回路只留下尾号，滚 ${field.scrolls}+${save.scrolls} 帧、收键盘=${kbHidden ? '是' : '否'}）`)

  /* 1) 凭据文件：必须不含明文（加密的产物侧证明）。run-as 只对 debuggable 包有效。 */
  const cred = adbBytes(['exec-out', 'run-as', PACKAGE, 'cat', 'files/credential/model-key'])
  if (cred.code !== 0 || !cred.buf || cred.buf.length === 0) {
    verdict('凭据文件', '未跑', 'run-as 取不到 files/credential/model-key（没落盘？目录改名？路径现读为：' + adbRaw(['shell', `run-as ${PACKAGE} ls files/credential`]).out.trim() + '）')
  } else {
    scanBytes('凭据文件（应为密文）', cred.buf)
  }

  /* 2) 诊断包：点「导出诊断包」→ 找本轮新建的那枚 zip → 扫字节（带可读性正向凭据）。 */
  const beforeList = adbRaw(['shell', `run-as ${PACKAGE} ls ${DIAG_DIR}`]).out.split(/\n/).filter(Boolean)
  /* 诊断卡在接入卡**下面**（设置页顺序现读自 SettingsScreen 的卡序），所以这里继续往下滚是对的；
   * 收尾那一步要回上面那颗按钮，必须先倒回顶部——只往下滚的 seeker 会一路滚到底然后报"读不到"。 */
  const diag = seek(/text="导出诊断包"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
  if (!diag.node) {
    verdict('诊断包', '未跑', `从接入卡往下滚了 ${diag.scrolls} 帧仍没让「导出诊断包」进视口（卡序改了？现读卡序见 SettingsScreen 抬头那句）`)
  } else {
    tap(diag.node)
    sleep(6000)
    const afterList = adbRaw(['shell', `run-as ${PACKAGE} ls ${DIAG_DIR}`]).out.split(/\n/).filter(Boolean)
    const fresh = afterList.filter((n) => !beforeList.includes(n) && n.endsWith('.zip'))
    if (fresh.length === 0) {
      verdict('诊断包', '未跑', `点了导出但 ${DIAG_DIR} 本轮没有新 zip 落盘（清单现读 ${afterList.length} 项；这一面里有没有包，取决于目录名对不对，而目录名的出处写在文件头）`)
    } else {
      const buf = adbBytes(['exec-out', 'run-as', PACKAGE, 'cat', `${DIAG_DIR}/${fresh[0]}`])
      scanBytes(`诊断包 ${fresh[0]}`, buf.buf, DIAG_CANARY)
      adbRaw(['shell', 'run-as', PACKAGE, 'rm', '-f', `${DIAG_DIR}/${fresh[0]}`])
    }
  }

  /* 3) /health 原文 */
  const fwd = adbRaw(['forward', `tcp:${HOST_PORT}`, `tcp:${ENGINE_PORT}`])
  if (fwd.code !== 0) verdict('/health', '未跑', `转发口没建立：${fwd.out.trim().slice(0, 80)}`)
  else {
    const body = await fetchHealth()
    scanBytes('/health 响应原文', body)
    adbRaw(['forward', '--remove', `tcp:${HOST_PORT}`])
  }

  /* 4) logcat */
  const log = adbBytes(['exec-out', 'logcat', '-d', '-b', 'main'], 60000)
  scanBytes('logcat（main buffer 尾巴）', log.buf)

  /* 5) 应用私有目录里的产物文件（导出件 / 报告 / 会话台账都是这一面的产物形态）。
     清单**现取**而不是猜目录名：上面刚为"猜一个 s"栽过一次，而猜错的读法与"扫过且干净"同形。 */
  const listed = adbRaw(['shell', `run-as ${PACKAGE} sh -c 'find files -type f'`], null, 60000)
    .out.split(/\n/).map((s) => s.trim()).filter((s) => s.startsWith('files/'))
  const artifacts = listed.filter((rel) => rel !== 'files/credential/model-key')
  if (artifacts.length === 0) {
    verdict('产物文件面', '未跑', `find 没列出任何文件（原话取回 ${listed.length} 行）：这一面没东西可扫，不折成"干净"`)
  } else {
    let scanned = 0
    let hit = false
    for (const rel of artifacts.slice(0, 60)) {
      const buf = adbBytes(['exec-out', 'run-as', PACKAGE, 'cat', rel], 60000).buf
      if (!buf) continue
      scanned += 1
      if (buf.includes(PLANT)) { hit = true; verdict(`产物文件 ${rel}`, '泄漏', `${buf.length} 字节里出现明文`) }
    }
    if (!hit) {
      verdict(`产物文件面（扫了 ${scanned}/${artifacts.length} 份）`, scanned === 0 ? '未跑' : '干净',
        scanned === 0 ? '一份都没取到' : '逐份扫字节无明文；边界要说白：本轮没有真模型跑过（--allow-model 归统一轮），这一格里躺着的是确定性叙述与引擎回包那批产物，不含模型正文')
    }
    if (artifacts.length > 60) console.log(`  [!] 只扫了前 60 份（共 ${artifacts.length}）：覆盖面按现取报，不声称全扫`)
  }

  /* 收尾：清除植进去的 Key（不留测试凭据在盘上）。先倒回顶部，再往下找那颗按钮。 */
  for (let i = 0; i < 12; i += 1) {
    adbRaw(['shell', 'input', 'swipe', '540', String(Math.trunc(SH * 0.34)), '540', String(Math.trunc(SH * 0.72)), '300'])
    sleep(300)
  }
  const wipe = seek(/text="清除已存 Key"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
  if (wipe.node) {
    tap(wipe.node)
    sleep(2000)
    const after = adbRaw(['shell', `run-as ${PACKAGE} ls files/credential`]).out
    const still = after.includes('model-key')
    verdict('收尾清除', still ? '未跑' : '干净', still ? 'Key 没清掉（盘上仍在）：本轮收尾未完成，请手工清' : (after.trim() || '目录空了'))
  } else verdict('收尾清除', '未跑', `倒回顶部后再滚 ${wipe.scrolls} 帧仍读不到「清除已存 Key」：植进去的 Key 没清掉，请手工清（盘上那份是密文，但测试凭据不该留着）`)

  return finish()
}

function finish() {
  const leak = results.filter((r) => r.state === '泄漏')
  const notRun = results.filter((r) => r.state === '未跑')
  const clean = results.filter((r) => r.state === '干净')
  console.log(`\n== 零泄漏产物侧：干净 ${clean.length} 面 / 泄漏 ${leak.length} 面 / 未跑 ${notRun.length} 面（共 ${results.length} 面）==`)
  if (leak.length) {
    console.log('[x] 有面出现明文：这是真泄漏，不是采样问题')
    process.exit(1)
  }
  if (notRun.length) {
    console.log('[!] 未跑的面等于"这一组没被验证过"，别把绿读成"全扫过"（D5-T-069 那一族）')
    process.exit(2)
  }
  console.log('全部面都真读过且无明文')
  process.exit(0)
}

main().catch((e) => {
  console.log(`[x] 探针自己出错了：${e.message}`)
  process.exit(2)
})
