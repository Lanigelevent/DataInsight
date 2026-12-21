/* =============================================================================
 * stepx/test/evidence-state.js —— 采证三态（本机门禁共用的小模块）
 *
 * 为什么要有这一份（D5-T-165 / D5-T-090 / D7-T-OBS-1）：
 *   本地六道门禁都写成 `main().catch(e ⇒ process.exit(1))`，而 [4]/[5] 的变异与等效改写
 *   又把**任何抛出来的异常**记成一条判据失败（`assert(false, …没做成：${e.message})`）。
 *   于是两件事长得一模一样：
 *     · 判据真的判红了（产品/测试语义不符）——这是要人去修的事实；
 *     · 采证根本没发生（回环连不上、变异落空、夹具起不来、模块装不起来）——这不是事实，是**没测成**。
 *   第二次"复跑就绿"就把第一种和第二种混在同一个退出码里，永远分不开瞬断与真依赖缺陷
 *   ——这正是 T-165 与 CI 侧 run 77（T-090）归因一直写"未定"的原因：没有机器证据，只有人读日志。
 *
 * 这一份模块只做四件事，且都朝**更严**的方向（M3-C-038：只加判据、不放宽任何一条）：
 *   ⓪ 通道③（D7-T-FLAKE-1）：产品把"没连上"咽下去、只交回一个降级值时，判据拿到的是"值不符"
 *      而不是抛错——这一类既不落 ① 也不落 ②。判定住 `judgeLoopbackPremise()`，前提由
 *      夹具台账 + 门禁网络闸两处**当场观测**回答，判据文案只当第三把锁；三把锁缺一把都留红。
 *   ① 分类：把抛出来的错误分成 `unreachable`（连不上那一跳）与 `assembly`（跑不动：变异落空、
 *      模块装不起来、夹具起不来、写盘失败）；认不出原因的一律进 `assembly` 并带上原始消息与栈顶，
 *      绝不许冒充"判据红"，也绝不许冒充"unreachable"。
 *   ② 现场复检：错误消息里带着 `目标=host:port`（由 `lib/error-code.js` 的 transportDetail 交出来）
 *      时，立刻用一条**裸 TCP** 连接再打那个端口一次，记下 `port_now=listening|free`。
 *      这一步才是归因的分水岭：`free` ⇒ 那一刻监听者已经不在了（生命周期/串行竞态，T-165 假设①）；
 *      `listening` ⇒ 端口在、那一跳却没成（握手层瞬断或负载，假设②③）。凭日志文本永远分不开这两件事。
 *   ③ 退出码三态（C-040）：0＝全绿；1＝有判据真红；2＝没有真红但本轮有采证缺口 ⇒ **不作数**。
 *      2 是非零，任何按"非 0 即失败"读它的下游（gates.js、crlf-probe、CI）都照样拦得住；
 *      它只多Tell了一件事：这一轮什么都没证到，别把它读成"通过"，也别读成"产品有问题"。
 *
 * 不做的事：不重试、不改超时、不降门槛。抖动统计由一次性探针在外面数次数
 * （android/build/acct3-jitter-*.mjs），门禁本身每次只跑一遍——重试会把"撞上了"洗成"没撞上"。
 * ========================================================================== */
'use strict'

const net = require('node:net')

/* 网络层错误码：命中这些 ⇒ 那一跳没走通（采证没发生），不是语义不符。 */
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ENOTCONN', 'EPIPE', 'ETIMEDOUT',
  'EHOSTUNREACH', 'ENETUNREACH', 'ERR_STREAM_PREMATURE_CLOSE',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
])
/* 装配层错误码：夹具/文件/模块根本没起来 ⇒ 同样是"没测成"，但归因方向完全不同，必须分开记。 */
const ASSEMBLY_CODES = new Set([
  'EADDRINUSE', 'EACCES', 'EPERM', 'ENOENT', 'ENOTDIR', 'EMFILE', 'ENFILE', 'ERR_INVALID_ARG_TYPE',
])
/* 消息形状兜底：Node 与 undici 不一定把 code 交上来（`fetch failed` 是最常见的那一个）。 */
const UNREACHABLE_MSG = /(fetch failed|socket hang up|connect ECONN|read ECONN|write ECONN|premature close|target=|目标=)/i
const ASSEMBLY_MSG = /(变异落空|没有改动任何东西|Cannot find module|MODULE_NOT_FOUND|require\(\)|ENOENT|EISDIR|not a function|is not defined|ReferenceError|TypeError)/i

