/* CT-1-a 退役账生成器：把"现读"冻成一份入库账（android/engine-retirement.json）。
 *
 * 为什么用生成而不是手抄：facets / jvmTests / min 这三类都是**数出来的**，
 * 手抄就是第二处会漂的真值（D5-T-369 那一族）。生成时按与判据同一套扫描口径取数，
 * 落盘后它是一份**冻结的声称**：判据每次重新扫、与账比，漂移当场红。
 *
 * 只写 android/engine-retirement.json 这一份产物；默认 dry，DI_APPLY=1 才落盘。
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

/* 仓根从脚本自己的位置推（android/ 的上一层），不写死本机路径——入库件要能在任何克隆里跑。 */
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const AND = join(ROOT, 'android')
const MAIN = 'app/src/main/java/zcx/datainsight/'
const TEST = 'app/src/test/java/zcx/datainsight/'
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const rd = (p) => strip(readFileSync(p, 'utf8'))
const count = (s, n) => s.split(n).length - 1

/* ---- facet 边界（与判据同一口径：顶层数组里 4 空格缩进的 id 行）---- */
const probeRaw = readFileSync(join(AND, 'ci-probe.mjs'), 'utf8')
const plines = probeRaw.split('\n')
const heads = []
plines.forEach((l, i) => { const m = l.match(/^    id: '([a-z0-9-]+)',/); if (m) heads.push({ id: m[1], start: i }) })
/* CHECKS 数组的右边界：第一个顶格 ']'。不拿 EOF 当边界——最后一个 facet 会把整段变异定义吞进来，
 * 于是引用了退役件的读数里混进变异靶的锚点（本批第一版就吃了这个亏：payload-marker 被记成引用 6 处）。 */
const checksStart = plines.findIndex((l) => l.startsWith('const CHECKS = ['))
const checksEnd = plines.findIndex((l, i) => i > checksStart && l === ']')
if (checksStart < 0 || checksEnd < 0) throw new Error('找不到 CHECKS 数组边界')
heads.forEach((h, k) => { h.end = k + 1 < heads.length ? heads[k + 1].start : checksEnd })
const SELF = 'engine-retirement-ledger'
const facetIds = heads.map((h) => h.id)

/** 哪些 facet 引用了这些锚（文件名或符号）。 */
function facetsReferencing(anchors) {
  const hit = new Set()
  for (const h of heads) {
    const body = plines.slice(h.start, h.end).join('\n')
    if (h.id === SELF) continue // 判据自己提到退役锚点不算引用（扫全仓文本先把自己摘干净）
    if (anchors.some((a) => body.includes(a))) hit.add(h.id)
  }
  return [...hit].sort()
}

/** 哪些 JVM 测试引用了这些锚。 */
function testsReferencing(anchors) {
  const out = []
  const walk = (dir, rel) => {
    if (!existsSync(dir)) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name); const r = rel + e.name
      if (e.isDirectory()) walk(p, r + '/')
      else if (e.name.endsWith('.kt')) {
        const s = rd(p)
        if (anchors.some((a) => s.includes(a))) out.push(TEST + r)
      }
    }
  }
  walk(join(AND, TEST), '')
  return out.sort()
}

