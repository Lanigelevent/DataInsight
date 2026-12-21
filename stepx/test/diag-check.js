/* =============================================================================
 * stepx/test/diag-check.js —— 运行指标与诊断包（第十一道门禁，T-DIAG-1）
 *
 * 守的是两句话：
 *   1) **"今天调用了几次、失败几次"必须与审计是同一份事实**——进程重启不清零、
 *      审计关了就说零（而不是拿内存计数器编一个数）；
 *   2) **诊断包可以带走排障信息，但带不走凭据**——白名单之外的内容不进来，
 *      白名单之内的文本先脱敏再落盘（M3-C-029）。
 *
 * 六节判据：
 *   [1] 脱敏与截断的纯函数尺子（含"拿掉这一步就抓得到"的正向对照）；
 *   [2] /health.calls 四键实况：与审计同源、被拒计入、最近一条会变；
 *   [2b] /health.modelUsage + /health.usage：模型用量台账与盘上同源（批 L-1），
 *        没报的读数留 null 不写 0，坏行只影响自己，关闭时不编数也不落文件；
 *   [3] 诊断包白名单/黑名单：会话、令牌、数据集明文一个字节都不进 zip；
 *   [4] 尺子自证：同一份输入在 identity redactor 下必须**能**被扫描器抓到，
 *       在默认 redactor 下必须抓不到——两边都红/都绿都算这张尺子没牙；
 *   [5] 鉴权与失败路径：/diagnostics 与 /search、/exec 同一道门，导出失败给可读中文。
 *
 * 用法：node stepx/test/diag-check.js
 * 退出码：全部通过 0；任一失败 1。
 * ========================================================================== */
'use strict'

require('./tmp-store')
const fs = require('node:fs')
const path = require('node:path')
const { ensureServer } = require('./harness-server')
const { dir: TMP_DIR } = require('./tmp-store')
const diag = require('../lib/diagnostics')
const sec = require('../lib/host-security')

let failures = 0
let checks = 0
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

const SESSION_CANARY = 'FakeCookieValue_9d2f7a1b'
const TICKET_CANARY = 'FakeTicketValue_5e8c4a'
const TOKEN_CANARY = 'HostTokenCanary_7c1b9e3d'
const DATASET_CANARY = 'DatasetPlaintextCanary_4a8e2d'
const ARCHIVE_CANARY = 'ArchiveTextCanary_2f6d1c'

/** STORED-only zip 的读法（只为判据服务；与写器同款，不引入第三方依赖）。 */
function readStoredZip(buf) {
  const out = []
  let off = 0
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    const size = buf.readUInt32LE(off + 18)
    const nameLen = buf.readUInt16LE(off + 26)
    const extraLen = buf.readUInt16LE(off + 28)
    const name = buf.subarray(off + 30, off + 30 + nameLen).toString('utf8')
    const dataStart = off + 30 + nameLen + extraLen
    out.push({ name, data: buf.subarray(dataStart, dataStart + size) })
    off = dataStart + size
  }
  return out
}

function entryText(buf, name) {
  const entry = readStoredZip(buf).find((e) => e.name === name)
  return entry ? entry.data.toString('utf8') : ''
}

/** 在任何文本/字节里找一段字面值——扫描器本身不依赖被扫描对象的格式。 */
function contains(haystack, needle) {
  const text = Buffer.isBuffer(haystack) ? haystack.toString('latin1') : String(haystack)
  return text.includes(String(needle))
}

async function postJson(base, url, body, headers = {}) {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    json = null
  }
  return { status: res.status, json }
}