/** 取错误上的码：Node 放在 err.code，包装层可能放在 err.cause.code（EX-10 就是为这个立的案）。 */
function errorCodes(err) {
  const codes = []
  for (let cur = err, depth = 0; cur && depth < 4; depth += 1) {
    if (typeof cur !== 'object') break
    if (cur.code) codes.push(String(cur.code).toUpperCase())
    cur = cur.cause || cur.originalError || null
  }
  return codes
}

/**
 * 分类一个"harness 层抛出来"的错误。返回 'unreachable' | 'assembly'。
 * 顺序是刻意的：先认网络码（最具体），再认装配码，再看消息；都不认 ⇒ assembly（保守：
 * 说成"没测成"永远比说成"判据红"更接近事实，因为判据红要有判据真的跑过才行）。
 */
function classifyEvidenceError(err) {
  const codes = errorCodes(err)
  if (codes.some((c) => UNREACHABLE_CODES.has(c))) return 'unreachable'
  if (codes.some((c) => ASSEMBLY_CODES.has(c))) return 'assembly'
  const msg = errMessage(err)
  if (UNREACHABLE_MSG.test(msg)) return 'unreachable'
  if (ASSEMBLY_MSG.test(msg)) return 'assembly'
  return 'assembly'
}

function errMessage(err) {
  if (err === null || err === undefined) return String(err)
  if (typeof err === 'string') return err
  return String((err && err.message) || err)
}

/**
 * 取栈顶那一帧的**文件路径**（跳过本模块自己的帧）。用途见 isEvidenceFailure。
 * Node 的栈帧形如 `at foo (C:\path\file.js:1:2)` 或 `at C:\path\file.js:1:2`。
 */
