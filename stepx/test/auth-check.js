/* =============================================================================
 * stepx/test/auth-check.js —— 设备内回环的鉴权与审计（第八道门禁，D3-D-042）
 *
 * 守的是这句话：**「本地回环不等于安全」**（StepBridge README）——Android 上
 * 127.0.0.1 对同设备所有应用可达，/exec 免鉴权时任何一个应用都能删用户的数据集。
 *
 * 六节判据，每节都可独立复跑：
 *   [1] **规范串的外部尺子**：ts + "\n" + nonce + "\n" + body 的逐行期望（样本表与
 *       安卓端共用一份，Node↔Kotlin 跨运行时对账靠它）；
 *   [2] **拒绝表的外部尺子**：无令牌 / 错令牌 / 缺 ts / 坏 ts / 越窗 / 缺 nonce /
 *       坏 nonce 形态 / 重放 / 缺签 / 坏签，每行手写给哪个 reason，不从实现推导；
 *   [3] **尺子自检**：把判据换成"永远放行"与"永远拒绝"两个笨判据，两者都必须被
 *       这张表判红——否则表可能是一张空证书；
 *   [4] **变异**：方向① 三条**行为**变异（去换行 / 窗口改无穷 / 去掉 nonce 去重）
 *       必须变红，一条**写法锚点**变异（摘掉 timingSafeEqual）必须由锚点抓住，
 *       方向② 两条**语义等效**改写不得变红；落不到源码上的变异等于没做变异；
 *   [5] **真 HTTP 端到端 + 审计真落盘**：off / token / sign 三种模式下打到我自己
 *       起的那个进程，并且**去临时目录问文件在不在**——不信返回值（persist-check
 *       变异 B 的同一纪律），同时钉住"错误串与审计行都不含令牌与请求体"；
 *   [6] **行尾归一化的牙齿**（M3-C-022 / D5-T-128）：lib 源码读取只许走 readSource
 *       单入口，且用"把当前源码逐行换成 CRLF"模拟新克隆的整树工作树，现场证明
 *       跨行锚点**原文落空、归一化命中**——本机是 LF 也跑得到这一条。
 *
 * 回归护栏：本文件不改任何既有判据；off 模式下的三个端点行为必须与加鉴权前逐字相同
 * （[5] 的第一组就是这条）。
 *
 * 用法：node stepx/test/auth-check.js
 * 退出码：全部通过 0；任一失败 1。
 * ========================================================================== */
'use strict'

require('./tmp-store')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { ensureServer } = require('./harness-server')
const { dir: TMP_DIR } = require('./tmp-store')
const sec = require('../lib/host-security')

let failures = 0
let checks = 0
function assert(cond, detail) {
  checks += 1
  if (cond) return true
  failures += 1
  console.log(`  ✗ ${detail}`)
  return false
}
function ok(cond, detail) {
  checks += 1
  if (cond) {
    console.log(`  ✓ ${detail}`)
    return true
  }
  failures += 1
  console.log(`  ✗ ${detail}`)
  return false
}

const TOKEN = 'f0'.repeat(24)
const SAMPLES_PATH = path.join(__dirname, '..', '..', 'android', 'app', 'src', 'test', 'resources', 'signing-samples.json')
const REPO_AUDIT_DIR = path.join(__dirname, '..', '.data', 'audit')

/* D3-D-021「跑门禁不留痕」的判据口径（方案 D2）：历史残留不算，**本轮**不得新增/改动。
 * 快照只认文件内容哈希（名字 + sha256），目录不存在记空表；比对结果必须能点名三向变化。 */
function snapshotDir(dir) {
  const out = {}
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []
  for (const name of names) {
    const p = path.join(dir, name)
    try {
      const st = fs.statSync(p)
      if (!st.isFile()) continue
      out[name] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
    } catch {
      out[name] = 'UNREADABLE'
    }
  }
  return out
}
function traceDelta(before, after) {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
  const changed = []
  for (const name of names) {
    if (!(name in before)) changed.push(`新增 ${name}`)
    else if (!(name in after)) changed.push(`删除 ${name}`)
    else if (before[name] !== after[name]) changed.push(`改动 ${name}`)
  }
  return changed
}

/* ---------------------------------------------------------------- 变异工具 */
/* 变异只发生在内存与临时目录里，仓库源码一字不动（照 persist-check 变异 B 的做法）。
 *
 * 源码锚点必须在**读取处**归一化行尾（M3-C-022 / D5-T-128）：本仓 `core.autocrlf=true`
 * 且无 .gitattributes，新克隆的工作树是整树 CRLF。单行锚点不怕，**跨行**锚点会静默落空，
 * 而"落空的变异等于没做变异"（本门禁连"落空即抛"都当成判据，更不能让它静默）。
 * 归一化只放宽行尾这一件与判据无关的事，不放宽任何判据，也不把跨行锚点拆成单行——
 * 那是 M3-C-022 明令禁止的绕法。两个入口各有唯一用途：readSource 供锚点与静态判据，
 * readRawSource 只为 [6] 那条"模拟整树 CRLF 工作树"的行为判据服务。
 * helper 之外不许再出现裸的 lib 源码读取（判据见 [6]）。 */