/* ------------------------------------------------------------------ [1] */
function sectionPureFunctions() {
  console.log('\n[1] 脱敏 / 截断 / zip 写法的纯函数尺子')

  const shaped = 'x DSESSIONID=abc123456789; _uticket=ticket987654321; Authorization: Bearer tok_abcdef'
  const cleaned = diag.redactText(shaped, [])
  ok(!cleaned.includes('abc123456789') && !cleaned.includes('ticket987654321'), 'DSESSIONID / _uticket 的具体值被抹掉')
  ok(!cleaned.includes('tok_abcdef') && !/Bearer\s+[^\s*]/.test(cleaned), 'Bearer 令牌被抹掉')
  ok(!diag.redactText('Cookie: a=b; c=d', []).includes('c=d'), 'Cookie 整行被抹掉（不是只抹第一段）')

  const literal = `report says ${ARCHIVE_CANARY} here`
  ok(diag.redactText(literal, [ARCHIVE_CANARY]) === 'report says *** here', '会话/令牌的具体值按字面替换')
  ok(diag.redactText(literal, []).includes(ARCHIVE_CANARY), '正向对照：不给具体值时字面值仍在（证明上一条不是"本来就不在"）')

  const benign = '{"total":12,"returned":12,"items":[]}'
  ok(diag.redactText(benign, []) === benign, '普通 JSON 不被误伤')

  const big = 'x'.repeat(50)
  const capped = diag.capText(big, 20)
  ok(capped.truncated && capped.text.includes('已截断'), `超限文本截断并写明（${capped.text.length} 字符）`)
  ok(diag.capText('short', 20).truncated === false, '未超限不截断')

  let rejected = false
  try {
    diag.makeZip([{ name: '../evil.txt', data: Buffer.from('x') }])
  } catch {
    rejected = true
  }
  ok(rejected, 'zip 条目名拒绝路径穿越')

  const zip = diag.makeZip([{ name: 'a.txt', data: Buffer.from('hello') }])
  const entries = readStoredZip(zip)
  ok(entries.length === 1 && entries[0].name === 'a.txt' && entries[0].data.toString() === 'hello', 'STORED zip 可被独立读器逐字读回')
}

/* ------------------------------------------------------------------ [2] */
async function sectionCalls() {
  console.log('\n[2] /health.calls：与审计同源的四键指标')

  const srv = await ensureServer()
  try {
    const first = await fetch(`${srv.base}/health`).then((r) => r.json())
    const calls = first.result.calls
    ok(calls && Object.keys(calls).sort().join(',') === 'failed,lastCode,lastMethod,today', `calls 只许四个键（实际 ${JSON.stringify(Object.keys(calls || {}))}）`)
    ok(calls.today === first.result.audit.today, `calls.today 与 audit.today 同源（${calls.today} / ${first.result.audit.today}）`)

    await postJson(srv.base, '/exec', { method: 'no_such_method', params: {} })
    await postJson(srv.base, '/exec', { params: {} })
    await postJson(srv.base, '/search', { query: '' })
    await postJson(srv.base, '/exec', { method: `DSESSIONID=${SESSION_CANARY}`, params: {} })

    const h = await fetch(`${srv.base}/health`).then((r) => r.json())
    const c = h.result.calls
    ok(c.today >= 4, `今日调用数随真实调用增长（${c.today}）`)
    ok(c.failed >= 2, `未知能力与坏请求都计入失败（${c.failed}）`)
    ok(c.lastMethod === `DSESSIONID=${'***'}` && !c.lastMethod.includes(SESSION_CANARY), `免鉴权的 /health 不回显 cookie 形态的方法名（${c.lastMethod}）`)
    ok(c.lastCode === 'unknown_method', `最近一条的 code 如实带出（${c.lastCode}）`)

    await postJson(srv.base, '/search', { query: '' })
    const h2 = await fetch(`${srv.base}/health`).then((r) => r.json())
    ok(h2.result.calls.lastMethod === '/search' && h2.result.calls.lastCode === '', `最近一条随最后一次调用变化（${h2.result.calls.lastMethod}）`)
    ok(h2.result.calls.today === h2.result.audit.today, '指标与审计没有各算一套')
  } finally {
    srv.child.kill()
  }

  const offDir = path.join(TMP_DIR, 'audit-off')
  const off = await ensureServer({ env: { DATAINSIGHT_AUDIT: '0', DATAINSIGHT_AUDIT_DIR: offDir } })
  try {
    await postJson(off.base, '/search', { query: '' })
    const h = await fetch(`${off.base}/health`).then((r) => r.json())
    const c = h.result.calls
    ok(h.result.audit.enabled === false, '审计关闭时 audit.enabled 如实为 false')
    ok(c.today === 0 && c.failed === 0 && c.lastMethod === '' && c.lastCode === '', `审计关闭时指标不编数（${JSON.stringify(c)}）`)
    ok(!fs.existsSync(offDir), '审计关闭时一个文件都没落')
  } finally {
    off.child.kill()
  }
}