function stackOriginFile(err) {
  const frames = String((err && err.stack) || '').split('\n').filter((l) => /^\s+at\s/.test(l))
  const selfFile = __filename.replace(/\\/g, '/').replace(/^file:\//, '/').replace(/^\/([A-Za-z]:)/, '$1')
  for (const line of frames) {
    const m = line.match(/\(([^()]+?):\d+:\d+\)\s*$/) || line.match(/at\s+([^()\s]+?):\d+:\d+\s*$/)
    if (!m) continue
    let file = m[1].replace(/^file:\/\/\/?/, '').replace(/\\/g, '/')
    if (!/^[A-Za-z]:\//.test(file) && !file.startsWith('/')) file = `/${file}`
    if (file.toLowerCase() === selfFile.toLowerCase()) continue
    if (file.startsWith('<')) continue
    return file
  }
  return ''
}

const HARNESS_PATH = /(^|\/)stepx\/test\//

/* ---------------------------------------------------------------------------
 * 通道③：产品把"没连上"咽下去、只交出一个降级值（D7-T-FLAKE-1）
 *
 * 前两通道都靠**抛出来的错误**做证据：① 带传输码 ⇒ unreachable；② 栈顶落在 stepx/test/
 * ⇒ assembly。可还有一类不抛——`lib/model-studio.js` 的 listModels 把网络错误折成
 * `source:'fallback'` + reason 交回来，`lib/agent-loop.js` 把通道异常折成
 * `stopReason:'chat-failed'` 交回来。判据拿到的是一条**值不符**，于是 2026-11-01 那两次
 * 环境抖动被写成"产品坏了"（`qa-crlf-1.txt` / 真实树第一次），复跑又绿——同族第三次。
 *
 * 所以这一道的证据**不能来自判据文案**（那等于用结论反推前提，D5-T-239 刚为此立过案），
 * 只能来自两处当场观测：
 *   · harness 自己的网络闸（`installLoopbackOnlyFetch` 那一层）：这一窗里有没有一次
 *     "打向回环但传输层失败"的尝试，失败的端口是哪个；
 *   · 夹具自己那侧的台账（`stubLedger`）：本窗建过哪几枚桩、各收到过几笔交换。
 * 判据文案只当第三把锁（产品自己承认没连上），归因不明时一律留红。
 * ------------------------------------------------------------------------- */

/* 与 UNREACHABLE_MSG 不是一条尺子：那条面向抛错消息，这条面向**被产品咽下去之后还留在值里的
 * 原话**——所以要认中文那句"连不上"、`transportDetail` 交出的 `目标=` / `cause=`，
 * 以及 agent-loop 把通道异常折成的那个停止原因。 */
const TRANSPORT_WORDING =
  /(连不上|fetch failed|socket hang up|premature close|目标=|cause=[A-Za-z_]+|ECONN[A-Z]*|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UND_ERR_[A-Z_]+|chat-failed)/i

function isTransportWording(text) {
  return TRANSPORT_WORDING.test(String(text || ''))
}

/* WS 那一跳专属的原话。为什么单列一把（D7-T-CHANNEL-1）：`lib/model-studio.js` 的 WS 客户端是
 * 自己用 node:http 升级手写的（不是 globalThis.WebSocket），所以门禁**包不到它**——
 * 批 U 那条"闸看到的失败目标必须是本窗的桩"在 WS 这一路根本没有读数。
 * 于是换成两条同样不来自被检值的证人：桩那侧「收到过 HTTP 却一笔握手都没收到」＋
 * 产品交出的必须是 **WebSocket 那一跳**的连接原话（只说"连不上"不算——那是 HTTP 一路的话，
 * 拿它给模型那一跳免检就是替真缺陷开路）。 */
const WS_TRANSPORT_WORDING =
  /(WebSocket|ws 握手|握手失败|upgrade|连不上 Step Studio WebSocket)/i

function isWebSocketWording(text) {
  return WS_TRANSPORT_WORDING.test(String(text || '')) && TRANSPORT_WORDING.test(String(text || ''))
}

/**
 * 三把锁**全合上**才算"前提不成立"（缺口），任何一把没合上就留红。
 * 每把锁都单独可证伪——把任意一把摘掉，固定输入里必有一格从红翻成缺口，探针当场就能看见
 * （这也是为什么这里不摆四道"看着更严"的判据：叠在一起互相遮蔽的锁，摘掉一把什么也不会变，
 * 那种判据只是装饰）。
 *
 * `need` 决定**哪一路是这一格的前提**（D7-T-CHANNEL-1）：
 *   · 'any'（默认，批 U 那一形）——整窗的回环都没走通 ⇒ 三把锁；
 *   · 'model-turn'——这一格要的是"模型那一跳过没过"，于是"HTTP 活着、WS 一笔都没到"也算前提不成立
 *     ⇒ 五把锁（多出来的两把专门堵"接线被拼错"与"通道整条坏了"这两种被洗白的路）。
 *     立它的原因是 2026-11-01 那次 `gates` 16/17（**D5-T-245**）：目录与项目请求都落到了桩上，
 *     死的是模型那一跳，而把两路**加总**成一个"收到过几笔"的读数在加总那一刻就丢了方向。
 *
 * @param items  场景交回来的"不符"条目（字符串数组，非空才会走到这里）
 * @param sight  { stubs: [{ port, http, ws, turns }], refused: [{ port, code }], globalTurns }
 *               `globalTurns` = **整轮至今**所有桩收到过的模型回合总数（判"局部 vs 全局"用）
 * @param need   'any' | 'model-turn'
 * @returns {verdict:'gap'|'red', why:string, target:null|{host,port}}
 */
function judgeLoopbackPremise(items, sight, need = 'any') {
  const list = Array.isArray(items) ? items.map(String) : [String(items)]
  const stubs = sight && Array.isArray(sight.stubs) ? sight.stubs : null
  const refused = sight && Array.isArray(sight.refused) ? sight.refused : null
  if (!stubs || !refused) {
    return { verdict: 'red', why: '夹具/网络闸的台账读不出来 ⇒ 不猜前提，判据照红', target: null }
  }
  const num = (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : 0)
  const sum = (key) => stubs.reduce((n, s) => n + num(s && s[key]), 0)
  const httpSum = sum('http')
  const wsSum = sum('ws')
  const turnSum = sum('turns')
  const stubPorts = new Set(stubs.map((s) => Number(s && s.port)))
  const mine = refused.find((r) => stubPorts.has(Number(r && r.port)))
  const firstStubPort = stubs.length ? Number(stubs[0].port) : null

  if (need === 'model-turn') {
    /* 锁①′：模型那一跳**确实没到过桩上**——握手数与回合数都是 0。
     * 只要桩接受过一次握手，后面交回的"值不符"就没法赖给环境（宁可留红，不可洗红）。 */
    if (wsSum > 0 || turnSum > 0) {
      return {
        verdict: 'red',
        why: `桩那侧收到过 ${wsSum} 次握手 / ${turnSum} 个模型回合：模型那一跳过完了，值不符就是产品缺陷`,
        target: mine ? { host: '127.0.0.1', port: Number(mine.port) } : (firstStubPort ? { host: '127.0.0.1', port: firstStubPort } : null),
      }
    }
    /* 锁②′：条目里若带得出 `目标=host:port`（"WS 连接失败"那条路上 `transportDetail` 会交出来），
     * 那个端口**必须是本窗某枚桩的端口**。这一把与 HTTP 那一路的锁①同形：客户端把 WS 地址拼错、
     * 指到别的端口，交回来的也是一句"连不上 WebSocket"——那是**接线缺陷**
     * （`real-model.js:147` 早就写过：把接线错误写成"连不上"就等于洗成一次没测成），
     * 拿它当环境抖动，就是这个新通道自己造出来的假绿。 */
    const named = list.map((t) => targetFromMessage(t)).find(Boolean)
    if (named && !stubPorts.has(Number(named.port))) {
      return {
        verdict: 'red',
        why: `条目点名的目标端口 ${named.port} 不是本窗任何一枚桩（本窗：${[...stubPorts].join('/') || '无'}）⇒ 那是地址被拼错，不是抖动`,
        target: null,
      }
    }
    /* 锁③′：形状必须"局部"而不是"全局"。`globalTurns` = **整轮至今**所有桩收到过的模型回合总数。
     * 一次都没有 ⇒ 不像"这一窗抖了一下"，像模型通道整条坏了（真缺陷）⇒ 留红。
     * 数不出来也按"读不出"处理：缺字段静默当 0 会让这把锁悄悄失效（D5-T-246 同族）。 */
    if (!Number.isInteger(Number(sight.globalTurns)) || Number(sight.globalTurns) < 0) {
      return { verdict: 'red', why: '整轮累计回合数读不出来 ⇒ 不猜形状，判据照红', target: null }
    }
    if (Number(sight.globalTurns) === 0) {
      return {
        verdict: 'red',
        why: `整轮从未有过一次模型握手/回合（globalTurns=0）⇒ 这不像局部抖动，像通道整条坏了，按产品缺陷处理`,
        target: firstStubPort ? { host: '127.0.0.1', port: firstStubPort } : null,
      }
    }
    /* 锁④′：还得证明"这一路为什么没到"。两种合法形状之一——
     *   (a) 整窗都没走通（闸看到打向本窗桩的失败，且连 HTTP 都没落进来）＝批 U 那一形；
     *   (b) HTTP 活着（桩收到过 ≥1 个请求 ⇒ 这台机器与这枚桩之间的回环本身是可达的）
     *       而 WS 一笔都没到 ⇒ 死的是那一跳，不是整条回环。 */
    const wholeWindowDead = !!mine && httpSum === 0
    const httpAliveButWsDead = httpSum >= 1
    if (!wholeWindowDead && !httpAliveButWsDead) {
      return {
        verdict: 'red',
        why: `模型回合为 0，但既不是"整窗没走通"（闸记失败 ${refused.length} 次、HTTP 收到 ${httpSum} 笔）也拿不出"HTTP 活着"的读数 ⇒ 归因不明，照红`,
        target: null,
      }
    }
    /* 锁⑤′：条目里必须是 **WebSocket 那一跳**的连接原话。
     * 只写着"连不上"的是 HTTP 一路的话，拿它给模型那一跳免检就是替真缺陷开路；
     * 而"客户端压根没去开 WS"那种真缺陷，交出的也不会是 WS 连接失败的原话。 */
    if (!list.some((t) => isWebSocketWording(t))) {
      return {
        verdict: 'red',
        why: `桩一笔握手都没收到，可条目里没有一句 WS 那一跳的连接原话（只有 HTTP 一路的"连不上"不算）⇒ 照红：${list[0].slice(0, 120)}`,
        target: null,
      }
    }
    return {
      verdict: 'gap',
      why: `模型那一跳没到过桩上（本窗 HTTP ${httpSum} 笔、握手 ${wsSum} 次、回合 ${turnSum} 个；整轮累计回合 ${Number(sight.globalTurns)} ⇒ 是这一窗局部没通，不是通道整条坏了${wholeWindowDead ? '；且整窗回环未通' : ''}）`,
      target: mine ? { host: '127.0.0.1', port: Number(mine.port) } : (firstStubPort ? { host: '127.0.0.1', port: firstStubPort } : null),
    }
  }

  /* 锁①：harness 的网络闸当场看到一次"打向回环但传输层失败"，**并且那个失败的目标端口是本窗
   * 某枚夹具桩的端口**。两件事并成一把是有意的（批 U 立的原样，理由与反向对照同见 D5-T-242）：
   *   · 只问"有没有失败"会放走"场景故意指向死端口"那种设计好的红（「红可归因」那格的裸 net
   *     sink、真模型回放档指的 7799），把它们洗成"没采到证"；
   *   · 只问"桩在不在"会放走"客户端一次请求都没发"那种真缺陷（接线错误最典型的形状）。
   * 窗内压根没建桩时（纯注入 fetch 的回放档），这个交集必为空 ⇒ 照红。 */
  if (!mine) {
    return {
      verdict: 'red',
      why: `这一窗没有"打向本窗夹具桩却连不上"的读数（桩 ${stubs.length} 枚／闸记失败 ${refused.length} 次：${refused.map((r) => r.port).join('/') || '无'}）⇒ 回环走通过、或压根没试过，值不符照红`,
      target: null,
    }
  }
  /* 锁②：这些桩**一笔交换都没收到**（HTTP 与 WS 两路各问一次再相加，见 sightSince）。
   * 只要桩收到过东西，回环就至少走通过一次，之后交回来的"值不符"就没法赖给环境。 */
  if (httpSum + wsSum > 0) {
    return {
      verdict: 'red',
      why: `夹具那一侧收到了 ${httpSum} 笔 HTTP / ${wsSum} 次握手（桩 ${stubs.length} 枚）：回环走通过，值不符就是产品缺陷`,
      target: { host: '127.0.0.1', port: Number(mine.port) },
    }
  }
  /* 锁③：产品自己在不符条目里说了"连不上"这一类。归因不明时留红——
   * 把"说不清"折成"环境抖了一下"，正是 D5-T-165 立案要避免的那种洗白。 */
  if (!list.some((t) => isTransportWording(t))) {
    return {
      verdict: 'red',
      why: `桩这一笔都没收到，可不符条目里没有一句产品自己说的"通道没成"⇒ 归因不明，留红：${list[0].slice(0, 120)}`,
      target: null,
    }
  }
  return {
    verdict: 'gap',
    why: `回环那一跳没走通（网络闸记到 ${refused.length} 次失败，目标端口 ${mine.port} 是本窗的桩，桩收到 0 笔）`,
    target: { host: '127.0.0.1', port: Number(mine.port) },
  }
}

/**
 * 这一抛到底是"产品不认"还是"这轮没采到证"？两问一起答：
 * ① 有传输码 / 传输文案 ⇒ unreachable（连不上，没采到证）；
 * ② 栈顶落在 stepx/test/ 里（夹具、变异器、门禁自己）⇒ assembly（跑不动，没采到证）；
 * ③ 其余 ⇒ 不是采证失败：那是产品代码自己抛的，判据该照红就照红。
 * 第 ② 条是本批补的：夹具一挂，原先七组列角色场景会把同一句"夹具起不来"当成
 * 「场景抛错 ⇒ 语义不符」交回，于是"没测成"被写成七条判据红（隔离对照 acct3-control-assembly 抓到）。
 */
function isEvidenceFailure(err) {
  if (classifyEvidenceError(err) === 'unreachable') return true
  const file = stackOriginFile(err)
  return !!file && HARNESS_PATH.test(file)
}

/** 从错误消息里把 transportDetail 交的 `目标=host:port` 抠出来（含 IPv6 的 [::1]:port 形状）。 */
function targetFromMessage(msg) {
  const m = /目标=?\s*([0-9a-fA-F:.]+|\[[0-9a-fA-F:.]+\]):(\d{1,5})/.exec(String(msg || ''))
  if (!m) return null
  return { host: m[1].replace(/^\[|\]$/g, ''), port: Number(m[2]) }
}

/**
 * 现场再打一次那个端口。只回答"此刻有没有人在听"，不做任何判断，也不重试业务请求。
 * 250ms 上限：这一下是在红已经发生之后补的读数，不该把门禁拖慢。
 */
function probePortNow(host, port, ms = 250) {
  return new Promise((resolve) => {
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
      resolve('unknown')
      return
    }
    let settled = false
    const socket = net.connect({ host, port })
    const done = (value) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(ms, () => done('unknown'))
    socket.once('connect', () => done('listening'))
    socket.once('error', (e) => done(String(e && e.code).toUpperCase() === 'ECONNREFUSED' ? 'free' : 'unknown'))
    socket.once('close', () => done('unknown'))
  })
}

/** 缺口行那两格归因读数（现场复检的证据）：读不出目标就**留空**，绝不猜端口。
 *  抛错那一通道（record）与降级值那一通道（recordPremise）共用这一份格式——
 *  同一种缺口长两副样子，读日志的人就得重新学一遍"该看哪一格"（D7-T-FLAKE-1）。 */
function gapAttribution(target, portNow) {
  return [
    target ? `｜目标=${target.host}:${target.port}` : '',
    portNow === 'n/a' ? '' : `｜端口此刻=${portNow}`,
  ].filter(Boolean).join(' ')
}

/**
 * 建一本采证缺口账。record 是 async（要现场复检端口），调用点都在 async 函数里。
 * 每条缺口打印一次，形如：
 *   ⚠ 采证缺口[unreachable] [5] 等效改写「configProblem 改成 String 包裹（同语义）」
 *     ——连不上 Step Studio（fetch failed；目标=127.0.0.1:6665）｜端口此刻=free｜码=ECONNREFUSED
 */
function createEvidenceLedger(label) {
  const gaps = []
  return {
    label,
    async record(where, err) {
      const kind = classifyEvidenceError(err)
      const msg = errMessage(err)
      const codes = errorCodes(err)
      const target = targetFromMessage(msg)
      const portNow = kind === 'unreachable' && target ? await probePortNow(target.host, target.port) : 'n/a'
      const top = String((err && err.stack) || '').split('\n').slice(1, 2).join('').trim()
      const gap = { kind, where, message: msg, codes, target, portNow, stackTop: top }
      gaps.push(gap)
      const bits = [
        `⚠ 采证缺口[${kind}] ${label} · ${where}`,
        `——${msg.slice(0, 220)}`,
        codes.length ? `｜码=${codes.join('/')}` : '',
        gapAttribution(target, portNow),
      ].filter(Boolean)
      console.log(`  ${bits.join(' ')}`)
      if (top) console.log(`      栈顶：${top.slice(0, 160)}`)
      return gap
    },
    /** 通道③的缺口：没有抛错，前提由夹具台账与网络闸回答（D7-T-FLAKE-1）。
     * 打印形状与 record() 逐字对齐（`采证缺口[类别] 台账名 · 位置 ——原因｜目标=…｜端口此刻=…`），
     * 因为下游读的就是这一行；多出来的那半句"（通道③）"是**这一条为什么没有栈**的说明。 */
    async recordPremise(where, premise, items) {
      const msg = `前提不成立（通道③·降级值，没有抛错）：${premise.why}`
      const target = premise.target || null
      const portNow = target ? await probePortNow(target.host, target.port) : 'n/a'
      const first = (Array.isArray(items) ? items : [items]).map(String)[0] || ''
      const gap = {
        kind: 'unreachable',
        where,
        message: msg,
        codes: [],
        target,
        portNow,
        stackTop: '',
        premise: true,
        items: (Array.isArray(items) ? items : [items]).length,
      }
      gaps.push(gap)
      const bits = [
        `⚠ 采证缺口[unreachable] ${label} · ${where}`,
        `——${msg.slice(0, 220)}`,
        gapAttribution(target, portNow),
        `｜条目 ${gap.items} 条（首条：${first.slice(0, 90)}）`,
      ].filter(Boolean)
      console.log(`  ${bits.join(' ')}`)
      return gap
    },
    get count() {
      return gaps.length
    },    byKind(kind) {
      return gaps.filter((g) => g.kind === kind)
    },
    /** 把缺口按类别收成一行可引用的读数，供产物里"这一轮撞了几次、撞在哪一类"。 */
    tally() {
      const unreachable = gaps.filter((g) => g.kind === 'unreachable')
      return {
        total: gaps.length,
        unreachable: unreachable.length,
        assembly: gaps.length - unreachable.length,
        listening: unreachable.filter((g) => g.portNow === 'listening').length,
        free: unreachable.filter((g) => g.portNow === 'free').length,
        unknown: unreachable.filter((g) => !['listening', 'free'].includes(g.portNow)).length,
      }
    },
    /** 末行用的标记：一次跑动交一组机器可比的字段。 */
    markers() {
      const t = this.tally()
      return {
        [`evidence_gaps_${label}`]: t.total,
        [`evidence_unreachable_${label}`]: t.unreachable,
        [`evidence_assembly_${label}`]: t.assembly,
        [`evidence_port_listening_${label}`]: t.listening,
        [`evidence_port_free_${label}`]: t.free,
      }
    },
  }
}

/**
 * 三态退出码：真红优先于"不作数"（一条判据红都不许被一堆缺口洗掉）。
 * 用法：process.exit(exitCodeTrio(failures, ledger))
 */
function exitCodeTrio(failures, ledger) {
  if (failures > 0) return 1
  if (ledger && ledger.count > 0) return 2
  return 0
}

/** 末行汇总的可读结论（缺口存在时绝口不提"通过"，也不打 ✅）。 */
function verdictLine(okLabel, checks, failures, ledger) {
  const gaps = ledger ? ledger.count : 0
  if (failures > 0) return `❌ ${okLabel}：${checks} 条判据，${failures} 条失败${gaps ? `，另有 ${gaps} 条采证缺口` : ''}`
  if (gaps > 0) return `⚠ ${okLabel}：${checks} 条判据，0 条失败，${gaps} 条采证缺口 ⇒ 本轮不作数（不是通过，也不是产品缺陷）`
  return `✅ ${okLabel}：${checks} 条判据，0 条失败，0 条采证缺口`
}

module.exports = {
  UNREACHABLE_CODES,
  ASSEMBLY_CODES,
  TRANSPORT_WORDING,
  errorCodes,
  classifyEvidenceError,
  stackOriginFile,
  isEvidenceFailure,
  errMessage,
  isTransportWording,
  isWebSocketWording,
  judgeLoopbackPremise,
  targetFromMessage,
  probePortNow,
  createEvidenceLedger,
  exitCodeTrio,
  verdictLine,
}