const SOURCE_FILE = path.join(__dirname, '..', 'lib', 'host-security.js')
function normalizeEol(text) {
  return String(text).replace(/\r\n/g, '\n')
}
function readSource() {
  return normalizeEol(fs.readFileSync(SOURCE_FILE, 'utf8'))
}
function readRawSource() {
  return fs.readFileSync(SOURCE_FILE, 'utf8')
}

const SOURCE = readSource()
function withMutation(from, to) {
  if (from === to) throw new Error('变异没有改动任何东西：这是自欺，不是对照')
  if (!SOURCE.includes(from)) throw new Error(`变异落空（找不到目标片段）：${from.slice(0, 48)}…——改不动的变异等于没做变异（C-023 空证书）`)
  const file = path.join(TMP_DIR, `host-security-mutated-${Math.random().toString(36).slice(2)}.js`)
  fs.writeFileSync(file, SOURCE.replace(from, to))
  delete require.cache[file]
  return { module: require(file), file }
}
function releaseMutation(m) {
  try { fs.rmSync(m.file, { force: true }) } catch { /* 临时文件由 tmp-store 收尾 */ }
}

/* ---------------------------------------------------- [1] 规范串的外部尺子 */
function rulerPayload(impl) {
  const doc = JSON.parse(fs.readFileSync(SAMPLES_PATH, 'utf8'))
  const rows = doc.samples
  const bad = []
  /* 已知答案向量（KAT）：签名值由表里钉死，不是本端算出来的。它才是跨运行时的真凭据——
   * 两端格式一致但都算错，样本表的 payload 对账会一起绿；而 KAT 只认这一个值。 */
  for (const v of (doc.vectors || [])) {
    if (impl.signPayload(v.token, v.ts, v.nonce, v.body) !== v.sig) bad.push(`KAT「${v.name}」签名不等于钉死的期望值`)
  }
  for (const s of rows) {
    const got = impl.signaturePayload(s.ts, s.nonce, s.body)
    if (got !== s.payload) bad.push(`${s.name}：期望三段拼接、实际 ${JSON.stringify(got.slice(0, 40))}`)
    const sig = impl.signPayload(s.token, s.ts, s.nonce, s.body)
    if (!/^[0-9a-f]{64}$/.test(sig)) bad.push(`${s.name}：签名不是 64 位小写十六进制`)
    if (sig !== impl.signPayload(s.token, s.ts, s.nonce, s.body)) bad.push(`${s.name}：同一输入两次签名不一致（HMAC 不确定）`)
    /* 换 token 与改 body 一个字符都必须换签名（否则签名根本没参与计算） */
    if (sig === impl.signPayload('0'.repeat(48), s.ts, s.nonce, s.body)) bad.push(`${s.name}：换令牌签名不变`)
    if (impl.signPayload(s.token, s.ts, s.nonce, `${s.body}x`) === sig) bad.push(`${s.name}：请求体多一个字符签名不变`)
  }
  return bad
}