/* ------------------------------------------------------------------ [2b] */
async function sectionUsageLedger() {
  console.log('\n[2b] /health.modelUsage：模型用量台账与盘上同源（批 L-1）')
  const usageDir = path.join(TMP_DIR, 'usage-health')
  const srv = await ensureServer({ env: { DATAINSIGHT_USAGE_DIR: usageDir } })
  try {
    const first = await fetch(`${srv.base}/health`).then((r) => r.json())
    const u = first.result.usage
    const mu = first.result.modelUsage
    ok(u && Object.keys(u).sort().join(',') === 'dir,enabled,lastError,retainDays',
      `usage 只许四键（实际 ${JSON.stringify(Object.keys(u || {}))}）`)
    ok(u && u.enabled === true && u.dir === usageDir, `台账默认开着，且写去的正是注入的那个目录（${u && u.dir}）`)
    ok(mu && Object.keys(mu).sort().join(',') === 'byChannel,calls,day,failed,models,msAvg,ok,tokens,tokensUnknown,ttftAvg',
      `modelUsage 的键清单如实（实际 ${JSON.stringify(Object.keys(mu || {}))}）`)
    ok(mu && mu.calls === 0 && mu.tokens === null && mu.tokensUnknown === 0,
      `空台账说的是"没有读数"，不是"0 笔、花了 0 token"（${mu && mu.calls} / ${mu && mu.tokens}）`)

    /* 直接从测试进程往**同一个文件**里写两行：/health 必须把它们读出来。
     * 这一手钉的是"指标是盘上的事实"，不是"内存计数器恰好等于盘上的数"。 */
    const day = mu.day
    const file = path.join(usageDir, `model-usage-${day}.jsonl`)
    const rows = [
      { at: Date.now(), day, channel: 'real', provider: 'api.fake.invalid:8443', model: 'fake-1', ok: true, code: '', tokens: 40, ms: 800, ttft: 200 },
      { at: Date.now(), day, channel: 'studio', provider: '127.0.0.1:1', model: 'Bearer zz-canary sk-notAkey123456789012345678', ok: false, code: 'quota', tokens: null, ms: 30, ttft: null },
    ]
    fs.mkdirSync(usageDir, { recursive: true })
    fs.writeFileSync(file, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`)

    const second = await fetch(`${srv.base}/health`).then((r) => r.json())
    const m2 = second.result.modelUsage
    ok(m2.calls === 2 && m2.ok === 1 && m2.failed === 1, `盘上加两行，/health 就说两笔（${m2.calls} / 成 ${m2.ok} / 败 ${m2.failed}）`)
    ok(m2.byChannel.real === 1 && m2.byChannel.studio === 1, `按通道分账是从盘上算的（real ${m2.byChannel.real} / studio ${m2.byChannel.studio}）`)
    ok(m2.tokens === 40 && m2.tokensUnknown === 1, `合计只算报了 usage 的那笔，没报的进"未报"（合计 ${m2.tokens}，未报 ${m2.tokensUnknown}）`)
    ok(m2.msAvg === 415 && m2.ttftAvg === 200, `均值只算有观测值的（msAvg ${m2.msAvg} / ttftAvg ${m2.ttftAvg}；把 null 当 0 会一个 515、一个 100）`)
    const healthText = JSON.stringify(second)
    ok(!healthText.includes('canary') && !healthText.includes('sk-notAkey'),
      '免鉴权的 /health 上，模型名里的 Bearer / sk- 形态已被抹掉')
    ok(Array.isArray(m2.models) && m2.models.length === 2 && m2.models.every((x) => x.model && Number.isFinite(x.calls)),
      `模型榜按笔数列出（${m2.models.length} 条）`)

    /* 坏行只影响它自己：一行残缺不能把整块指标变成"读不出来"。 */
    fs.appendFileSync(file, '{这行不是 JSON\n')
    const third = await fetch(`${srv.base}/health`).then((r) => r.json())
    ok(third.result.modelUsage.calls === 2, `坏行被跳过、其余照常说数（${third.result.modelUsage.calls}）`)

    /* 顺手问一句知识包面（批 L-3）：/health 说得出随包几份、用户目录几份、被拒几份，
     * 但**不说正文**——免鉴权的入口不是把行业口径倒给任何来客的地方。 */
    const kn = second.result.knowledge
    ok(kn && Object.keys(kn).sort().join(',') === 'builtin,dirs,extra,injectChars,maxChosen,rejected,total',
      `knowledge 块的键清单如实（实际 ${JSON.stringify(Object.keys(kn || {}))}）`)
    /* 份数不写死在这里：从磁盘现取那份名单，再问 /health 念到几份——
     * 写死数字只会让"加一包"必须先改判据，而判据与磁盘不一致才是真正的错。
     * 两侧各自数一遍：装载器漏掉一份（拒收、目录读不到、超限整目录不取）都会红。 */
    const diskPacks = fs.readdirSync(path.join(__dirname, '..', 'knowledge'))
      .filter((n) => n.endsWith('.md')).length
    ok(kn && kn.builtin === diskPacks && kn.extra === 0 && kn.total >= diskPacks && kn.rejected === 0,
      `随包 ${diskPacks} 份（磁盘现取）全被 /health 念到、用户目录空、零拒收（builtin ${kn && kn.builtin} / extra ${kn && kn.extra} / 拒收 ${kn && kn.rejected}）`)
    ok(kn && !('packs' in kn) && !('titles' in kn), '知识块不交出正文或清单，只交数量与目录')
    ok(kn && kn.dirs && /knowledge$/.test(kn.dirs.builtin || ''), `目录说得出随包位置（${kn && kn.dirs && kn.dirs.builtin}）`)
  } finally {
    srv.child.kill()
  }

  const offDir = path.join(TMP_DIR, 'usage-health-off')
  const off = await ensureServer({ env: { DATAINSIGHT_MODEL_USAGE: '0', DATAINSIGHT_USAGE_DIR: offDir } })
  try {
    await postJson(off.base, '/search', { query: '' })
    const h = await fetch(`${off.base}/health`).then((r) => r.json())
    ok(h.result.usage.enabled === false, '台账关闭时 usage.enabled 如实为 false')
    ok(h.result.modelUsage.calls === 0 && h.result.modelUsage.tokens === null,
      `关闭时不编数（calls ${h.result.modelUsage.calls}、tokens ${h.result.modelUsage.tokens}）`)
    ok(!fs.existsSync(offDir), '台账关闭时一个文件都没落')
  } finally {
    off.child.kill()
  }
}

/* ------------------------------------------------------------------ [3] */
async function sectionBundle() {
  console.log('\n[3] 诊断包：白名单 / 黑名单 / 先脱敏后落盘')

  const srv = await ensureServer()
  try {
    const baseDir = srv.dataDir
    fs.mkdirSync(path.join(baseDir, 'studio'), { recursive: true })
    /* cookie 里除了票据还混着**标志位与语言标记**——这是真机登录态的实际形状
     * （`_islogin=true` / `lang=zh_CN`）。少了这两段，下面第 208 行那条"审计尾巴仍可解析"
     * 永远抓不到 2026-10-27 真机那个把整包 `true` 换成 `***` 的缺陷：尺子是对的，样本太干净。 */
    fs.writeFileSync(path.join(baseDir, 'studio', 'session.json'), JSON.stringify({
      cookie: `DSESSIONID=${SESSION_CANARY}; _uticket=${TICKET_CANARY}; _islogin=true; lang=zh_CN`,
      savedAt: new Date(0).toISOString(),
      source: 'sms',
      verifiedStudio: true,
    }))
    fs.writeFileSync(path.join(baseDir, 'host-token'), `${TOKEN_CANARY}\n`)
    fs.writeFileSync(path.join(baseDir, 'ds_canary0001.json'), JSON.stringify({ canary: DATASET_CANARY, rows: [[1, 2]] }))

    /* 让审计尾巴里出现两个"像凭据"的方法名：
     * ① 会话形态（DSESSIONID=...），确认形态脱敏作用在导出路径上；
     * ② 宿主令牌的字面值，给下面的 identity 正向对照留下可抓的目标——
     *    它只从 host-token 文件读出来做替换输入，本身从不进包。 */
    await postJson(srv.base, '/exec', { method: `DSESSIONID=${SESSION_CANARY}`, params: {} })
    await postJson(srv.base, '/exec', { method: TOKEN_CANARY, params: {} })

    const res = await postJson(srv.base, '/diagnostics', {})
    const report = res.json && res.json.result
    ok(res.status === 200 && res.json && res.json.ok === true, `导出成功（HTTP ${res.status}）`)
    ok(report && fs.existsSync(report.file), `诊断包真的落盘（${report && report.file}）`)
    const buf = report ? fs.readFileSync(report.file) : Buffer.alloc(0)
    ok(buf.length > 0 && buf.length === report.bytes, `回执字节数与文件一致（${buf.length}）`)

    const names = readStoredZip(buf).map((e) => e.name)
    const whitelist = ['README.txt', 'manifest.json', 'config.json', 'health.json', 'calls.json', 'audit-tail.jsonl', 'logcat-tail.txt']
    ok(names.sort().join(',') === whitelist.slice().sort().join(','), `条目恰为白名单七项（${names.join('、')}）`)
    ok(!names.some((n) => /session|host-token|dataset|ds_/i.test(n)), '黑名单文件没有以任何条目名出现')
    ok(!contains(buf, SESSION_CANARY) && !contains(buf, TICKET_CANARY), '会话 cookie 的值没有进包（原始字节扫描）')
    ok(!contains(buf, TOKEN_CANARY), '宿主令牌的值没有进包（原始字节扫描）')
    ok(!contains(buf, DATASET_CANARY), '数据集明文没有进包（原始字节扫描）')

    const auditTail = entryText(buf, 'audit-tail.jsonl')
    ok(auditTail.includes('DSESSIONID=***') && !auditTail.includes(SESSION_CANARY), '审计尾巴里的凭据形态被抹掉（留 DSESSIONID=***）')
    ok(auditTail.split('\n').filter((line) => line.trim()).every((line) => { try { JSON.parse(line); return true } catch { return false } }), '审计尾巴仍是逐行可解析的 JSONL')

    /* 标志位不是凭据：`true` 一旦被收进替换表，无锚点子串替换会把整包每一个 `true` 打成 `***`，
     * 于是 ok/enabled/ready/writable 这些排障要看的全没了，JSON 也不再能解析。 */
    const collected = diag.collectSecrets({ STEPX_HOST_TOKEN_VALUE: TOKEN_CANARY }, baseDir).secrets
    ok(!collected.some((s) => /^(?:true|false|null|zh_CN|[a-z]{1,4}|\d+)$/i.test(s)),
      `cookie 里的标志位/语言标记没被当成凭据（收进替换表的是 ${collected.length} 条）`)
    ok(collected.some((s) => s.includes(SESSION_CANARY)) && collected.some((s) => s.includes(TICKET_CANARY)),
      '正向对照：真票据仍然在替换表里（上一条不是"什么都没收"蒙对的）')
    const docWithBools = '{"ok":true,"enabled":true,"ready":false}'
    ok(diag.redactText(docWithBools, collected) === docWithBools, '含布尔的 JSON 过一遍脱敏后逐字不变')
    /* 上一条只测到"收集侧没收下 `true`"。把脏列表**直接**喂给替换层，才测得到替换层自己的门——
     * 少了这一条，删掉 redactText 里的 looksLikeCredential 也照样全绿（负向对照实证过）。 */
    const dirtyList = ['true', 'zh_CN', SESSION_CANARY]
    ok(diag.redactText(docWithBools, dirtyList) === docWithBools, '替换层自己拒绝通用词：脏列表里有 true 也不动布尔')
    ok(!diag.redactText(`x ${SESSION_CANARY} y`, dirtyList).includes(SESSION_CANARY),
      '同一份脏列表里，真票据仍然被抹掉（拒绝通用词不是放水）')
    ok(['manifest.json', 'config.json', 'health.json', 'calls.json'].every((n) => {
      try { JSON.parse(entryText(buf, n)); return true } catch { return false }
    }), '包内四份 JSON 文档全部仍可解析')

    const manifest = JSON.parse(entryText(buf, 'manifest.json'))
    ok(manifest.format === 'datainsight-diagnostics/1' && manifest.redacted === true, `manifest 标注格式与"已脱敏"（${manifest.format}）`)
    ok(Array.isArray(manifest.notes) && manifest.notes.some((n) => n.includes('logcat')), '读不到的 logcat 如实写进 notes，不冒充有')
    const config = JSON.parse(entryText(buf, 'config.json'))
    ok(config.hostAuth && typeof config.hostAuth.mode === 'string' && !('token' in config.hostAuth), 'config 的鉴权段只有档位，没有令牌字段')
    ok(config.modelBackend && Object.keys(config.modelBackend).sort().join(',') === 'active,enabled,mode,model,ready,real', 'config 的模型段是六键（Studio 四键 + 真模型子段 + active，与 /health 同口径）')
    ok(config.modelBackend.real && Object.keys(config.modelBackend.real).sort().join(',') === 'model,ready,state,written', 'config 的真模型子段恰好四键')
    ok(!('key' in config.modelBackend.real) && !('base' in config.modelBackend.real) && !('missing' in config.modelBackend.real), '真模型子段不带 Key / 地址 / 缺项名单')
    ok(!contains(JSON.stringify(config), TOKEN_CANARY) && !contains(JSON.stringify(config), SESSION_CANARY), 'config 文本本身也不含任何具体凭据')

    const calls = JSON.parse(entryText(buf, 'calls.json'))
    ok(Object.keys(calls).sort().join(',') === 'failed,lastCode,lastMethod,today', '包内 calls 与 /health 的四键同形')
    ok(report.secretsRedacted >= 2, `回执交代参与脱敏的凭据条数（${report.secretsRedacted}）`)

    /* 尺子自证：同一份输入、同一个写器，只把 redactor 换成 identity —— */
    const env = { ...process.env, DATAINSIGHT_AUDIT_DIR: path.join(baseDir, 'audit'), STEPX_HOST_TOKEN_VALUE: TOKEN_CANARY }
    const health = { ok: true, result: { calls } }
    const rawBundle = diag.buildBundle({ env, health, baseDir, nowMs: Date.now(), redactor: (text) => text })
    ok(contains(rawBundle.zip, SESSION_CANARY), '正向对照：identity redactor 下扫描器必须抓得到会话值（否则下面的"干净"不算证据）')
    ok(contains(rawBundle.zip, TOKEN_CANARY), '正向对照：identity 下宿主令牌也在包里')
    ok(JSON.parse(entryText(rawBundle.zip, 'manifest.json')).redacted === false, 'identity 包的 manifest 如实标注"未脱敏"（自证材料不撒谎）')
    const safeBundle = diag.buildBundle({ env, health, baseDir, nowMs: Date.now() })
    ok(!contains(safeBundle.zip, SESSION_CANARY) && !contains(safeBundle.zip, TOKEN_CANARY), '默认 redactor 下同一份输入两条凭据都消失')

    /* 保留策略：最多 10 份，旧的先删 */
    const exportDir = path.dirname(report.file)
    for (let i = 0; i < 10; i += 1) {
      fs.writeFileSync(path.join(exportDir, `DataInsight-diagnostics-00000000-00000${i}.zip`), 'old')
    }
    const again = await postJson(srv.base, '/diagnostics', {})
    const left = fs.readdirSync(exportDir).filter((n) => n.startsWith('DataInsight-diagnostics-') && n.endsWith('.zip'))
    ok(again.json.ok === true && left.length === diag.MAX_BUNDLES, `保留 ${diag.MAX_BUNDLES} 份（实际 ${left.length}）`)
    ok(again.json.result.pruned.length >= 1, `回执交代删了几份旧的（${again.json.result.pruned.length}）`)
    ok(!fs.existsSync(path.join(exportDir, 'DataInsight-diagnostics-00000000-000000.zip')), '被删的是最旧的那份')

    /* 数据集的兄弟文件也不该被误扫进包：data 目录只读都不读 */
    ok(!fs.readdirSync(exportDir).some((n) => n.includes('ds_canary')), '导出目录里没有数据集文件的副本')
  } finally {
    srv.child.kill()
  }
}

/* ------------------------------------------------------------------ [4] */
async function sectionAuthAndFailure() {
  console.log('\n[4] 鉴权与失败路径')

  const TOKEN = 'ab'.repeat(24)
  const sg = await ensureServer({ env: { STEPX_HOST_TOKEN: 'sign', STEPX_HOST_TOKEN_VALUE: TOKEN } })
  try {
    const unsigned = await postJson(sg.base, '/diagnostics', {})
    ok(unsigned.status === 401 && unsigned.json && unsigned.json.code === 'unauthorized', `未签名导出被拒（HTTP ${unsigned.status}）`)
    ok(!JSON.stringify(unsigned.json).includes(TOKEN), '拒绝文案不含令牌')

    const ts = String(Date.now())
    const nonce = Math.random().toString(16).slice(2, 10) + '00000000'.slice(0, 6)
    const body = '{}'
    const signed = await postJson(sg.base, '/diagnostics', body, {
      authorization: `Bearer ${TOKEN}`,
      'x-ts': ts,
      'x-nonce': nonce,
      'x-sig': sec.signPayload(TOKEN, ts, nonce, body),
    })
    ok(signed.status === 200 && signed.json.ok === true, `签名后可导出（HTTP ${signed.status}）`)

    /* 把令牌本身当方法名调一次：审计会记下它，导出必须把它抹掉 */
    const envTs = String(Date.now())
    const envNonce = Math.random().toString(16).slice(2, 10) + '00000000'.slice(0, 6)
    const execBody = JSON.stringify({ method: TOKEN, params: {} })
    await postJson(sg.base, '/exec', execBody, {
      authorization: `Bearer ${TOKEN}`,
      'x-ts': envTs,
      'x-nonce': envNonce,
      'x-sig': sec.signPayload(TOKEN, envTs, envNonce, execBody),
    })
    const ts2 = String(Date.now())
    const nonce2 = Math.random().toString(16).slice(2, 10) + '00000000'.slice(0, 6)
    const signed2 = await postJson(sg.base, '/diagnostics', body, {
      authorization: `Bearer ${TOKEN}`,
      'x-ts': ts2,
      'x-nonce': nonce2,
      'x-sig': sec.signPayload(TOKEN, ts2, nonce2, body),
    })
    const buf = fs.readFileSync(signed2.json.result.file)
    ok(!contains(buf, TOKEN), '审计里出现过的令牌值在包里被字面替换')
    ok(signed2.json.result.secretsRedacted >= 1, `回执说明有 ${signed2.json.result.secretsRedacted} 条凭据参与脱敏`)

    const auditDir = path.join(sg.dataDir, 'audit')
    const files = fs.existsSync(auditDir) ? fs.readdirSync(auditDir) : []
    /* 审计按天分文件；跨零点跑的验收可能落在两个文件里，所以拼起来再找 */
    const text = files.map((name) => fs.readFileSync(path.join(auditDir, name), 'utf8')).join('\n')
    ok(text.includes('/diagnostics'), '诊断导出本身也记审计（谁导出了这份包）')
  } finally {
    sg.child.kill()
  }

  /* 导出目录被占成普通文件：失败要可读、要有 code，不许假装成功 */
  const brokenBase = path.join(TMP_DIR, 'diag-broken')
  fs.mkdirSync(brokenBase, { recursive: true })
  fs.writeFileSync(path.join(brokenBase, 'export'), 'not a directory')
  const broken = await ensureServer({ env: { DATAINSIGHT_AUDIT_DIR: path.join(brokenBase, 'audit') } })
  try {
    const res = await postJson(broken.base, '/diagnostics', {})
    ok(res.status === 200 && res.json.ok === false && res.json.code === 'capability_failed', `导不出去时回契约失败（${res.status} / ${res.json && res.json.code}）`)
    ok(/诊断包导出失败/.test(res.json.error || ''), `失败原因是可读中文（${res.json && res.json.error}）`)
    ok(!JSON.stringify(res.json).includes(TOKEN_CANARY), '失败文案不含凭据')
  } finally {
    broken.child.kill()
  }
}

/* ------------------------------------------------------------------ main */
async function main() {
  console.log('== 运行指标与诊断包（T-DIAG-1）==')
  sectionPureFunctions()

  await sectionCalls()
  await sectionUsageLedger()
  await sectionBundle()
  await sectionAuthAndFailure()

  console.log(`\n${failures === 0 ? '✅' : '❌'} diag-check：${checks} 条判据，${failures} 条失败`)
  if (failures > 0) process.exit(1)
}

/* 跑挂＝判据没跑完：这是装配缺口，不是产品不符（C-040 三态，与 D5-T-165 同批对齐）。
 * 已经有真红时仍按红 exit 1；一条红都没有只是崩了 ⇒ exit 2＝本轮不作数。 */
main().catch(async (e) => {
  console.error(`diag-check 跑挂了：${e && e.stack ? e.stack : e}`)
  const { createEvidenceLedger, verdictLine } = require('./evidence-state')
  const ledger = createEvidenceLedger('diag-check')
  await ledger.record('顶层未捕获异常（这一轮判据没跑完）', e)
  console.error(verdictLine('diag-check', checks, failures, ledger))
  process.exit(failures > 0 ? 1 : 2)
})