/* ---- 退役面：文件 + 符号 + 归宿（归宿与理由是人工判定，数出来的部分由上面两支函数给）---- */
const SURFACES = [
  {
    id: 'supervisor', file: MAIN + 'engine/EngineSupervisor.kt',
    symbols: ['EngineSupervisor', 'bootstrap', 'restartNow', 'ProcessBuilder'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: '起进程 / 幂等闸 / 手动重启 / 三态映射整件随运行面退役；今天它仍是唯一的 exec node 处（ProcessBuilder 在 L184）。',
    retired: true,
  },
  {
    id: 'launcher', file: MAIN + 'platform/EngineLauncher.kt',
    symbols: ['EngineLauncher', 'DefaultPort'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: '只造路径与环境注入（数据目录 / 端口 / 审计目录 / Studio 两份文件 / 导出箱 / 用量台账 / 令牌），进程没了它就没有消费者。',
    retired: true,
  },
  {
    id: 'cycle', file: MAIN + 'platform/EngineCycle.kt',
    symbols: ['EngineCycle', 'EngineCycleTiming', 'runRound', 'startNode', 'waitHealthy'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: '单轮状态机 + 四个预算常数（EngineCycleTiming）+ 看门狗；退役后预算常数与消费点一并消失，不许留恒假分支。',
    retired: true,
  },
  {
    id: 'cycle-ports', file: MAIN + 'platform/EngineCyclePorts.kt',
    symbols: ['EngineProcessHandle', 'EnginePhase', 'ProbePolicy'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: '进程 / 流 / 令牌的抽象契约，只被 EngineCycle 与它的假装配测试消费。',
    retired: true,
  },
  {
    id: 'stop-protocol', file: MAIN + 'platform/EngineStopProtocol.kt',
    symbols: ['EngineStopProtocol', 'exitCodeOf', 'EngineStopOutcome'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: '唯一停机入口（优雅两段预算 + 强制 + 作废令牌 + 删副本）；没有进程就没有停机协议。',
    retired: true,
  },
  {
    id: 'stream-pump', file: MAIN + 'platform/EngineStreamPump.kt',
    symbols: ['EngineStreamPump'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: 'stdout 原样泵进 logcat 的那一件；运行面退役后无 stdout 可泵。',
    retired: true,
  },
  {
    id: 'secret-mask', file: MAIN + 'platform/EngineSecretMask.kt',
    symbols: ['maskEngineSecrets'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: '只服务于"stdout 不被改写"这条口径；泵没了它也没有消费者（现读静态判据零命中）。',
    retired: true,
  },
  {
    id: 'host-token', file: MAIN + 'platform/HostToken.kt',
    symbols: ['HostToken', 'writeCopy', 'removeCopy'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: '回环令牌与它的盘上副本；🔴 现读静态判据**零命中**，只有 JVM 测试钉着 ⇒ 退役它时不会有 facet 红，必须靠 C2 与这份账点名。',
    retired: true,
  },
  {
    id: 'host-signing', file: MAIN + 'platform/HostSigning.kt',
    symbols: ['HostSigning', 'mintToken', 'signPayload'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: 'HMAC-SHA256 四件套请求头 + nonce + 时间窗；与引擎 host-security.js 两份实现同表对账。🔴 静态判据零命中（applySigning 只在 platform-purity 里被当纯层锚点提到）。',
    retired: true,
  },
  {
    id: 'engine-client', file: MAIN + 'platform/EngineClient.kt',
    symbols: ['EngineClient', 'EngineException'],
    disposition: 'retire-after-capabilities', closesIn: 'CT-1-f',
    reason: '回环 HTTP 传输层。🔴 它同时是六件保留功能的唯一供给通道 ⇒ **必须先给六件找到归宿再退役**，否则等于当场删掉六件用户点得到的东西。',
    retired: true,
  },
  {
    id: 'engine-client-extras', file: MAIN + 'platform/EngineClientExtras.kt',
    symbols: ['EngineClient.stream', 'StreamSink', 'StreamCall', 'LivenessDeclaration'],
    disposition: 'retire-after-capabilities', closesIn: 'CT-1-f',
    reason: '流式执行与心跳那一段（会话五件已在 CT-1-f 第 3 步拆到 `SessionApi.kt`，随运行面退役之前它们活过删除刀）；'
      + '同上，归宿未定之前不许退役。',
    retired: true,
  },
  {
    id: 'host-application-entry', file: MAIN + 'HostApplication.kt',
    symbols: ['class HostApplication', 'inBackground'],
    disposition: 'retire', closesIn: 'CT-1-f',
    reason: '退役的是那一行 `EngineSupervisor.bootstrap(this)`（批 CT-1-f 第 4 步已摘）；**类本身留着**——'
      + '`inBackground` 是"报告完成通知只在后台发"的唯一权威出处（ReportNotifier 消费，D-061 / DC-2），删整件会把那半一起带走。',
    lock: { file: MAIN + 'HostApplication.kt', needle: 'inBackground' },
    /* §2 明写的唯一例外：宿主**类**留着（Application 本身不能删），退役的只是那一行 bootstrap。
     * 所以"申报 retired 而件还在盘上"这条锁对这一格放行，改由上面那枚 lock 锚钉住它。 */
    keepFile: true,
    retired: true,
  },
  {
    id: 'engine-host-security', file: '../stepx/lib/host-security.js',
    symbols: ['verifyRequest', 'createNonceCache', 'signPayload'],
    disposition: 'keep-pc-fixture', closesIn: '不退役（PC 侧门禁夹具，2026-11-13 现读改判）',
    reason: '🔴 **现读否证了设计件 §2 那句「引擎侧同批删」**（2026-11-13 删除刀当天照出）：这一件是 **PC 侧门禁夹具**，'
      + '不是设备运行面。真删它 ⇒ `stepx/test/harness-server.js` 起不来（`Cannot find module ./lib/host-security`），'
      + 'checklist / capability-audit / console-check / auth-check / studio-login-check / diag-check / stream-check '
      + '**七道闸门同时异常终止**（不是判据红，是装配塌）。设计件 §7.4 明写「stepx 作为门禁与金标源的那部分留着」⇒ 它属保留侧。'
      + '设备侧那一半（`HostToken.kt` / `HostSigning.kt`）已真删，"验签没人签"在设备上不再成立（设备不再发请求）。'
      + '处置与 `host-application-entry` 同形：**文件留着、退役的是它在设备上的那一半用途**，由 lock 锚钉住它仍在场。',
    lock: { file: '../stepx/lib/host-security.js', needle: 'verifyRequest' },
    keepFile: true,
    retired: true,
  },
]

/* ---- 六件用户点得到的功能：供给锚 + 消费锚（min 由现读冻结）---- */
const CAPS = [
  {
    id: 'studio-login', name: 'Studio 登录七动作（发码 / 验证码登录 / 粘贴登录态 / 退出 / 开关后端 / 模型目录 / 实况）',
    blocker: '', disposition: 'kotlin-equivalent', closesIn: 'CT-1-b', status: 'closed',
    provider: { file: MAIN + 'platform/StudioApi.kt', needle: 'studioEnvelope(' },
    consumer: { file: MAIN + 'AppViewModel.kt', needle: 'studioStatus(' },
    reason: '批 CT-1-b 已把站点协议逐字搬进 Kotlin（platform/studio/ 四件）：七个扩展只换供给方不换契约，金标对账（studio-baseline）+ 漂移尺 + 接线尺各配变异。引擎 studio-login.js 与 /studio/* 路由留到 CT-1-f 统一退役。',
  },
  {
    id: 'studio-readiness', name: 'Studio 那一档就绪度（进程内模型通道的四个生产者之一）',
    blocker: '', disposition: 'kotlin-equivalent', closesIn: 'CT-1-b', status: 'closed',
    provider: { file: MAIN + 'AppViewModel.kt', needle: 'inProcessReady()' },
    consumer: { file: MAIN + 'platform/agent/ModelChannels.kt', needle: '还没有可用的登录态' },
    reason: '批 CT-1-b 起是真生产者：读本地会话文件（files/studio/session.json）里有没有一枚可用的 cookie。措辞同步改成"没有可用的登录态"——现在说"没登录"指的确实是本机没有登录态，不再是引擎侧那份。',
  },
  {
    id: 'session-crud', name: '会话六件（create / addMessage / list / rename / archive / delete）',
    blocker: '', disposition: 'kotlin-equivalent', closesIn: 'CT-1-c', status: 'closed',
    provider: { file: MAIN + 'platform/LocalServices.kt', needle: 'internal val sessionRepository' },
    consumer: { file: MAIN + 'AnalysisRunHost.kt', needle: 'localServices.createSession(' },
    reason: '批 CT-1-c 已把会话权威搬进本机（platform/session/ 四件 + 26 条金标）：引擎旧目录一次性迁入（复制不搬）、损坏隔离与 LRU 逐字照搬；六件只换供给方不换契约。引擎 /sessions 路由留到 CT-1-f 统一退役。🔴 消费锚现读 ≥2 是批 CT-1-d 起的基线：两条分析路径（Node / 进程内）各建一次会话，摘掉任一路都会让那一路的用户功能悄悄断供；「是哪一路」那一半由 run-identity 的逐路函数体锁钉。',
  },
  {
    id: 'followup-stream', name: '追问（流式）',
    blocker: '', disposition: 'kotlin-equivalent', closesIn: 'CT-1-f', status: 'closed',
    provider: { file: MAIN + 'platform/agent/StreamingFollowupClient.kt', needle: 'class StreamingFollowupClient' },
    consumer: { file: MAIN + 'AppViewModel.kt', needle: 'StreamingFollowupClient(clientFor(' },
    reason: '批 CT-1-d 先把**可达**那一半接进进程内那一路（AgentHost.followup → core askFollowup，原料走沙箱）。批 CT-1-f 前置段再把**逐字流式**那一半补齐，且现读推翻了 CT-1-d 写下的前提：core 的 chatStep 本来就走 client.streamChat(..., onToken)，只是追问那一路（Followup.kt:193/:751）调它时没传回调 ⇒ 缺的不是上游出口，而是本机这一侧谁来接 token。于是装一枚本机装饰器 StreamingFollowupClient 把增量接进 followupStreamText（先调上游回调再调本机 sink，不吞别人的消费方；chat/chatTools/取消原样委托 ⇒ token 账与停机语义零差异），只包追问那一路（分析那一路已有 bodyListener → ChapterStream，再包会双写）。落地仍以 ChatResult.text 为权威并清空流式正文。通道真不支持增量时上游默认实现把整段当一个 token 交出 ⇒ 界面一次亮完，那是实况不是缺陷。尺子 followup-stream-local + 四支变异各红自己那一处；JVM StreamingFollowupClientTest 5 条。🔴 不改上游一字节、不砍功能。设备读数（逐字亮 / 一次亮完的实况）归统一设备轮。',
  },
  {
    id: 'model-verify', name: '接入自证（model-verify）',
    blocker: '', disposition: 'kotlin-equivalent', closesIn: 'CT-1-e', status: 'closed',
    provider: { file: MAIN + 'platform/ModelVerifyCore.kt', needle: 'fun verifyAccess(' },
    consumer: { file: MAIN + 'AppViewModel.kt', needle: 'ModelVerifyCore.verifyAccess(' },
    reason: '批 CT-1-e 已把判定与文案搬进本机三件（ModelVerifyCore / ModelRoles / CredentialRedaction）：60 条**跑出来的**金标逐字对账（model-verify-parity + JVM ModelVerifyParityTest 共用一份期望）、57 段字面量漂移尺、5 支变异各红自己那一处。接入自证在进程内那一路不再依赖引擎，量的就是本机那条通道（此前量的是引擎 env，与 app 实跑路径不是一件事）。Node 那一路仍读引擎 /model-verify，随运行面一起在 CT-1-f 处置；装配层 ModelVerifyLocal 的措辞是本机自己的，有意不在漂移尺扫描面内。🔴 本机三档只有「主」有设定出处，另两档如实进 skipped——补齐那两档的设定面是另一条任务，不在本批偷偷加。',
  },
  {
    id: 'diagnostics-export', name: '诊断包导出',
    blocker: '', disposition: 'kotlin-equivalent', closesIn: 'CT-1-e', status: 'closed',
    provider: { file: MAIN + 'platform/DiagnosticsRedaction.kt', needle: 'fun redactText(' },
    consumer: { file: MAIN + 'AppViewModel.kt', needle: 'DiagnosticsLocal.export(' },
    reason: '批 CT-1-e 已把脱敏与成包搬进本机：DiagnosticsRedaction（六道形态 + 通用词表 + 具体值替换）与 DiagnosticsBundle（capText / 组装预算 / STORED-only zip 逐字节同形 / 保留策略），36 条**跑出来的**金标逐字对账（diagnostics-parity + JVM DiagnosticsParityTest 共用一份期望）、17 段字面量漂移尺、5 支变异各红自己那一处；JVM DiagnosticsBundleTest 9 条另管金标够不到的那一半（组装预算、redacted 由用了哪枚脱敏器决定、canary 真被抹掉、保留策略真删盘）。进程内那一路交本机真有的四条材料（README/manifest/config/logcat 尾巴），引擎独有的三条（health/calls/audit-tail）**逐条具名缺席**，不留空文件不拿别的顶位；logcat 只读本进程（--pid），读不到就写明原因，不降级成读全部日志。Node 那一路仍走引擎 /diagnostics，随运行面一起在 CT-1-f 处置。🔴 这一格与零泄漏四条的产物侧读数绑着：黑名单（数据集明文 / 会话文件 / 宿主令牌 / Key）一个字节都不进包，它们只作为脱敏输入。',
  },
  {
    id: 'ability-catalog', name: '能力目录（/search）',
    blocker: '', disposition: 'kotlin-equivalent', closesIn: 'CT-1-e', status: 'closed',
    provider: { file: MAIN + 'platform/agent/AgentHost.kt', needle: 'fun capabilities(): List<PluginCapability>' },
    consumer: { file: MAIN + 'AppViewModel.kt', needle: 'InProcessCatalog.of(' },
    reason: '批 CT-1-e 已给进程内那一路找到真源：现读 core 自己声明的能力面（AgentHost.capabilities() → StrAgentHost.capabilities() → 上游清单的 contributes），经纯层 InProcessCatalog 映射成 id/kind/description 三格——**不抄名单、不编中文名/落位/风险级**（那三格是引擎 publicShape 加的，core 不声明）。目录卡按来路分档说话：引擎那一路仍现拉 /search，进程内那一路念 core 的声明，空态各一句（把「core 声明为空」说成「引擎还没交回」就是假因）。副标题明写「声明不等于本机已接线」：core 声明五条缝而本仓今天只接了出报告与追问两条。尺子 ability-catalog-local + readonly-manifest（文案搬纯层后锚点同批跟上）+ 三支新变异；JVM InProcessCatalogTest 4 条含真读一次 core 声明。',
  },
]

/* ---- 现读取数，冻进账 ---- */
const surfaces = SURFACES.map((s) => {
  const abs = s.file.startsWith('../') ? join(ROOT, s.file.slice(3)) : join(AND, s.file)
  const onDisk = existsSync(abs)
  /* `retired: true` 是**删除当天人工填的那一格申报**（不手抄 JSON，账由这里生成）：
   * 两种漂移都当场红——没申报而件已不在盘上 ⇒ 账没跟上盘（原样抛）；申报了 retired 而件还在盘上 ⇒
   * 顺序倒了（先删件再生成账），不许让"改了旗号"抢在实物之前。两侧都不是静默绿。 */
  if (!onDisk && !s.retired) throw new Error(`退役件不在场：${s.file}（账还写 pending：先删件或把这一格申报成 retired，两条不许同时不动）`)
  if (onDisk && s.retired && !s.keepFile) throw new Error(`${s.id} 申报 retired 但 ${s.file} 还在盘上：删除刀先落件，再用 DI_APPLY=1 重生成账`)
  /* `keepFile: true` 那一格是 §2 明写的例外：宿主**类**留着（Application 本身不能删），
   * 退役的是那一行 `EngineSupervisor.bootstrap(this)`——件在盘上而申报 retired 是合规的，
   * 所以这条锁对它的判据换成"那一行还在不在"（同一格由 AppViewModel 侧的尺守着）。 */
  if (s.keepFile && s.retired && onDisk && s.lock && count(rd(join(AND, s.lock.file)), s.lock.needle) === 0) {
    /* lock 锚点随那一行删掉 ⇒ 命中 0：这一格的"退役已生效"就没人守了，先重指锚再翻状态 */
    throw new Error(`${s.id} 申报 retired 且 keepFile，但 lock 锚点「${s.lock.needle}」在这枚落点已命中 0 次：先把锚重指到还活着的持有者`)
  }
  const anchors = onDisk ? [s.file.split('/').pop(), ...s.symbols] : [s.file.split('/').pop()]
  let facets = facetsReferencing(anchors)
  let jvmTests = testsReferencing(anchors)
  let lock
  if (onDisk) {
    const body = rd(abs)
    const missing = s.symbols.filter((x) => !body.includes(x))
    if (missing.length) throw new Error(`${s.file} 里找不到符号：${missing.join(',')}（符号是编的还是文件漂了？先读盘）`)
    if (!facets.length && !jvmTests.length && !s.lock) throw new Error(`${s.id} 两侧都没有尺子，必须给一条 lock 让判据钉住它`)
    if (s.lock) {
      if (!existsSync(join(AND, s.lock.file))) throw new Error(`${s.id} 的 lock 落点不在盘上：${s.lock.file}（删除日要么摘掉这一格，要么把锚重指到活着的持有者）`)
      lock = { ...s.lock, min: count(rd(join(AND, s.lock.file)), s.lock.needle) }
      if (lock.min === 0) throw new Error(`${s.id} 的 lock 锚点命中 0 次`)
    }
  }
  return { ...s, facets, jvmTests, lock, status: s.retired ? 'retired' : 'pending' }
})

const capabilities = CAPS.map((c) => {
  const measure = (side) => {
    const abs = join(AND, side.file)
    if (!existsSync(abs)) throw new Error(`供给/消费件不在场：${side.file}`)
    const n = count(rd(abs), side.needle)
    if (n === 0) throw new Error(`${side.file} 里锚点「${side.needle}」命中 0 次——锚点是编的，先读盘`)
    return { ...side, min: n }
  }
  return { ...c, provider: measure(c.provider), consumer: measure(c.consumer), status: c.status || 'blocked' }
})

const ledger = {
  batch: 'CT-1-a',
  takenAt: '2026-11-11',
  updatedBy: 'CT-1-b（Studio 两条）+ CT-1-c（会话六件：session-crud 改判 kotlin-equivalent 并关闭，供给锚换成真实现）+ CT-1-d（进程内那路补上会话写侧：session-crud 消费锚现读从 1 涨到 2，engine-client-extras 多一条真引用 run-identity）+ CT-1-e（三件全部改判 kotlin-equivalent 并关闭：接入自证换本机判定核、能力目录现读 core 声明、诊断包搬脱敏与成包并按实况分档）+ CT-1-f 前置（追问逐字流式由本机装饰器补齐，followup-stream 关闭 ⇒ 七条保留功能全部 closed）',
  why: '拔运行面之前先把"谁在供这六件用户点得到的功能"与"哪些尺子引用了退役件"冻成账：退役面逐条答"这条锁现在锁谁"，引用了已退役符号的 facet 不许静默失效。facets / jvmTests / min 三类是生成时现数冻结的声称，判据每次重扫与账比。',
  facetCountAtTake: facetIds.length,
  jvmTestsScope: "只扫 android/app/src/test（Kotlin JVM 测试）；引擎侧 stepx/test 的覆盖不在这一列里，别把 0 读成两侧都没尺子",
  surfaces,
  capabilities,
}

const out = join(AND, 'engine-retirement.json')
const text = JSON.stringify(ledger, null, 2) + '\n'
if (process.env.DI_APPLY !== '1') {
  console.log('== dry：未落盘 ==')
  console.log(`surfaces=${surfaces.length} capabilities=${capabilities.length} facetCountAtTake=${facetIds.length}`)
  for (const s of surfaces) console.log(`  ${s.id}: facets=${s.facets.length} jvmTests=${s.jvmTests.length}`)
  for (const c of capabilities) console.log(`  ${c.id}: provider.min=${c.provider.min} consumer.min=${c.consumer.min}`)
  process.exit(0)
}
writeFileSync(out, text, 'utf8')
const back = JSON.parse(readFileSync(out, 'utf8'))
if (back.surfaces.length !== surfaces.length || back.capabilities.length !== capabilities.length) throw new Error('写后读回条数不符')
console.log(`== 已落盘 ${out}（surfaces=${back.surfaces.length} / capabilities=${back.capabilities.length}）==`)