/* ------------------------------------------------- [2] 拒绝表的外部尺子 */
function headersFor(impl, over = {}) {
  const ts = String(over.ts ?? Date.now())
  const nonce = 'nonce' in over ? over.nonce : 'a1b2c3d4'
  const body = over.body ?? '{}'
  const h = {}
  if (over.authorization !== null) h.authorization = over.authorization ?? `Bearer ${TOKEN}`
  if (over.ts !== 'missing' && ts !== undefined) h['x-ts'] = ts
  if (nonce !== null) h['x-nonce'] = nonce
  if (over.sig !== null) h['x-sig'] = over.sig ?? impl.signPayload(TOKEN, ts, nonce, body)
  return { headers: h, body }
}
function callVerifier(impl, mode, headers, body, extra = {}) {
  return impl.verifyRequest({
    mode,
    headers,
    rawBody: body ?? '{}',
    token: extra.token ?? TOKEN,
    nowMs: extra.nowMs ?? Date.now(),
    nonces: extra.nonces,
    windowMs: extra.windowMs,
  })
}
/* 每行：[中文期望, 构造输入, 期望 ok, 期望 reason]。手写的期望，不是实现的镜像。 */
function rulerRefusals(impl) {
  const bad = []
  const fresh = () => impl.createNonceCache()
  const cases = []
  const mk = (name, over, expectOk, expectReason, mode = 'sign', extra = {}) => cases.push({ name, over, expectOk, expectReason, mode, extra })

  mk('off 模式不拦任何请求', { authorization: null }, true, undefined, 'off')
  mk('token 模式：带对令牌即过', {}, true, undefined, 'token')
  mk('token 模式：缺 Authorization 拒', { authorization: null }, false, 'no-authorization', 'token')
  mk('sign 模式：全对即过', {}, true)
  mk('缺 Authorization 头', { authorization: null }, false, 'no-authorization')
  mk('令牌不对', { authorization: 'Bearer nope' }, false, 'bad-token')
  mk('缺 X-Ts', { ts: 'missing' }, false, 'no-ts')
  mk('X-Ts 不是数字', { ts: 'abc' }, false, 'bad-ts')
  mk('X-Ts 超前 90 秒', { ts: String(Date.now() + 90000) }, false, 'stale-ts')
  mk('X-Ts 落后 90 秒', { ts: String(Date.now() - 90000) }, false, 'stale-ts')
  mk('缺 X-Nonce', { nonce: null }, false, 'no-nonce')
  mk('X-Nonce 形态不对（太短）', { nonce: 'abc' }, false, 'no-nonce')
  mk('缺 X-Sig', { sig: null }, false, 'no-sig')
  mk('X-Sig 被改一字节', { sig: () => '0'.repeat(64) }, false, 'bad-signature')
  cases.push({
    name: '同一 nonce 用第二次（重放）',
    replay: true,
    expectOk: false,
    expectReason: 'replayed',
    mode: 'sign',
  })
  mk('服务端没令牌时不放行', {}, false, 'server-token-missing', 'sign', { token: '' })
  mk('请求体不同即签名不同（签在原始文本上）', { body: '{"method":"insight_delete_dataset","params":{"datasetId":"ds_000000000000","confirm":true}}', sig: () => 'deadbeef'.padEnd(64, '0') }, false, 'bad-signature')

  for (const c of cases) {
    let over = c.over || {}
    if (typeof over.sig === 'function') over = { ...over, sig: over.sig() }
    const built = headersFor(impl, over)
    const nonces = c.replay ? fresh() : fresh()
    /* c.extra 必须透传：'服务端没令牌' 那一行靠 extra.token='' 才成立，漏传就变成
     * "尺子自己没对齐"——而它报出来的红长得像实现的错，最难查的那种。 */
    const probe = { nonces, ...(c.extra || {}) }
    let first = null
    if (c.replay) {
      first = callVerifier(impl, c.mode, built.headers, built.body, probe)
      if (!first.ok) {
        bad.push(`${c.name}：第一次本应通过，实际 ${first.reason}`)
        continue
      }
    }
    const verdict = callVerifier(impl, c.mode, built.headers, built.body, probe)
    if (verdict.ok !== c.expectOk) bad.push(`${c.name}：期望 ok=${c.expectOk}、实际 ok=${verdict.ok}（reason=${verdict.reason ?? '—'}）`)
    if (!verdict.ok && verdict.reason !== c.expectReason) bad.push(`${c.name}：期望拒于 ${c.expectReason}、实际 ${verdict.reason}`)
    if (!verdict.ok && verdict.code !== 'unauthorized') bad.push(`${c.name}：拒绝必须带 code=unauthorized，实际 ${verdict.code}`)
  }
  return bad
}

/** 拒绝表跑在实现上，返回不符清单（空清单 = 实现与尺子一致）。 */
function rulerAll(impl) {
  return [...rulerPayload(impl), ...rulerRefusals(impl)]
}

async function main() {
  const repoAuditBefore = snapshotDir(REPO_AUDIT_DIR)

  /* ---------------------------------------------------- [1] 规范串 */
  console.log('[1] 规范串的外部尺子（跨运行时样本表）')
  const samplesRaw = fs.readFileSync(SAMPLES_PATH, 'utf8')
  const samples = JSON.parse(samplesRaw).samples
  ok(Array.isArray(samples) && samples.length >= 20, `样本表存在且有 ${Array.isArray(samples) ? samples.length : 0} 行（≥20 才算覆盖）`)
  const payloadBad = rulerPayload(sec)
  ok(payloadBad.length === 0, payloadBad.length === 0 ? `${samples.length} 行样本的规范串、签名形态与"改一处即变"全部符合` : `规范串不符：${payloadBad.slice(0, 3).join('；')}`)
  // 表自己也要被验一遍：期望串确实带两个换行（写成一行的表挡不住任何错位）
  const oneRow = samples[1]
  const wrongJoin = `${oneRow.ts}${oneRow.nonce}${oneRow.body}`
  ok(oneRow.payload === `${oneRow.ts}\n${oneRow.nonce}\n${oneRow.body}` && wrongJoin !== oneRow.payload,
    `样本表的期望串确实是三段带换行（少换行的错写法不等于它）`)

  /* ---------------------------------------------------- [2] 拒绝表 */
  console.log('\n[2] 拒绝与放行表的外部尺子')
  const refusalBad = rulerRefusals(sec)
  ok(refusalBad.length === 0, refusalBad.length === 0 ? '十五类拒绝条件 + 三档模式逐行符合' : `拒绝表不符：${refusalBad.slice(0, 4).join('；')}`)

  /* ---------------------------------------------------- [3] 尺子自检 */
  console.log('\n[3] 尺子自检（笨判据必须被判红，否则表是空证书）')
  const alwaysPass = { ...sec, verifyRequest: () => ({ ok: true }), signaturePayload: sec.signaturePayload, signPayload: sec.signPayload, createNonceCache: sec.createNonceCache }
  const alwaysFail = { ...sec, verifyRequest: () => ({ ok: false, code: 'unauthorized', reason: 'dumb' }), signaturePayload: sec.signaturePayload, signPayload: sec.signPayload, createNonceCache: sec.createNonceCache }
  const passViolations = rulerRefusals(alwaysPass).length
  const failViolations = rulerRefusals(alwaysFail).length
  ok(passViolations >= 10, `永远放行的笨判据被这张表报出 ${passViolations} 处不符（≥10 才算它真的有牙）`)
  ok(failViolations >= 5, `永远拒绝的笨判据被这张表报出 ${failViolations} 处不符（≥5 才算它不误判放行条件）`)

  /* ---------------------------------------------------- [4] 变异 */
  console.log('\n[4] 双向变异（方向① 必红 / 方向② 等效不得红）')
  const mutations = [
    { name: '去掉规范串里的换行', from: 'return `${ts}\\n${nonce}\\n${rawBody}`;', to: 'return `${ts}${nonce}${rawBody}`;' },
    { name: '时间窗改成无穷（永不判过期）', from: 'Math.abs(nowMs - ts) > windowMs', to: 'Math.abs(nowMs - ts) > Infinity' },
    { name: '去掉 nonce 去重（重放不再被拒）', from: 'if (nonces && nonces.has(nonce))', to: 'if (false && nonces.has(nonce))' },
  ]
  for (const m of mutations) {
    let mut = null
    try {
      mut = withMutation(m.from, m.to)
      const violations = rulerAll(mut.module)
      ok(violations.length > 0, `方向① 变异「${m.name}」被尺子报出 ${violations.length} 处不符`)
    } catch (e) {
      ok(false, `变异「${m.name}」没做成：${e.message}`)
    } finally {
      if (mut) releaseMutation(mut)
    }
  }
  // 写法锚点：timingSafeEqual 换成 === 在**行为上不可见**（比较结果一样），
  // 所以它不能靠行为尺子，只能靠锚点判据——这正是 console-check 锚点的用途。
  ok(SOURCE.includes('crypto.timingSafeEqual'), '写法锚点在位：令牌与签名比较走 crypto.timingSafeEqual（不是 ===）')
  const anchorDetector = (src) => !src.includes('crypto.timingSafeEqual')
  const mutatedAnchor = SOURCE.replace('return crypto.timingSafeEqual(left, right);', 'return String(a) === String(b);')
  ok(!anchorDetector(SOURCE) && anchorDetector(mutatedAnchor), '锚点检测器自证：摘掉 timingSafeEqual 的源码必须被它判为缺失')

  const equivalents = [
    { name: 'Buffer.from 冗余往返', from: "const left = Buffer.from(String(a), 'utf8');", to: "const left = Buffer.from(String(a).toString(), 'utf8');" },
    { name: '比较式改写成同义写法', from: 'Math.abs(nowMs - ts) > windowMs', to: 'windowMs < Math.abs(nowMs - ts)' },
  ]
  for (const m of equivalents) {
    let mut = null
    try {
      mut = withMutation(m.from, m.to)
      const violations = rulerAll(mut.module)
      ok(violations.length === 0, `方向② 等效改写「${m.name}」不误伤${violations.length === 0 ? '' : `（报出 ${violations.length} 处：${violations[0]}）`}`)
    } catch (e) {
      ok(false, `等效改写「${m.name}」没做成：${e.message}`)
    } finally {
      if (mut) releaseMutation(mut)
    }
  }
  // 变异落空必须抛错（不是静默通过）
  let threw = false
  try { withMutation('这一行不存在于源码中-xyz', 'y') } catch { threw = true }
  ok(threw, '变异落空即抛错：找不到目标片段的变异不会假装通过')

  /* ---------------------------------------------------- [5] 真 HTTP 端到端 */
  console.log('\n[5] 真 HTTP 端到端（off / token / sign 三档，各自起我自己的进程）')
  const body = JSON.stringify({ method: 'insight_list_datasets', params: {} })
  const post = (base, path, headers = {}, raw = body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: raw }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }))
  const postChunks = (base, pathname, chunks, gapMs = 0) => new Promise((resolve, reject) => {
    const req = http.request(new URL(pathname, base), { method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      const bufs = []
      res.on('data', (c) => bufs.push(c))
      res.on('end', () => {
        const text = Buffer.concat(bufs).toString('utf8')
        let json = null
        try { json = JSON.parse(text) } catch { /* 400 文本不是 JSON 也允许 */ }
        resolve({ status: res.statusCode, json })
      })
    })
    req.on('error', reject)
    let i = 0
    const writeNext = () => {
      if (i >= chunks.length) return req.end()
      req.write(chunks[i++])
      if (i < chunks.length) setTimeout(writeNext, gapMs)
      else req.end()
    }
    writeNext()
  })

  // off：回归护栏——不读请求头，行为必须与加鉴权前一致
  const off = await ensureServer({ env: { STEPX_HOST_TOKEN: 'off' } })
  try {
    const s = await post(off.base, '/search', {}, '{}')
    const e = await post(off.base, '/exec', {}, body)
    const h = await fetch(`${off.base}/health`).then((r) => r.json())
    ok(s.status === 200 && e.json?.ok === true, `off 档：无令牌也能 search(${s.status}) 与 exec(ok=${e.json?.ok}) —— 与加鉴权前逐字相同`)
    ok(h.result.hostAuth.mode === 'off' && h.result.hostAuth.required === false, `off 档：/health 如实说"没开鉴权"（${JSON.stringify(h.result.hostAuth)}）`)
    ok(!JSON.stringify(h).includes(TOKEN), 'off 档：/health 不含任何令牌内容')

    // 异常输入必须只拒绝这条请求，不能杀死整个宿主进程。
    for (const raw of ['null', '[]', '"x"']) {
      const bad = await post(off.base, '/search', {}, raw)
      ok(bad.status === 400 && bad.json?.code === 'invalid_params', `JSON ${raw}：400 + invalid_params，不 crash`)
    }
    const badQuery = await post(off.base, '/search', {}, JSON.stringify({ query: { toString: null } }))
    ok(badQuery.status === 400 && badQuery.json?.code === 'invalid_params', '非字符串 query：400 + invalid_params，不落到 500')
    const badUrl = await fetch(`${off.base}/console/%E0%A4%A`)
    ok(badUrl.status === 400, `畸形 console URL：${badUrl.status}，不 crash`)
    const aliveAfterBad = await fetch(`${off.base}/health`).then((r) => r.json())
    ok(aliveAfterBad.ok === true && aliveAfterBad.result.pid === off.pid, '异常输入后 /health 仍由同一个进程应答')

    // 中文字符跨 TCP chunk 时必须按完整 UTF-8 字节序列解码，不能变成 U+FFFD。
    const utf8 = Buffer.from(JSON.stringify({ query: '中文' }), 'utf8')
    const cut = utf8.indexOf(Buffer.from('中')) + 1
    const split = await postChunks(off.base, '/search', [utf8.subarray(0, cut), utf8.subarray(cut)], 25)
    ok(split.status === 200 && split.json?.ok === true, 'UTF-8 字符跨 chunk：仍得到合法 JSON 与 200')

    // 上限按字节算：1MB 字符的 ASCII 与多字节文本都不能靠字符数差异绕过。
    const oversized = await postChunks(off.base, '/search', [Buffer.alloc(1024 * 1024 + 1, 0x61)])
    ok(oversized.status === 400 && /1MB/.test(oversized.json?.error || ''), '请求体超过 1MB 字节：400，且服务继续存活')
    const multibyte = Buffer.from(JSON.stringify({ query: '中'.repeat(400_000) }), 'utf8')
    const overBytes = await postChunks(off.base, '/search', [multibyte])
    ok(overBytes.status === 400 && /1MB/.test(overBytes.json?.error || ''), '多字节正文不能靠字符数绕过 1MB 字节上限')
  } finally { off.child.kill() }

  // token 档
  const tk = await ensureServer({ env: { STEPX_HOST_TOKEN: 'token', STEPX_HOST_TOKEN_VALUE: TOKEN } })
  try {
    const bare = await post(tk.base, '/exec', {})
    const good = await post(tk.base, '/exec', { authorization: `Bearer ${TOKEN}` })
    const wrong = await post(tk.base, '/exec', { authorization: 'Bearer nope' })
    ok(bare.status === 401 && bare.json?.ok === false && bare.json?.code === 'unauthorized', `token 档：裸请求 ${bare.status} + {ok:false,code:unauthorized}`)
    ok(good.json?.ok === true, `token 档：带对令牌可用（ok=${good.json?.ok}）`)
    ok(wrong.status === 401 && /令牌/.test(wrong.json?.error || ''), `token 档：错令牌被拒并说清原因（${wrong.json?.error}）`)
    ok(!(wrong.json?.error || '').includes(TOKEN) && !(bare.json?.error || '').includes(TOKEN), 'token 档：错误文案不含令牌（拿到错误 ≠ 拿到凭据）')
  } finally { tk.child.kill() }

  // sign 档
  const sg = await ensureServer({ env: { STEPX_HOST_TOKEN: 'sign', STEPX_HOST_TOKEN_VALUE: TOKEN } })
  try {
    const signed = (over = {}) => {
      const ts = String(over.ts ?? Date.now())
      const nonce = over.nonce ?? Math.random().toString(16).slice(2, 10) + '00000000'.slice(0, 6)
      return { headers: { authorization: `Bearer ${TOKEN}`, 'x-ts': ts, 'x-nonce': nonce, 'x-sig': sec.signPayload(TOKEN, ts, nonce, over.body ?? body) }, nonce }
    }
    const a = signed()
    const first = await post(sg.base, '/exec', a.headers)
    ok(first.json?.ok === true, `sign 档：正确签名可用（ok=${first.json?.ok}，nonce ${a.nonce}）`)
    const replay = await post(sg.base, '/exec', a.headers)
    ok(replay.status === 401 && /重放/.test(replay.json?.error || ''), `sign 档：同一 nonce 重放被拒（${replay.json?.error}）`)
    const b = signed({ ts: String(Date.now() - 90000) })
    const stale = await post(sg.base, '/exec', b.headers)
    ok(stale.status === 401 && /时间窗/.test(stale.json?.error || ''), `sign 档：X-Ts 超窗被拒（${stale.json?.error}）`)
    const c = signed()
    const tampered = await post(sg.base, '/exec', { ...c.headers, 'x-sig': '0'.repeat(64) })
    ok(tampered.status === 401 && /X-Sig/.test(tampered.json?.error || ''), `sign 档：签名不符被拒（${tampered.json?.error}）`)
    const d = signed()
    const noSig = { ...d.headers }
    delete noSig['x-sig']
    const missing = await post(sg.base, '/exec', noSig)
    ok(missing.status === 401 && /X-Sig/.test(missing.json?.error || ''), `sign 档：缺 X-Sig 被拒`)
    // 免鉴权面：/health 与 /console 不开口子就无法起门禁；这里把"哪些面免鉴权"钉成事实
    const health = await fetch(`${sg.base}/health`).then((r) => r.json())
    const consoleRes = await fetch(`${sg.base}/console/index.html`)
    ok(health.ok === true && health.result.hostAuth.required === true, `sign 档：/health 仍免鉴权（脚手架靠它自证进程身份，D5-T-013）`)
    ok(consoleRes.status === 200, `sign 档：/console 仍免鉴权（只读静态，${consoleRes.status}）`)
    ok(health.result.hostAuth.mode === 'sign', `sign 档：/health 说出真实模式（${health.result.hostAuth.mode}）`)
    ok(!JSON.stringify(health).includes(TOKEN), 'sign 档：/health 不含令牌')
    ok(health.result.audit.today >= 5, `sign 档：审计今日条数为 ${health.result.audit.today}（≥5，说明真记了）`)

    // 审计真落盘：去临时目录问文件在不在、行数对不对、有没有漏内容
    const auditDir = path.join(TMP_DIR, 'audit')
    const files = fs.existsSync(auditDir) ? fs.readdirSync(auditDir) : []
    ok(files.length === 1 && files[0].startsWith('audit-'), `审计目录落在临时带内：${JSON.stringify(files)}`)
    const text = files.length ? fs.readFileSync(path.join(auditDir, files[0]), 'utf8') : ''
    const lines = text.split('\n').filter((l) => l.trim() !== '')
    ok(lines.length >= 5, `审计真落盘（不问返回值，问文件）：${lines.length} 行`)
    ok(!text.includes(TOKEN), '审计行不含令牌')
    ok(!text.includes('insight_delete_dataset') || !text.includes('ds_'), '审计行不含请求体明文（只有方法名与结论）')
    const repoAuditAfter = snapshotDir(REPO_AUDIT_DIR)
    const repoAuditTrace = traceDelta(repoAuditBefore, repoAuditAfter)
    ok(repoAuditTrace.length === 0, `仓库内审计目录本次无新增/改动（历史残留 ${Object.keys(repoAuditBefore).length} 份不计；跑门禁不留痕 D3-D-021）：${repoAuditTrace.join('、') || '无变化'}`)
    const rejected = lines.map((l) => JSON.parse(l)).filter((r) => r.ok === false)
    ok(rejected.length >= 4 && rejected.every((r) => r.reason), `被拒的 ${rejected.length} 条都写清了 reason：${rejected.map((r) => r.reason).join('、')}`)
  } finally { sg.child.kill() }

  // 审计关档：DATAINSIGHT_AUDIT=0 时一个字都不落
  const noAuditDir = path.join(os.tmpdir(), 'di-audit-off-check')
  fs.rmSync(noAuditDir, { recursive: true, force: true })
  const off2 = await ensureServer({ env: { STEPX_HOST_TOKEN: 'sign', STEPX_HOST_TOKEN_VALUE: TOKEN, STEPX_AUDIT_PROBE: '1', DATAINSIGHT_AUDIT: '0', DATAINSIGHT_AUDIT_DIR: noAuditDir } })
  try {
    await post(off2.base, '/exec', { authorization: `Bearer ${TOKEN}`, 'x-ts': String(Date.now()), 'x-nonce': 'cafe0001', 'x-sig': sec.signPayload(TOKEN, String(Date.now()), 'cafe0001', body) })
    const h = await fetch(`${off2.base}/health`).then((r) => r.json())
    ok(h.result.audit.enabled === false, `DATAINSIGHT_AUDIT=0：审计如实报"关"（${JSON.stringify(h.result.audit.enabled)}）`)
    ok(!fs.existsSync(noAuditDir), 'DATAINSIGHT_AUDIT=0：一个文件都没落')
  } finally {
    off2.child.kill()
    fs.rmSync(noAuditDir, { recursive: true, force: true })
  }

  /* ---------------------------------------------------- [5b] I-4：缺省 sign 与 POST 边界 */
  console.log('\n[5b] I-4：缺省档为 sign；Host / Origin / Content-Type 边界（防 DNS rebinding / CSRF）')
  {
    ok(sec.readMode({}) === 'sign', `readMode({}) 缺省为 sign（实际 ${sec.readMode({})}）`)
    ok(sec.readMode({ STEPX_HOST_TOKEN: 'bogus' }) === 'sign', '非法 mode 值按 sign 兜底（不静默退回 off）')
    ok(sec.readMode({ STEPX_HOST_TOKEN: 'off' }) === 'off', '显式 STEPX_HOST_TOKEN=off 才关闭开发态')

    const def = await ensureServer({ env: { STEPX_HOST_TOKEN: '', STEPX_HOST_TOKEN_VALUE: TOKEN } })
    try {
      const bare = await post(def.base, '/search', {})
      ok(bare.status === 401 && bare.json?.code === 'unauthorized', `缺省档：裸请求被拒（${bare.status}）`)
      const ts = String(Date.now())
      const nonce = 'def00001'
      const signed = await post(def.base, '/search', {
        authorization: `Bearer ${TOKEN}`,
        'x-ts': ts,
        'x-nonce': nonce,
        'x-sig': sec.signPayload(TOKEN, ts, nonce, '{}'),
      }, '{}')
      ok(signed.status === 200 && signed.json?.ok === true, `缺省档：正确签名可过（${signed.status}）`)
      const h = await fetch(`${def.base}/health`).then((r) => r.json())
      ok(h.result.hostAuth.mode === 'sign' && h.result.hostAuth.required === true, `缺省档：/health 如实说 sign（${JSON.stringify(h.result.hostAuth)}）`)
    } finally { def.child.kill() }

    const bnd = await ensureServer({ env: { STEPX_HOST_TOKEN: 'off' } })
    try {
      const evilOrigin = await post(bnd.base, '/search', { origin: 'http://evil.example' }, '{}')
      ok(evilOrigin.status === 403 && evilOrigin.json?.code === 'forbidden_origin', `跨源 Origin 被拒（${evilOrigin.status}/${evilOrigin.json?.code}）`)
      const wrongPort = await post(bnd.base, '/search', { origin: 'http://127.0.0.1:1' }, '{}')
      ok(wrongPort.status === 403 && wrongPort.json?.code === 'forbidden_origin', `回环但不同端口的 Origin 被拒（${wrongPort.status}/${wrongPort.json?.code}）`)
      const sameOrigin = await post(bnd.base, '/search', { origin: new URL(bnd.base).origin }, '{}')
      ok(sameOrigin.status === 200 && sameOrigin.json?.ok === true, `同源 Origin 放行（${sameOrigin.status}）`)
      const badType = await fetch(`${bnd.base}/search`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })
      const badTypeJson = await badType.json().catch(() => null)
      ok(badType.status === 415 && badTypeJson?.code === 'unsupported_media_type', `非 application/json 的 POST 被拒（${badType.status}/${badTypeJson?.code}）`)
      const badHost = await new Promise((resolve) => {
        const req = http.request(new URL('/search', bnd.base), {
          method: 'POST',
          headers: { host: 'evil.example', 'content-type': 'application/json' },
        }, (res) => {
          const bufs = []
          res.on('data', (c) => bufs.push(c))
          res.on('end', () => {
            let json = null
            try { json = JSON.parse(Buffer.concat(bufs).toString('utf8')) } catch { /* ignore */ }
            resolve({ status: res.statusCode, json })
          })
        })
        req.on('error', () => resolve({ status: 0, json: null }))
        req.end('{}')
      })
      ok(badHost.status === 403 && badHost.json?.code === 'forbidden_host', `非回环 Host 被拒（防 DNS rebinding；${badHost.status}/${badHost.json?.code}）`)
    } finally { bnd.child.kill() }
  }

  /* ---------------------------------------------------- [6] 行尾归一化的牙齿 */
  console.log('\n[6] 源码锚点单入口 + 跨行锚点在模拟 CRLF 工作树上仍成立（M3-C-022 / T-128）')
  {
    const own = normalizeEol(fs.readFileSync(__filename, 'utf8')).split('\n')
    /* 计数判据：本文件里"直接 readFileSync 一份 **.js 源码**当锚点"的行只能有两个——
     * readSource 与 readRawSource 自己。多于两个就说明有人绕开了单入口：在新克隆的
     * 整树 CRLF 工作树上，那处裸读取会让跨行锚点静默落空（本门禁把"落空即抛"当判据，
     * 静的落空正好把红藏起来）。样本表与审计文件读的是 JSON/文本，不在此列。 */
    const srcReads = own.map((line, i) => ({ n: i + 1, line })).filter(({ line }) => /readFileSync\(/.test(line) && (/SOURCE_FILE/.test(line) || /\.js['"]/.test(line)))
    ok(srcReads.length === 2, `lib 源码读取只许集中在 readSource / readRawSource 两个入口（实际 ${srcReads.length} 处：第 ${srcReads.map((x) => x.n).join(', ')} 行）`)
    ok(/normalizeEol\(fs\.readFileSync\(SOURCE_FILE/.test(srcReads[0].line), `readSource 必须在**读取处**归一化行尾（实际 ${srcReads[0].line.trim()}）`)
    ok(/^ *return fs\.readFileSync\(SOURCE_FILE, 'utf8'\) *$/.test(srcReads[1].line), `readRawSource 是"原文"那一侧的尺子，自己不许归一化（实际 ${srcReads[1].line.trim()}）`)
    ok(/^ *const SOURCE = readSource\(\) *$/m.test(own.join('\n')), 'SOURCE 必须由 readSource 产出（直接读原文＝跨行锚点在 CRLF 工作树上静默落空）')
    /* 行为判据：跨行锚点从**真实源码现取**（取本门禁真在用的一条变异锚点所在行 + 下一行，
     * 不手抄源码文本），再把当前源码逐行换成 CRLF 模拟新克隆的整树工作树：原文必须落空、
     * 同一条归一化路径必须命中。本机是 LF 也照样跑得到，不靠"恰好碰上 CRLF 机器"。 */
    const lines = SOURCE.split('\n')
    const usedAnchor = mutations.map((m) => m.from).find((f) => !f.includes('\n') && SOURCE.includes(f))
    const anchorIdx = usedAnchor === undefined ? -1 : lines.findIndex((l) => l.includes(usedAnchor))
    ok(anchorIdx > -1 && anchorIdx + 2 <= lines.length, '现取跨行探针：本门禁的变异锚点应能在源码里定位到整行')
    if (anchorIdx > -1) {
      const crossAnchor = lines.slice(anchorIdx, anchorIdx + 2).join('\n')
      const crlf = normalizeEol(readRawSource()).replace(/\n/g, '\r\n')
      ok(crlf.includes('\r\n'), '模拟整树 CRLF 工作树这一步必须真的产出 CRLF 文本（否则下面两条在测空气）')
      ok(!crlf.includes(crossAnchor), '整树 CRLF 下跨行锚点必须"原文落空"（不落空＝这条判据只是在测自己）')
      ok(normalizeEol(crlf).includes(crossAnchor), '同一份 CRLF 文本经 normalizeEol 必须命中（归一化确实在救锚点，不是装饰）')
      ok(SOURCE.includes(crossAnchor), '当前 SOURCE（readSource 的产出）必须命中跨行锚点')
    }
  }

  /* ---------------------------------------------------- [7] 不留痕判据的牙齿 */
  console.log('\n[7] 「跑门禁不留痕」判据自证：历史残留不误报，新增/改动/删除三向必被抓（D3-D-021 / 方案 D2）')
  {
    const base = { 'audit-2026-12-07.jsonl': 'aa' }
    const same = traceDelta(base, { ...base })
    ok(same.length === 0, `无变化对照：历史残留不误报（${same.join('、') || '无变化'}）`)
    const added = traceDelta(base, { ...base, 'audit-2026-12-10.jsonl': 'bb' })
    ok(added.length === 1 && /^新增 audit-2026-12-10/.test(added[0]), `方向①新增：必须点名（${added.join('、') || '未抓到'}）`)
    const changed = traceDelta(base, { 'audit-2026-12-07.jsonl': 'cc' })
    ok(changed.length === 1 && /^改动 audit-2026-12-07/.test(changed[0]), `方向②改动：必须点名（${changed.join('、') || '未抓到'}）`)
    const removed = traceDelta(base, {})
    ok(removed.length === 1 && /^删除 audit-2026-12-07/.test(removed[0]), `方向③删除：必须点名（${removed.join('、') || '未抓到'}）`)
    const missing = snapshotDir(path.join(REPO_AUDIT_DIR, 'no-such-subdir'))
    ok(Object.keys(missing).length === 0, '快照函数对不存在的目录返回空表（不抛，不把"没有目录"判成"有变化"）')
  }

  console.log(`\n${failures === 0 ? '✅' : '❌'} auth-check：${checks} 条判据，${failures} 条失败`)
  if (failures > 0) process.exit(1)
}

/* 跑挂＝判据没跑完：这是装配缺口，不是产品不符（C-040 三态，与 D5-T-165 同批对齐）。
 * 已经有真红时仍按红 exit 1；一条红都没有只是崩了 ⇒ exit 2＝本轮不作数。 */
main().catch(async (e) => {
  console.error(`auth-check 跑挂了：${e && e.stack ? e.stack : e}`)
  const { createEvidenceLedger, verdictLine } = require('./evidence-state')
  const ledger = createEvidenceLedger('auth-check')
  await ledger.record('顶层未捕获异常（这一轮判据没跑完）', e)
  console.error(verdictLine('auth-check', checks, failures, ledger))
  process.exit(failures > 0 ? 1 : 2)
})
