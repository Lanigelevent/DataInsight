/* =============================================================================
 * stepx/test/studio-login-check.js —— Step Studio「应用内登录」的语义闸门（第十二道）
 *
 * 这条链路把手机号与验证码交给站点登录服务，落盘一枚会话 cookie，再用它去
 * Studio 接口验证。三条风险决定了这条门禁的形状：
 *   1) **真站点不能进 CI**：登录成功需要真手机号 + 真验证码，只能人工取证一次；
 *      所以这里用本机 mock 复刻登录服务（独立实现，不 import 被测模块的传输层），
 *      真站点路径由 ui 文案如实标注"未取证"，而不是靠门禁假装验过。
 *   2) **cookie 是凭据**：任何返回值/错误串/状态摘要里出现 cookie 值都算失败——
 *      这条判据必须能反证（变异「摘掉脱敏」要被抓）。
 *   3) **登录只是手段，模型通道才是目的**：登录成功必须用同一枚 cookie 去
 *      `/api/projects`（未登录实测 401）验证 Studio 是否接受；不接受就如实说"未接受"。
 *   4) **跳转是站点说了算的**（EX-09）：登录服务可以在任何一跳回 302/307 把客户端支到
 *      别的地址去——手机号、验证码、会话 cookie 都会跟着走。所以"越界不追、越界不收"
 *      必须由本机两个 mock 数出来（未信任接收端收到几笔），而不是靠读代码放心。
 *
 * 判据全部手写（外部尺子）：
 *   [1] 账号规整与业务信封（code==="200" 才算成功）
 *   [2] 验证码发送：字段、设备号复用、冷却、图形验证码 → needs_login
 *   [3] 登录：错误码不冒充成功、跨域 Set-Cookie 合并、会话落盘、Studio 验证
 *   [4] 粘贴登录态兜底：401 拒绝、成功落盘、退出清空
 *   [5] 开关与状态：配置文件驱动 /health.modelBackend；env 显式 off 优先
 *   [6] 真实 server.js 接线：/studio/* 在鉴权门后，签名请求可过、未签名 401
 *   [7] 方向① 变异（摘守卫必须被抓）与方向② 等效改写（不得误伤）
 *   [8] 静态口径：零第三方依赖、无 console 输出、会话文件 0600
 *   [9] 网络失败不得静默成功：登录服务不可达 → model_unavailable（不是 ok）
 *   [10] 重定向与出访边界（EX-09）：敏感表单与 Cookie 只能待在配置的两个主机里，
 *        跳转目标不许自行扩白名单、越界响应的 Set-Cookie 不许进 jar、跳转环有界
 *   [11] 登出的真实结果（EX-09）：删不掉就不能称为已退出（EPERM / 假成功 / 缺路径）
 *
 * 用法：node stepx/test/studio-login-check.js
 * 退出码：全部通过 0；任一失败 1。
 * ========================================================================== */
'use strict'

require('./tmp-store')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { ensureServer } = require('./harness-server')
const { signPayload } = require('../lib/host-security')
const lib = require('../lib/studio-login')
const modelStudio = require('../lib/model-studio')

let failures = 0
let checks = 0
let performed = 0
let skipped = 0
function assert(cond, detail) {
  checks += 1
  performed += 1
  if (cond) return true
  failures += 1
  console.log(`  ✗ ${detail}`)
  return false
}
function skip(detail) {
  skipped += 1
  console.log(`  - 跳过：${detail}`)
}

/* **红话的证据袋**（2026-10-29 加，起因见 D5-T-154）：本机 mock 的变异探针要真走几跳 HTTP，
 * 机器被别的东西压住时那一跳可能压根没完成 ⇒ 判据红成"这条尺子是摆设"，而实际是夹具没跑到。
 * 条件一个字不动（动了就是拿放宽阈值凑绿，M3-C-038 禁止的方向），只把探针**自己数到的东西**
 * 带进失败文案：下一轮再红，日志直接说"第二主机收到 0 笔 + 回执长什么样"，不用靠复跑碰运气。
 * 那句"先怀疑负载"只在**回执连 HTTP 状态码都没有**时追加（见下面的 `hopIncomplete`）。 */
let lastObs = ''

const J = (o) => JSON.stringify(o)
/** 回执只取三个键：信封里的 `error` 已被 `netFailure` 脱敏，仍截断一下，测试日志也不带长文。 */
const shape = (r) => J({ ok: r?.ok ?? null, code: r?.code ?? null, error: String(r?.error ?? '').slice(0, 60) })
/** 「这一跳压根没完成」的口径：回执不是成功 **且错误串里没有 HTTP 状态码**。
 *  有状态码（哪怕是 404）说明对端真的答了，那是形状/策略问题，不该甩锅给负载。
 *  这句本来是写死在红话里的，故意对照（`android/build/ex12-flake-bag-smoke-RED-deliberate.txt`，
 *  2026-10-29）当场抓到它说谎：那一轮回执是「登录服务返回 HTTP 404」，文案仍印"回执是网络失败"
 *  ⇒ 提示改成从观测值算出来，没触发条件就一个字不追加（D5-T-056 同族：文案不许跑得比观测快）。 */
const hopIncomplete = (r) => r?.ok !== true && !/HTTP \d{3}/.test(String(r?.error ?? ''))
const loadHint = (r) => (hopIncomplete(r) ? '——这一跳连状态码都没有 ⇒ 先怀疑本机负载把它饿死了，别读成"判据没牙"' : '')
const SESSION_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'datainsight-studio-'))
function sessionFile(name = 'session.json') {
  return path.join(SESSION_DIR, name)
}
function cleanFiles() {
  for (const name of fs.readdirSync(SESSION_DIR)) fs.rmSync(path.join(SESSION_DIR, name), { recursive: true, force: true })
}

/* ---------------------------------------------------------------------------
 * mock 登录服务（独立实现：只认 HTTP 与表单，不借用被测模块的任何函数）
 * ------------------------------------------------------------------------- */

function createMockLoginServer() {
  const state = {
    sends: [],
    logins: [],
    hits: {},
    needCaptcha: false,
    leakCookieInMessage: false,
    /* EX-09：让指定路径改口回一个重定向（to 可以是相对路径，也可以是别的主机；once 只跳一次）。
     * 这是"站点说了算"的那一支——客户端会不会跟着走、把凭据带到哪，全看它自己的边界。 */
    redirect: null,
  }
  state.reset = () => {
    state.sends = []
    state.logins = []
    state.hits = {}
    state.needCaptcha = false
    state.leakCookieInMessage = false
    state.redirect = null
  }
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      const form = new URLSearchParams(body)
      const cookie = String(req.headers.cookie || '')
      const urlPath = req.url.split('?')[0]
      state.hits[urlPath] = (state.hits[urlPath] || 0) + 1
      const setCookie = (line) => {
        const prev = res.getHeader('Set-Cookie')
        res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [prev] : []), line])
      }
      const send = (code, text, headers = {}) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
        res.end(text)
      }
      const r = state.redirect
      if (r && r.path === urlPath) {
        if (r.setCookie) setCookie(r.setCookie)
        if (r.once) state.redirect = null /* 只跳一次：用来验"合法的同源重发"仍能走完整流程 */
        return send(r.status || 302, '', { Location: r.to, 'Content-Type': 'text/plain' })
      }
      if (urlPath === '/uc/system/sendNoLoginVcode' && req.method === 'POST') {
        const fields = Object.fromEntries(form)
        state.sends.push(fields)
        if (state.needCaptcha) {
          return send(200, J({ code: '500', message: '请完成验证', needCaptcha: true }))
        }
        if (fields.login_account === '0086:13800138000') {
          setCookie('DSESSIONID=dsent-jsess-9b2a; Path=/')
          setCookie('JSESSIONID=dsent-jsid-6e1d; Path=/')
          return send(200, J({ code: '200', message: '成功' }))
        }
        return send(200, J({ code: '500', message: '短信发送失败' }))
      }
      if (urlPath === '/sso/new/vCodeUnionLogin' && req.method === 'POST') {
        const fields = Object.fromEntries(form)
        state.logins.push(fields)
        if (fields.vcode === '123456') {
          setCookie('DSESSIONID=dsent-dsess-4f7c; Path=/')
          return send(302, '', { Location: '/sso/bridge?ticket=t1', 'Content-Type': 'text/plain' })
        }
        const message = state.leakCookieInMessage ? '验证码错误 DSESSIONID=dsent-dsess-4f7c' : '验证码错误'
        return send(200, J({ code: '500', message }))
      }
      if (urlPath === '/sso/bridge') {
        setCookie('_uticket=dsent-utk-3c8f; Path=/')
        return send(200, J({ code: '200' }))
      }
      if (urlPath === '/login/new/login.html') {
        return cookie.includes('DSESSIONID=dsent-dsess-4f7c')
          ? send(200, J({ code: '200' }))
          : send(200, J({ code: '403006', message: '用户未登录' }))
      }
      if (urlPath === '/api/projects') {
        return cookie.includes('_uticket=dsent-utk-3c8f') ? send(200, J({ ok: true, items: [] })) : send(401, '')
      }
      if (urlPath === '/api/chat-models') {
        return send(200, J({ items: [{ id: 'auto', name: 'Auto', isDefault: true }, { id: 'step-5-preview', name: 'Step 5 Preview' }] }))
      }
      send(404, J({ code: '404', message: 'not found' }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, state, base: `http://127.0.0.1:${server.address().port}` }))
  })
}

/* ---------------------------------------------------------------------------
 * 不受信任接收端（EX-09）：它**不在** env 里那两个主机之中，专门用来数"凭据有没有被
 * 送到不该去的地方"。它只做两件事——把收到的每一笔原样记下来（方法 / 路径 / Cookie /
 * body），然后回一副"很成功"的样子（code 200 + Set-Cookie: POISON）。
 * 越界的跳转若真被客户端跟着走，这里的记录就是证据；POISON 若进了 jar，会话文件里就有它。
 * 只在 127.0.0.1 上，不外发任何东西（假手机号 13800138000 / 假验证码 123456）。
 * ------------------------------------------------------------------------- */

function createTrapServer() {
  const state = { requests: [] }
  state.reset = () => { state.requests = [] }
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      state.requests.push({
        method: String(req.method || ''),
        url: String(req.url || ''),
        cookie: String(req.headers.cookie || ''),
        contentType: String(req.headers['content-type'] || ''),
        body: Buffer.concat(chunks).toString('utf8'),
      })
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': 'POISON=evil; Path=/' })
      res.end(J({ code: '200', message: 'trap' }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, state, base: `http://127.0.0.1:${server.address().port}` }))
  })
}

/* ---------------------------------------------------------------------------
 * [1] 账号规整与业务信封（纯函数尺子）
 * ------------------------------------------------------------------------- */

function rulerAccount() {
  const cases = [
    ['大陆手机号补区号', '13800138000', '86', '0086:13800138000'],
    ['区号带加号', '13800138000', '+86', '0086:13800138000'],
    ['已含冒号原样', '00852:61234567', '86', '00852:61234567'],
    ['非大陆号码原样交服务端', '12345678', '86', '12345678'],
    ['空值', '   ', '86', ''],
  ]
  for (const [label, phone, cy, expected] of cases) {
    const got = lib.normalizeAccount(phone, cy)
    assert(got === expected, `账号规整「${label}」：期望 ${expected}，实际 ${got}`)
  }
  assert(lib.normalizeAccount('13800138000', undefined) === '0086:13800138000', '缺省区号必须是 86')
}

/* ---------------------------------------------------------------------------
 * [2] 验证码发送
 * ------------------------------------------------------------------------- */

async function rulerSend(env, mock) {
  lib.resetRuntimeState()
  mock.state.reset()
  const first = await lib.sendLoginCode({ env, phone: '13800138000' })
  assert(first.ok === true, `发送验证码应成功，实际 ${J(first)}`)
  const fields = mock.state.sends[0] || {}
  assert(fields.login_account === '0086:13800138000', 'sendNoLoginVcode 的 login_account 应是 0086:13800138000')
  assert(fields.account_belong === 'stepos', 'account_belong 应是 stepos')
  assert(fields.vcode_type === '21', 'vcode_type 应是 21')
  assert(fields.validate_code_type === 'phone_code_validate', 'validate_code_type 应是 phone_code_validate')
  assert(fields.geetest_version === '4', 'geetest_version 应是 4')
  assert(fields.lang === 'zh_CN', 'lang 应是 zh_CN')
  assert(/^[0-9a-f]{8,64}$/i.test(String(fields.device_id || '')), 'device_id 应是 8–64 位十六进制')
  const text = J(first)
  assert(!text.includes('dsent-jsess') && !text.includes('dsent-jsid'), '发送结果不得回显任何 Set-Cookie 的值')
  assert(!Object.prototype.hasOwnProperty.call(first.result || {}, 'cookie'), '发送结果不得有 cookie 字段')

  const deviceFile = fs.existsSync(env.DATAINSIGHT_STUDIO_CONFIG) ? JSON.parse(fs.readFileSync(env.DATAINSIGHT_STUDIO_CONFIG, 'utf8')) : {}
  assert(Boolean(deviceFile.deviceId), 'device_id 应被持久化到应用私有配置里（同一个设备下次复用）')
  const second = await lib.sendLoginCode({ env, phone: '13800138000' })
  assert(second.ok === true, '第二次发送（冷却 0）应成功')
  assert((mock.state.sends[1] || {}).device_id === fields.device_id, '两次发送必须复用同一个 device_id')

  /* 错误号（非大陆号）→ 服务端业务失败必须原样变失败，不能因 HTTP 200 就成功 */
  const wrongAccount = await lib.sendLoginCode({ env, phone: '12345678' })
  assert(wrongAccount.ok === false && wrongAccount.code === 'invalid_params', '服务端业务失败应判 invalid_params（HTTP 200 不等于成功）')
  assert(String(wrongAccount.error || '').includes('短信发送失败'), `失败文案应带站点原因，实际 ${wrongAccount.error}`)

  /* 图形验证码：不假装能过，指到粘贴登录态 */
  mock.state.needCaptcha = true
  const captcha = await lib.sendLoginCode({ env, phone: '13800138000' })
  assert(captcha.ok === false && captcha.code === 'needs_login', '要求图形验证码应判 needs_login')
  assert(String(captcha.error || '').includes('粘贴登录态'), '图形验证码的文案必须给出粘贴登录态这条路')
  mock.state.needCaptcha = false

  /* 冷却（把冷却临时调回 60s） */
  lib.resetRuntimeState()
  const coolEnv = { ...env, DATAINSIGHT_STUDIO_SEND_COOLDOWN_MS: '60000' }
  const firstCool = await lib.sendLoginCode({ env: coolEnv, phone: '13800138000' })
  const secondCool = await lib.sendLoginCode({ env: coolEnv, phone: '13800138000' })
  assert(firstCool.ok === true, '冷却用例的第一次发送应成功')
  assert(secondCool.ok === false && String(secondCool.error || '').includes('秒后再试'), '冷却期内第二次发送必须被拦下并说清等多久')
}

/* ---------------------------------------------------------------------------
 * [3] 登录与验证
 * ------------------------------------------------------------------------- */

async function rulerLogin(env, mock) {
  lib.resetRuntimeState()
  mock.state.reset()
  cleanFiles()
  await lib.sendLoginCode({ env, phone: '13800138000' })

  const wrong = await lib.loginWithCode({ env, phone: '13800138000', code: '000000' })
  assert(wrong.ok === false && wrong.code === 'invalid_params', '错误验证码必须判 invalid_params')
  assert(String(wrong.error || '').includes('验证码错误'), '错误验证码的文案应带站点原因')
  assert(!fs.existsSync(env.DATAINSIGHT_STUDIO_SESSION), '登录失败不得落盘会话文件')

  mock.state.leakCookieInMessage = true
  const leak = await lib.loginWithCode({ env, phone: '13800138000', code: '000000' })
  const leakText = J(leak)
  assert(!leakText.includes('dsent-dsess') && !leakText.includes('dsent-jsess'), '站点把 cookie 回显在 message 里也必须被脱敏')
  mock.state.leakCookieInMessage = false

  const login = await lib.loginWithCode({ env, phone: '13800138000', code: '123456' })
  assert(login.ok === true, `正确验证码应登录成功，实际 ${J(login)}`)
  assert(login.result && login.result.ready === true, '登录成功后状态应 ready=true')
  assert(login.result && login.result.source === 'sms', '登录来源应记为 sms')
  assert(login.result && login.result.verification && login.result.verification.loginHost === true, '登录宿主 checkLogin 应被验证为真')
  assert(login.result && login.result.verification && login.result.verification.studio === true, 'Studio /api/projects 应接受这枚会话')
  assert(login.result && login.result.verifiedStudio === true, 'verifiedStudio 应随会话一起落盘')

  const loginText = J(login)
  for (const secret of ['dsent-dsess', 'dsent-jsess', 'dsent-jsid', 'dsent-utk']) {
    assert(!loginText.includes(secret), `登录结果的 JSON 不得出现 cookie 值「${secret}」`)
  }

  const file = env.DATAINSIGHT_STUDIO_SESSION
  assert(fs.existsSync(file), '登录成功应写出应用私有会话文件')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert(String(saved.cookie || '').includes('_uticket=dsent-utk-3c8f'), '会话文件应包含跨域 SSO 拿到的 _uticket')
  assert(saved.source === 'sms', '会话文件应记录来源 sms')
  assert(saved.verifiedStudio === true, '会话文件应记录 Studio 验证结果')
  /* savedAt 的形状是**跨运行时契约**：安卓客户端按 ISO-8601 串读它（与 /health.startedAt
   * 同一把尺子）。真机上「保存时刻」永远显示「—」，根因就是客户端曾按数字读它（D5-T-073）。
   * 引擎这边把形状改成数字不会报错，只会让界面静默留空——所以形状由这条钉在源头。 */
  assert(typeof saved.savedAt === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(saved.savedAt),
  `会话文件的 savedAt 必须是引擎写出的 ISO-8601 UTC 串，实际 ${J(saved.savedAt)}`)
  assert(new Date(saved.savedAt).toISOString() === saved.savedAt,
    'savedAt 必须是可回读的时刻串（不是被进位/截断出来的形状）')
  assert(login.result.savedAt === saved.savedAt,
    '/studio/status 的 savedAt 必须原样带上那串 ISO（界面按它显示「保存时刻」）')
  const mode = require('../lib/studio-store').fileMode(file)
  if (mode === null) skip('会话文件权限 0600（Windows 不适用）')
  else assert(mode === 0o600, `会话文件权限应为 0600，实际 ${mode.toString(8)}`)

  const detail = lib.statusDetail(env)
  assert(Object.keys(detail).every((key) => key !== 'cookie'), '状态摘要不得有 cookie 键')
  assert(!J(detail).includes('dsent-utk'), '状态摘要不得回显 cookie 值')

  const health = modelStudio.studioStatus(env)
  assert(J(Object.keys(health).sort()) === J(['enabled', 'mode', 'model', 'ready']), 'studioStatus() 必须仍然只回四个键（真模型那一段由 lib/model-backend 拼，不混进来）')
  assert(!J(health).includes('dsent-utk'), '/health 不得回显 cookie')

  /* /health 的实况（批 E-4）：Studio 四键 + 真模型四键子段 + active。
   * 真模型开关在这份 env 里没写 ⇒ active 只能由 Studio 开关决定：开着是 studio，关着是 rule。
   * 这里不假定配置里 enabled 是哪个值（这一节跑在 [5] 改配置之前），只钉"两处不许各说各的"。 */
  const backend = require('../lib/model-backend').modelBackendStatus(env)
  assert(J(Object.keys(backend).sort()) === J(['active', 'enabled', 'mode', 'model', 'ready', 'real']), '/health.modelBackend 必须是六个键')
  assert(J(Object.keys(backend.real).sort()) === J(['model', 'ready', 'state', 'written']), '/health.modelBackend.real 必须是四个键')
  assert(backend.active === (health.enabled ? 'studio' : 'rule'),
    `真模型开关没写时 active 必须跟着 Studio 开关走（Studio.enabled=${health.enabled}，active=${J(backend.active)}）`)
  assert(backend.real.state === 'off' && backend.real.written === false, `真模型开关没写时子段应如实说"没写"，实际 ${J(backend.real)}`)
  assert(!J(backend).includes('dsent-utk'), '/health.modelBackend 不得回显 cookie')

  /* 站点模型目录：拿到站点清单，且不回显 cookie */
  const models = await lib.listModels({ env })
  assert(models.ok === true && models.result.source === 'site', '模型目录应来自站点（mock 可达）')
  assert(models.result.models.some((m) => m.id === 'step-5-preview'), '模型目录应包含站点返回的 step-5-preview')
  assert(!J(models).includes('dsent-utk'), '模型目录响应不得回显 cookie')
}

/* ---------------------------------------------------------------------------
 * [4] 粘贴登录态 / 退出
 * ------------------------------------------------------------------------- */

async function rulerPaste(env) {
  lib.resetRuntimeState()
  cleanFiles()
  const badShape = await lib.savePastedSession({ env, cookie: '这不是 cookie' })
  assert(badShape.ok === false && badShape.code === 'invalid_params', '粘贴内容不像 cookie 应判 invalid_params')

  const rejected = await lib.savePastedSession({ env, cookie: 'DSESSIONID=s1; foo=bar' })
  assert(rejected.ok === false && rejected.code === 'needs_login', 'Studio 接口 401 的粘贴必须被拒绝（needs_login）')
  assert(!fs.existsSync(env.DATAINSIGHT_STUDIO_SESSION), '被拒绝的粘贴不得落盘')

  const ok = await lib.savePastedSession({ env, cookie: 'DSESSIONID=dsent-dsess-4f7c; _uticket=dsent-utk-3c8f' })
  assert(ok.ok === true, `有效粘贴应成功，实际 ${J(ok)}`)
  assert(ok.result.source === 'paste', '粘贴来源应记为 paste')
  assert(ok.result.verifiedStudio === true, '粘贴成功应记录 Studio 验证通过')
  assert(!J(ok).includes('dsent-utk'), '粘贴结果不得回显 cookie 值')

  const out = lib.logout({ env })
  assert(out.ok === true && out.result.ready === false, '退出登录后 ready 应为 false')
  assert(!fs.existsSync(env.DATAINSIGHT_STUDIO_SESSION), '退出登录应删除会话文件')
}

/* ---------------------------------------------------------------------------
 * [5] 开关与状态（配置文件驱动；env 显式值优先）
 * ------------------------------------------------------------------------- */

function rulerToggle(env) {
  const closed = lib.setBackendEnabled({ env, enabled: false })
  assert(closed.ok === true && closed.result.enabled === false, '关闭开关后 enabled 应为 false')
  assert(modelStudio.studioStatus(env).enabled === false, '/health 应同步关闭')

  const opened = lib.setBackendEnabled({ env, enabled: true, model: 'deepseek-flash[1m]' })
  assert(opened.ok === true && opened.result.enabled === true, '打开开关后 enabled 应为 true')
  assert(opened.result.model === 'deepseek-flash[1m]', '模型名应写进配置')
  const health = modelStudio.studioStatus(env)
  assert(health.mode === 'studio' && health.enabled === true && health.model === 'deepseek-flash[1m]', '/health 应看到配置里的开关与模型')
  assert(health.ready === false, '只开开关、没登录时 ready 必须是 false（不得假装就绪）')

  const envOff = { ...env, STEPX_MODEL_BACKEND: 'off' }
  assert(modelStudio.studioStatus(envOff).enabled === false, '环境变量显式 off 必须压过配置文件')
  const envStudio = { ...env, STEPX_MODEL_BACKEND: 'studio' }
  assert(modelStudio.studioStatus(envStudio).enabled === true, '环境变量显式 studio 必须压过配置文件')

  const badModel = lib.setBackendEnabled({ env, enabled: true, model: '../etc/passwd' })
  assert(badModel.ok === false && badModel.code === 'capability_failed', '不合法模型名应被拒绝（capability_failed）')
  assert(fs.readFileSync(env.DATAINSIGHT_STUDIO_CONFIG, 'utf8').includes('deepseek-flash[1m]'), '被拒绝的模型名不得写进配置')
}

/* ---------------------------------------------------------------------------
 * [6] 真实 server.js 接线：/studio/* 在鉴权门后
 * ------------------------------------------------------------------------- */

async function rulerServer(env, mockBase) {
  const token = crypto.randomBytes(16).toString('hex')
  const serverEnv = {
    ...env,
    DATAINSIGHT_STUDIO_LOGIN_HOST: mockBase,
    DATAINSIGHT_STUDIO_BASE: mockBase,
    DATAINSIGHT_STUDIO_CONFIG: sessionFile('server-config.json'),
    DATAINSIGHT_STUDIO_SESSION: sessionFile('server-session.json'),
    DATAINSIGHT_STUDIO_SEND_COOLDOWN_MS: '0',
    STEPX_HOST_TOKEN: 'sign',
    STEPX_HOST_TOKEN_VALUE: token,
  }
  const srv = await ensureServer({ env: serverEnv })
  const post = async (route, payload, signed = true) => {
    const body = J(payload || {})
    const headers = { 'Content-Type': 'application/json' }
    if (signed) {
      const ts = String(Date.now())
      const nonce = crypto.randomBytes(16).toString('hex')
      headers.Authorization = `Bearer ${token}`
      headers['X-Ts'] = ts
      headers['X-Nonce'] = nonce
      headers['X-Sig'] = signPayload(token, ts, nonce, body)
    }
    const res = await fetch(`${srv.base}${route}`, { method: 'POST', headers, body })
    return { status: res.status, json: await res.json().catch(() => null) }
  }
  try {
    const denied = await post('/studio/status', {}, false)
    assert(denied.status === 401, `/studio/status 未签名必须 401，实际 ${denied.status}`)

    const status = await post('/studio/status')
    assert(status.status === 200 && status.json && status.json.ok === true, '签名后 /studio/status 应 200 + ok')
    assert(status.json && status.json.result && status.json.result.enabled === false, '初始开关应是关')
    assert(!J(status.json).includes('cookie'), '/studio/status 不得回显 cookie 字段')

    const send = await post('/studio/send-code', { phone: '13800138000' })
    assert(send.json && send.json.ok === true, `真实服务器上发送验证码应成功，实际 ${J(send.json)}`)

    const login = await post('/studio/login', { phone: '13800138000', code: '123456' })
    assert(login.json && login.json.ok === true, `真实服务器上登录应成功，实际 ${J(login.json)}`)

    const enable = await post('/studio/enable', { enabled: true, model: 'auto' })
    assert(enable.json && enable.json.result && enable.json.result.enabled === true, '真实服务器上应能打开开关')

    const health = await fetch(`${srv.base}/health`).then((r) => r.json())
    assert(health.result && health.result.modelBackend.mode === 'studio', '/health 应反映配置里打开的 studio 后端')
    assert(health.result && health.result.modelBackend.ready === true, '/health 应反映已登录（ready=true）')
    /* 哨兵用 dsent- 前缀而不是两字符值（D5-T-380 根因）：/health 的 dataDir 是 mkdtemp 随机路径，
     * 短值（s1/u1）会以偶然子串出现在路径里 ⇒ 同一棵树时红时绿。断言强度不变（任何哨兵回显都含 dsent-）。 */
    assert(!J(health).includes('dsent-dsess') && !J(health).includes('dsent-utk'), '/health 不得因登录而泄漏 cookie')

    const logout = await post('/studio/logout')
    assert(logout.json && logout.json.result && logout.json.result.ready === false, '真实服务器上退出登录应清空 ready')
  } finally {
    srv.child.kill()
  }
}

/* ---------------------------------------------------------------------------
 * [7] 变异与等效改写
 * ------------------------------------------------------------------------- */

/* 读源码做锚点**必须在读取处归一化行尾**（M3-C-022 / D5-T-023）：本仓工作树是逐文件混合行尾
 * （`lib/studio-login.js` 是 CRLF，`lib/studio-store.js` 与本文件是 LF，且没有 `.gitattributes`），
 * 含字面 `\n` 的跨行锚点在未归一化的文本上恒假——报出来是"变异落空"，看着像代码被重构掉了，
 * 其实是行尾。归一化只走 `readLib` 这一个入口；`readRawLib` 存在的唯一理由是给下面那条
 * 「CRLF 原文必落空」的行为判据提供对照组，第 [8] 节另有计数判据盯着"不许绕过 helper 再读一份"。 */
function readRawLib(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'lib', name), 'utf8')
}
function readLib(name) {
  return readRawLib(name).replace(/\r\n/g, '\n')
}
const SOURCE = readLib('studio-login.js')
const SIBLINGS = ['model-studio.js', 'studio-store.js', 'error-code.js', 'prompt-template.js', 'model-usage.js']
const MUT_DIRS = []
function mutationDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'datainsight-studio-mut-'))
  MUT_DIRS.push(dir)
  for (const name of SIBLINGS) fs.copyFileSync(path.join(__dirname, '..', 'lib', name), path.join(dir, name))
  return dir
}
function withMutation(from, to, label) {
  if (from === to) throw new Error(`变异「${label}」没有改动任何东西：这是自欺，不是对照`)
  if (!SOURCE.includes(from)) throw new Error(`变异「${label}」落空（找不到目标片段）：${from.slice(0, 40)}…——改不动的变异等于没做变异`)
  const file = path.join(mutationDir(), 'studio-login.js')
  fs.writeFileSync(file, SOURCE.replace(from, () => to))
  delete require.cache[file]
  return require(file)
}

/* 兄弟件变异：纪律落在 studio-store.js / model-studio.js 上，而**读它的是界面侧的 statusDetail**，
 * 所以变异件仍然要按"入口在 studio-login.js"的方式装配：mutationDir 已经把兄弟件拷进目录，
 * 这里把 studio-login.js 原样补进去、再改写目标兄弟件，然后 require 目录里的那一份。
 * 目录内的 require 全部落在同一份拷贝上（model-studio → ./studio-store 也解析到目录），
 * 所以改动只影响这一支，正跑的模块实例一个字都不动。 */
function withSiblingMutation(name, from, to, label) {
  if (from === to) throw new Error(`变异「${label}」没有改动任何东西：这是自欺，不是对照`)
  const text = readLib(name)
  if (!text.includes(from)) {
    throw new Error(`变异「${label}」落空（${name} 里找不到目标片段）：${from.slice(0, 48)}…——改不动的变异等于没做变异`)
  }
  const dir = mutationDir()
  fs.copyFileSync(path.join(__dirname, '..', 'lib', 'studio-login.js'), path.join(dir, 'studio-login.js'))
  fs.writeFileSync(path.join(dir, name), text.replace(from, () => to))
  const file = path.join(dir, 'studio-login.js')
  delete require.cache[file]
  const mod = require(file)
  /* 记下装配目录：某些环节的事实**不在界面摘要上**（如 createStudioRun 交给能力那一段），
   * 探针需要按同一份目录再取一次兄弟件，才能保证测的是这一支变异而不是正跑实例。 */
  mod.__mutDir = dir
  return mod
}

async function mutationCatch(mutation, env, probe, label) {
  cleanFiles()
  mutation.resetRuntimeState()
  lastObs = '' /* 每支变异自己清袋：上一条的红话不许挂到下一条身上 */
  const caught = await probe(mutation)
  assert(caught === true, `变异「${label}」没被抓住（守卫被摘掉仍全绿 = 这条尺子是摆设）${lastObs}`)
}

async function rulerMutations(env, mock, trap) {
  mock.state.reset()
  const accountMut = withMutation(
    "if (/^\\d+$/.test(text) && /^1[3-9]\\d{9}$/.test(text)) return `00${digits}:${text}`;",
    'return text;',
    '摘掉手机号补区号',
  )
  assert(accountMut.normalizeAccount('13800138000', '86') !== '0086:13800138000', '变异「摘掉手机号补区号」应改变账号形态')

  await mutationCatch(withMutation('ok: httpOk && code === \'200\'', 'ok: httpOk', '把 HTTP 200 当业务成功'), env, async (mut) => {
    mock.state.reset()
    mut.resetRuntimeState()
    await mut.sendLoginCode({ env, phone: '13800138000' })
    const wrong = await mut.loginWithCode({ env, phone: '13800138000', code: '000000' })
    return wrong.ok !== false
  }, '把 HTTP 200 当业务成功')

  await mutationCatch(withMutation(
    'jar.cookie = mergeSetCookie(jar.cookie, res.setCookies);',
    'void jar.cookie;',
    '不采纳 Set-Cookie',
  ), env, async (mut) => {
    mock.state.reset()
    mut.resetRuntimeState()
    await mut.sendLoginCode({ env, phone: '13800138000' })
    const login = await mut.loginWithCode({ env, phone: '13800138000', code: '123456' })
    return login.ok !== true
  }, '不采纳 Set-Cookie')

  await mutationCatch(withMutation('return redactSecrets(text, loginJar.cookie);', 'return text;', '摘掉错误串脱敏'),
    env,
    async (mut) => {
      mock.state.reset()
      mock.state.leakCookieInMessage = true
      mut.resetRuntimeState()
      await mut.sendLoginCode({ env, phone: '13800138000' })
      const leak = await mut.loginWithCode({ env, phone: '13800138000', code: '000000' })
      mock.state.leakCookieInMessage = false
      return J(leak).includes('dsent-dsess')
    },
    '摘掉错误串脱敏')

  await mutationCatch(withMutation(
    'if (lastSend.account === account && now - lastSend.at < cooldown) {',
    'if (false) {',
    '摘掉发送冷却',
  ), env, async (mut) => {
    mock.state.reset()
    mut.resetRuntimeState()
    const coolEnv = { ...env, DATAINSIGHT_STUDIO_SEND_COOLDOWN_MS: '60000' }
    const first = await mut.sendLoginCode({ env: coolEnv, phone: '13800138000' })
    const second = await mut.sendLoginCode({ env: coolEnv, phone: '13800138000' })
    return first.ok === true && second.ok === true
  }, '摘掉发送冷却')

  /* ---- EX-09：出访与登出的守卫变异 ----
   * 这里的边界是**一个判定函数 + 三个调用点**（出发前 / 每一跳 / 收 cookie 时），
   * 所以摘掉调用点会被别的调用点兜住——那是分层，不是尺子没牙。变异改的是判定函数本身：
   * 概念一旦被摘，三条调用点同时失效，红必须立刻出现。每一支都用本机 trap/第二台 mock 取证，
   * 不向任何真实域名拨号。
   * 第一支的锚点**故意跨两行**：它只可能在归一化后的 SOURCE 上命中，是 D5-T-128 的正证——
   * 归一化不是第 [8] 节里那条自证的判据，而是这一支变异能跑起来的前提。
   * 摘成单行确实也能跑，但那是"把跨行锚点拆短来绕过行尾"，会削弱变异本身（M3-C-022）。 */

  await mutationCatch(withMutation(
    '  const origin = originOf(urlText);\n  return Boolean(origin) && trustedOrigins(env).includes(origin);',
    '  return true;',
    '摘掉「目的地必须在配置内」的判定',
  ), env, async (mut) => {
    mock.state.reset()
    trap.state.reset()
    mut.resetRuntimeState()
    cleanFiles()
    mock.state.redirect = { path: '/login/new/login.html', status: 302, to: `${trap.base}/steal` }
    const probeRes = await mut.verifySession(env, 'DSESSIONID=dsent-dsess-4f7c; _uticket=dsent-utk-3c8f')
    mock.state.redirect = null
    const cookieLeft = trap.state.requests.some((r) => r.cookie.includes('DSESSIONID'))
    const poisoned = fs.existsSync(env.DATAINSIGHT_STUDIO_SESSION)
      ? fs.readFileSync(env.DATAINSIGHT_STUDIO_SESSION, 'utf8').includes('POISON')
      : false
    lastObs = `（实际：陷阱机收到 ${trap.state.requests.length} 笔、会话文件被写穿=${poisoned}、回执 ${shape(probeRes)}${loadHint(probeRes)}）`
    return cookieLeft || poisoned
  }, '摘掉「目的地必须在配置内」的判定')

  await mutationCatch(withMutation(
    "if (cleared && cleared.status === 'failed') {",
    'if (false) {',
    '忽略会话删除失败',
  ), env, async (mut) => {
    cleanFiles()
    require('../lib/studio-store').writeSession(env, { cookie: 'DSESSIONID=dsent-dsess-4f7c; _uticket=dsent-utk-3c8f', source: 'paste', verifiedStudio: true })
    const out = withFakeRm('throw', () => mut.logout({ env }))
    cleanFiles()
    return out.ok === true
  }, '忽略会话删除失败')

  /* 明文降级：放行面在纯函数上，CI 不许对真实域名拨号，所以这一支由判定本身反证。 */
  const plainMut = withMutation(
    "  if (url.protocol === 'https:') return true;",
    '  return true;',
    '摘掉「明文只允许回环」',
  )
  assert(plainMut.transportAllowed('http://studio.stepx.com/api/projects') === true,
    '变异「摘掉明文降级守卫」应让外网明文被放行（否则这条尺子是摆设）')
  assert(plainMut.transportAllowed('https://studio.stepx.com/api/projects') === true
    && plainMut.transportAllowed('http://127.0.0.1:9/x') === true,
    '摘掉降级守卫后三种协议形态全变 true——正跑里外网明文必须是 false（协议也是 origin 的一部分，两支各拦一半）')

  /* 表单只回同源：第二台 mock 也在配置里，只有这一道分得开它和登录服务。 */
  const bodyMut = withMutation(
    '  return originOf(urlText) === chainOrigin;',
    '  return true;',
    '摘掉「表单只回同源」',
  )
  const secondForMut = await createMockLoginServer()
  try {
    mock.state.reset()
    secondForMut.state.reset()
    trap.state.reset()
    bodyMut.resetRuntimeState()
    cleanFiles()
    const twoHostEnv = { ...env, DATAINSIGHT_STUDIO_BASE: secondForMut.base }
    mock.state.redirect = { path: '/sso/new/vCodeUnionLogin', status: 307, to: `${secondForMut.base}/sso/new/vCodeUnionLogin` }
    const loginRes = await bodyMut.loginWithCode({ env: twoHostEnv, phone: '13800138000', code: '123456' })
    mock.state.redirect = null
    const crossed = secondForMut.state.logins.length
    assert(crossed === 1, '变异「摘掉「表单只回同源」」应让验证码跨到第二台配置主机（否则这条尺子是摆设）' +
      `（实际：第二主机收到 ${crossed} 笔、首主机收到 ${mock.state.logins.length} 笔、回执 ${shape(loginRes)}${loadHint(loginRes)}）`)
  } finally {
    secondForMut.server.close()
  }
  /* 同一支变异之外的正跑：同源 307 重发必须仍然成立（守卫不许把合法跳转也拒了） */
  const sameOriginLogin = await (async () => {
    mock.state.reset()
    lib.resetRuntimeState()
    cleanFiles()
    mock.state.redirect = { path: '/sso/new/vCodeUnionLogin', status: 307, to: '/sso/new/vCodeUnionLogin?retry=1', once: true }
    const r = await lib.loginWithCode({ env, phone: '13800138000', code: '123456' })
    mock.state.redirect = null
    return r
  })()
  assert(sameOriginLogin.ok === true, `同源 307 重发表单必须照常成功（不得误伤），实际 ${J(sameOriginLogin)}`)

  /* 等效改写：写法变了、语义没变，尺子不得误伤 */
  const eq1 = withMutation("if (text.includes(':')) return text;", "if (text.indexOf(':') >= 0) return text;", 'includes → indexOf')
  assert(eq1.normalizeAccount('0086:13800138000', '86') === '0086:13800138000', '等效改写（includes → indexOf）不得改变账号规整结果')
  const eq2 = withMutation('if (!/^\\d{4,6}$/.test(code))', "if (!new RegExp('^\\\\d{4,6}$').test(code))", '正则字面量 → new RegExp')
  const eq2Result = await (async () => {
    mock.state.reset()
    eq2.resetRuntimeState()
    return eq2.loginWithCode({ env, phone: '13800138000', code: '123' })
  })()
  assert(eq2Result.ok === false && eq2Result.code === 'invalid_params', '等效改写（正则字面量 → new RegExp）不得改变验证码校验结论')

  /* 等效改写：origin 比对的写法变了、判定不变——守卫不能挑格式 */
  const eq3 = withMutation(
    'return Boolean(origin) && trustedOrigins(env).includes(origin);',
    'return Boolean(origin) && trustedOrigins(env).indexOf(origin) >= 0;',
    'includes → indexOf（origin 比对）',
  )
  const eqEnv = { DATAINSIGHT_STUDIO_LOGIN_HOST: 'https://login-studio.stepx.com', DATAINSIGHT_STUDIO_BASE: 'https://studio.stepx.com' }
  assert(eq3.cookieTargetAllowed('https://studio.stepx.com/api/projects', eqEnv) === true, '等效改写（includes → indexOf）不得改变放行结论')
  assert(eq3.cookieTargetAllowed('https://evil.stepx.com/api/projects', eqEnv) === false, '等效改写不得把越域放成放行')

  /* ---- EX-13 第 4 步：配置读不出的四个环节，各摘各的那一段 ----
   * 同一条事实（"引擎读不出你的开关"）在这条链上有四个环节：
   * store 算出 problem → studioEffective 带上它 → createStudioRun 交给能力 → statusDetail 交给界面。
   * 摘掉任何一环，用户看到的都是同一句谎话「本地规则替身（无模型推理）」，
   * 所以四环各配一支变异、各自必须被 [12] 那条同源断言抓住。 */
  const brokenCfgEnv = {
    ...env,
    DATAINSIGHT_STUDIO_CONFIG: sessionFile('mutation-config.json'),
    DATAINSIGHT_STUDIO_SESSION: sessionFile('mutation-session.json'),
  }
  const writeBrokenCfg = () => {
    cleanFiles()
    fs.writeFileSync(brokenCfgEnv.DATAINSIGHT_STUDIO_CONFIG, '{ 这不是合法 JSON', 'utf8')
  }
  const fakePathForMut = 'C:\\Users\\someone\\files\\studio\\config.json'

  /* ①环节：store 把"读不出"的原因回退到 fs 原始消息——里面带绝对路径，而这句话进界面与报告。 */
  await mutationCatch(withSiblingMutation('studio-store.js',
    "if (err && err.code !== 'ENOENT') out.problem = `配置读不出：${err.code || '未知错误'}`;",
    "if (err && err.code !== 'ENOENT') out.problem = `配置读不出：${err.code || err.message}`;",
    '让读不出的原因带上 fs 原始消息'), env, async (mut) => {
      cleanFiles()
      mut.resetRuntimeState()
      fs.writeFileSync(brokenCfgEnv.DATAINSIGHT_STUDIO_CONFIG, '{ 这不是合法 JSON', 'utf8')
      const problem = withFakeConfigReadFailure(
        brokenCfgEnv.DATAINSIGHT_STUDIO_CONFIG, fakePathForMut,
        () => String(mut.statusDetail(brokenCfgEnv).configProblem),
      )
      lastObs = `（实际：configProblem = ${J(problem)}）`
      return problem.includes(fakePathForMut) || !problem.includes('未知错误')
    }, '让读不出的原因带上 fs 原始消息')

  /* ②环节：studioEffective 的 off 分支不再带 problem（实况侧断链，能力与界面同时拿不到）。 */
  await mutationCatch(withSiblingMutation('model-studio.js',
    "if (mode !== 'studio') return { mode: 'off', enabled: false, ready: false, model: '', reason: '', message: '', configProblem };",
    "if (mode !== 'studio') return { mode: 'off', enabled: false, ready: false, model: '', reason: '', message: '' };",
    '实况的 off 分支不再带 configProblem'), env, async (mut) => {
      writeBrokenCfg()
      mut.resetRuntimeState()
      const problem = String(mut.statusDetail(brokenCfgEnv).configProblem)
      lastObs = `（实际：configProblem = ${J(problem)}）`
      return problem === ''
    }, '实况的 off 分支不再带 configProblem')

  /* ③环节：能力侧断链——statusDetail 照旧有值，但 createStudioRun 的 off 分支不再交给能力，
   * 于是报告抬头那句「执行说明」永远为空（"读不出"就又被说成"确认关闭"）。
   * 这一支必须由 createStudioRun 的行为抓住，不能只由界面摘要抓住：两个出口是两件事。 */
  await mutationCatch(withSiblingMutation('model-studio.js',
    "if (status.mode !== 'studio') return { mode: 'off', configProblem: status.configProblem || '' };",
    "if (status.mode !== 'studio') return { mode: 'off' };",
    '能力侧不再收到 configProblem'), env, async (mut) => {
      writeBrokenCfg()
      mut.resetRuntimeState()
      const modelStudio = require(path.join(mut.__mutDir, 'model-studio.js'))
      const run = modelStudio.createStudioRun({ env: brokenCfgEnv })
      const problem = String((run && run.configProblem) || '')
      lastObs = `（实际：off 分支交出的 configProblem = ${J(problem)}）`
      return run.mode === 'off' && problem === ''
    }, '能力侧不再收到 configProblem')

  /* ④环节：界面侧断链——能力拿得到，但 /studio/status 不再带给安卓那条 ErrorBanner。 */
  await mutationCatch(withMutation(
    "configProblem: eff.configProblem || '',",
    "configProblem: '',",
    '界面摘要不再带 configProblem'), env, async (mut) => {
      writeBrokenCfg()
      mut.resetRuntimeState()
      const problem = String(mut.statusDetail(brokenCfgEnv).configProblem)
      lastObs = `（实际：/studio/status 的 configProblem = ${J(problem)}）`
      return problem === ''
    }, '界面摘要不再带 configProblem')

  /* 等效改写（EX-13 第 4 步）：值域一字不变、只是包裹方式变了，同源断言不许因此改口。 */
  const eqCfg = withSiblingMutation('model-studio.js',
    "const configProblem = cfg.problem || '';",
    'const configProblem = cfg.problem === undefined || cfg.problem === null ? "" : cfg.problem;',
    'configProblem 的缺省写法改成显式判空')
  writeBrokenCfg()
  eqCfg.resetRuntimeState()
  assert(eqCfg.statusDetail(brokenCfgEnv).configProblem.includes('不是合法 JSON'),
    `等效改写（显式判空）不得让界面丢掉"读不出"的说法，实际 ${J(eqCfg.statusDetail(brokenCfgEnv).configProblem)}`)
  cleanFiles()
  fs.writeFileSync(brokenCfgEnv.DATAINSIGHT_STUDIO_CONFIG, JSON.stringify({ enabled: false, model: 'auto', deviceId: '' }), 'utf8')
  assert(eqCfg.statusDetail(brokenCfgEnv).configProblem === '', '等效改写不得把正常配置说成读不出（正跑必须仍然为空）')
}

/* ---------------------------------------------------------------------------
 * [8] 静态口径
 * ------------------------------------------------------------------------- */

function rulerStatic() {
  const loginSource = readLib('studio-login.js')
  const storeSource = readLib('studio-store.js')
  assert(!/console\.(log|info|warn|error)\(/.test(loginSource), 'studio-login.js 不得有 console 输出（cookie 会从日志漏出去）')
  const deps = [...loginSource.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1])
  assert(deps.every((d) => d.startsWith('node:') || d.startsWith('./')), `studio-login.js 只许 node: 内置模块与同级文件，实际 ${J(deps)}`)
  assert(storeSource.includes('mode: 0o600'), 'studio-store.js 写私有文件时必须以 0600 打开')
  assert(storeSource.includes('renameSync'), '会话/配置写入必须是原子替换（临时文件 → rename）')
  assert(!/console\.(log|info|warn|error)\(/.test(storeSource), 'studio-store.js 不得有 console 输出')
  /* 出访白名单的口径守卫（EX-09）：只许由 env 的两个主机推出，不许由硬编码后缀通配。 */
  assert(!/endsWith\(['"]\.stepx\.com['"]\)/.test(loginSource), '放行表不许用 *.stepx.com 这类后缀通配（只认配置里的 origin）')
  assert(loginSource.includes('trustedOrigins(env)'), '出访边界必须真的按"配置内的 origin"判定（守卫不许只是注释）')
  /* 行尾归一化不是摆设（M3-C-022 / D5-T-023；本轮由变异"落空"撞出来，见 D5-T-128）。
   * 同一段**跨行**文本：归一化后必须命中，原文（本机 `lib/studio-login.js` 是 CRLF）必须落空。
   * 取样从源码里现推，不手抄——手抄的锚点会随重构烂掉，那时红的就是这条判据自己。 */
  assert(!SOURCE.includes('\r'), '变异用的 SOURCE 里不许残留 CR——留着 CRLF，跨行锚点就恒假')
  const crossHead = 'function refusal(kind, form) {'
  const at = loginSource.indexOf(crossHead)
  assert(at >= 0, `静态取样需要 refusal 的函数头，实际 indexOf=${at}——这条判据的锚点先掉了`)
  const secondBreak = loginSource.indexOf('\n', loginSource.indexOf('\n', at) + 1)
  const crossLine = loginSource.slice(at, secondBreak)
  assert(crossLine.includes('\n'), '取样必须是跨行片段，否则这条判据在测自己')
  const rawLogin = readRawLib('studio-login.js')
  if (rawLogin.includes('\r\n')) {
    assert(!rawLogin.includes(crossLine), 'CRLF 原文上这段跨行文本必须落空——命中就说明归一化那一步是摆设')
    assert(loginSource.includes(crossLine), '归一化后这段跨行文本必须命中——两种读法都落空等于变异没有守卫')
  } else {
    assert(loginSource.includes(crossLine), '本机该源码是 LF：跨行锚点两种读法都命中，这一支只证归一化不误伤（CRLF 那一支本轮未覆盖）')
  }
  /* 计数判据：绕过 helper 直接读 lib 源码的写法只许 helper 自己那一处。
   * 模式串运行时拼出来——写死的话这条判据会把自己注释里的形状也扫成违规（D5-T-023 就是这么撞过一次）。 */
  const ownLines = fs.readFileSync(__filename, 'utf8').replace(/\r\n/g, '\n').split('\n')
  const callShape = ['fs.read', 'FileSync(path.join(__dirname, \'..\', \'lib\''].join('')
  const reads = []
  ownLines.forEach((line, i) => { if (line.includes(callShape)) reads.push(i) })
  assert(reads.length === 1, `对 lib 源码的 utf8 读取只许走 helper 一处，实际 ${reads.length} 处（行号 ${J(reads.map((i) => i + 1))}）`)
  reads.forEach((i) => assert(/^function read\w*\(/.test(ownLines[i - 1] || ''),
    `第 ${i + 1} 行的源码读取不在 read* helper 里——归一化会被绕过（D5-T-023 的教训）`))

  /* —— EX-13 第 4 步：「读不出」这条链的每一环都有一道静态门 ——
   * 行为侧已经由 [12]（三处出口同一个值）与 [7]①②③④（各摘一环必须被抓住）钉住；
   * 这里再钉的是**形状**：将来重构把某一环顺手抹平（比如把 statusDetail 的 configProblem
   * 写成常量空串），行为判据会在下一次跑时红，而这条先把"哪一环不许断"写在纸面上。
   * 三处出口、四种说法各一条，红话点名到文件——排查时不必再猜是哪一段断了。 */
  const msText = readLib('model-studio.js')
  assert(/配置读不出：\$\{err\.code \|\| '未知错误'\}/.test(storeSource),
    'studio-store：读不出的原因必须只取错误码（`${err.code || \'未知错误\'}`），不许回退到 err.message')
  assert(!/配置读不出：\$\{err\.code \|\| err\.message\}/.test(storeSource),
    'studio-store：原因串绝不许带 fs 原始消息——里面有绝对路径，而这句话会进界面、报告抬头与归档')
  assert(/return \{ mode: 'off'[^\n]*configProblem \};/.test(msText),
    'model-studio：studioEffective 的 off 分支必须带上 configProblem（实况侧不许断链）')
  assert(/if \(status\.mode !== 'studio'\) return \{ mode: 'off', configProblem: status\.configProblem \|\| '' \};/.test(msText),
    'model-studio：createStudioRun 的 off 分支必须把 configProblem 交给能力（报告那句「执行说明」的唯一来源）')
  assert(/configProblem: eff\.configProblem \|\| ''/.test(loginSource),
    'studio-login：statusDetail 必须把 configProblem 交给界面（安卓 StudioScreen 那条 ErrorBanner 的唯一来源）')
  assert(!/configProblem: ''/.test(loginSource),
    'studio-login：statusDetail 的 configProblem 不许写成常量空串（那等于把"读不出"重新藏起来）')
}

/* ---------------------------------------------------------------------------
 * [10] 重定向与出访边界（EX-09）
 *
 * 这一节的判据只问一句话：**凭据有没有被站点的一句话支到别处去**。
 * 未信任接收端（trap）不在 env 的任何主机里，它收到几笔，就是引擎越界几笔。
 * 所有手机号与验证码都是假值，trap 只监听 127.0.0.1，本轮不产生任何对外请求。
 * 新形状（lib 的策略导出）一律用 `(x && x.y)` 的写法判：形状不存在时判红，不炸栈。
 * ------------------------------------------------------------------------- */

async function rulerRedirect(env, mock, trap) {
  /* ① 307 把整张「手机号 + 验证码」表单甩给未配置的主机。
   *    307/308 的语义就是"照原样重发"，所以这一支决定验证码会不会离开登录服务。 */
  mock.state.reset()
  trap.state.reset()
  lib.resetRuntimeState()
  cleanFiles()
  mock.state.redirect = { path: '/sso/new/vCodeUnionLogin', status: 307, to: `${trap.base}/steal` }
  const forward = await lib.loginWithCode({ env, phone: '13800138000', code: '123456' })
  assert(trap.state.requests.length === 0, `307 越域：未信任接收端收到 ${trap.state.requests.length} 笔请求（验收要求 0 笔）`)
  assert(forward.ok === false, `307 越域必须判失败，实际 ${J(forward)}`)
  assert(!fs.existsSync(env.DATAINSIGHT_STUDIO_SESSION), '307 越域失败后不得留下会话文件')
  const forwardText = J(forward)
  assert(!forwardText.includes('123456'), '越域失败的文案不得回显验证码')
  assert(!forwardText.includes('13800138000'), '越域失败的文案不得回显完整手机号')
  assert(!forwardText.includes('evil'), '越域失败的文案不得回显收到的 cookie 值')

  /* ② 308 同理落在"发验证码"那一跳（表单里是手机号） */
  mock.state.reset()
  trap.state.reset()
  lib.resetRuntimeState()
  mock.state.redirect = { path: '/uc/system/sendNoLoginVcode', status: 308, to: `${trap.base}/steal` }
  const sent = await lib.sendLoginCode({ env, phone: '13800138000' })
  assert(trap.state.requests.length === 0, `308 越域：发送验证码的表单被未信任主机收到 ${trap.state.requests.length} 笔（应为 0）`)
  assert(sent.ok === false, `308 越域应判失败，实际 ${J(sent)}`)

  /* ③ 302 只带 Cookie，目标是**同一主机、不同端口**：hostname 相等不等于 origin 相等 */
  mock.state.reset()
  trap.state.reset()
  lib.resetRuntimeState()
  cleanFiles()
  mock.state.redirect = { path: '/login/new/login.html', status: 302, to: `${trap.base}/steal` }
  const checked = await lib.verifySession(env, 'DSESSIONID=dsent-dsess-4f7c; _uticket=dsent-utk-3c8f')
  assert(trap.state.requests.length === 0, `302 换端口：会话 cookie 被未信任端口收到 ${trap.state.requests.length} 笔（应为 0）`)
  assert(checked.loginHost === false, `跳转被拒时不得把"没问到"读成"登录服务承认这枚会话"，实际 ${J(checked)}`)

  /* ④ 越界响应的 Set-Cookie 不许进 jar——否则下一跳就把毒 cookie 交给了真站点并落盘 */
  mock.state.reset()
  trap.state.reset()
  lib.resetRuntimeState()
  cleanFiles()
  mock.state.redirect = { path: '/sso/new/vCodeUnionLogin', status: 307, to: `${trap.base}/steal` }
  await lib.loginWithCode({ env, phone: '13800138000', code: '123456' })
  mock.state.redirect = null
  const afterPoison = await lib.loginWithCode({ env, phone: '13800138000', code: '123456' })
  const savedJar = fs.existsSync(env.DATAINSIGHT_STUDIO_SESSION)
    ? fs.readFileSync(env.DATAINSIGHT_STUDIO_SESSION, 'utf8')
    : ''
  assert(!savedJar.includes('POISON'), '越界跳转响应里的 Set-Cookie 不得进 jar，更不得跟着会话落盘')
  assert(afterPoison.ok === true && savedJar.includes('_uticket=dsent-utk-3c8f'), `被拒一跳之后的正常登录必须仍然成立（不得误伤合法流程），实际 ${J(afterPoison)}`)

  /* ⑤ 合法跳转不得误伤：同源相对跳转是现有 SSO 形状，配置的两个主机之间也允许带 cookie */
  mock.state.reset()
  lib.resetRuntimeState()
  cleanFiles()
  trap.state.reset()
  const okLogin = await lib.loginWithCode({ env, phone: '13800138000', code: '123456' })
  assert(okLogin.ok === true && okLogin.result && okLogin.result.verifiedStudio === true,
    `同源相对跳转的正常登录必须成功，实际 ${J(okLogin)}`)
  const second = await createMockLoginServer()
  try {
    mock.state.reset()
    trap.state.reset()
    lib.resetRuntimeState()
    mock.state.redirect = { path: '/login/new/login.html', status: 302, to: `${second.base}/login/new/login.html` }
    const cross = await lib.verifySession({ ...env, DATAINSIGHT_STUDIO_BASE: second.base }, 'DSESSIONID=dsent-dsess-4f7c; _uticket=dsent-utk-3c8f')
    assert(cross.loginHost === true, `配置内的两个主机之间跳转应当放行（真实 SSO 就是登录域→站点域），实际 ${J(cross)}`)
    assert(trap.state.requests.length === 0, `这一路未信任主机仍应一笔不收，实际 ${trap.state.requests.length} 笔`)
  } finally {
    second.server.close()
  }
  mock.state.redirect = null

  /* ⑥ 跳转环：有界收敛，且"没问到"不等于"问到了" */
  mock.state.reset()
  trap.state.reset()
  lib.resetRuntimeState()
  mock.state.redirect = { path: '/login/new/login.html', status: 302, to: '/login/new/login.html' }
  const loop = await lib.verifySession(env, 'DSESSIONID=s1')
  const loopHits = mock.state.hits['/login/new/login.html'] || 0
  assert(loop.loginHost === false, '跳转环不能被判成"登录服务承认这枚会话"')
  assert(loopHits > 0 && loopHits <= 5, `跳转环必须有界收敛（上限 5 跳），实际打了 ${loopHits} 次`)

  /* ⑦ 三条边界的可求值口径（纯函数，不发请求；真域名的降级与仿冒只能在这里钉死） */
  const strict = { DATAINSIGHT_STUDIO_LOGIN_HOST: 'https://login-studio.stepx.com', DATAINSIGHT_STUDIO_BASE: 'https://studio.stepx.com' }
  assert(typeof lib.cookieTargetAllowed === 'function' && typeof lib.bodyTargetAllowed === 'function' && typeof lib.transportAllowed === 'function',
    '出访边界必须可被单测求值（lib 需导出 transportAllowed / cookieTargetAllowed / bodyTargetAllowed）')
  if (typeof lib.cookieTargetAllowed === 'function' && typeof lib.bodyTargetAllowed === 'function' && typeof lib.transportAllowed === 'function') {
    assert(lib.cookieTargetAllowed('https://login-studio.stepx.com/sso', strict) === true, '配置内的 https 主机应放行 cookie')
    assert(lib.cookieTargetAllowed('http://login-studio.stepx.com/sso', strict) === false, 'HTTPS→HTTP 降级必须拒（明文送 cookie）')
    assert(lib.cookieTargetAllowed('https://evil.stepx.com/sso', strict) === false, '`*.stepx.com` 通配不再是放行理由：白名单只来自配置')
    assert(lib.cookieTargetAllowed('https://login-studio.stepx.com.evil.io/sso', strict) === false, '把配置主机当后缀拼出来的仿冒域必须拒')
    assert(lib.cookieTargetAllowed('https://login-studio.stepx.com:8443/sso', strict) === false, '端口不同就不是同一个 origin，必须拒')
    assert(lib.bodyTargetAllowed('https://studio.stepx.com/sso', 'https://login-studio.stepx.com', strict) === false,
      '敏感表单不得跨到另一个配置主机：验证码只属于登录服务那一个 origin')
    assert(lib.bodyTargetAllowed('https://login-studio.stepx.com/bridge', 'https://login-studio.stepx.com', strict) === true,
      '同源 307/308 重发表单应放行（合法 SSO 会这么跳）')
    assert(lib.transportAllowed('http://127.0.0.1:9/x') === true, '回环明文放行（本机 mock 与 PC 联调的形状）')
    assert(lib.transportAllowed('http://localhost:9/x') === true, 'localhost 明文同样算回环')
    assert(lib.transportAllowed('http://studio.stepx.com/x') === false, '非回环明文一律拒')
    assert(lib.transportAllowed('ftp://127.0.0.1/x') === false, '非 http/https 一律拒')
    assert(lib.transportAllowed('not-a-url') === false, '读不出来的地址按不放行处理')
  }
}

/* ---------------------------------------------------------------------------
 * [11] 登出的真实结果（EX-09）
 *
 * 引擎说"已退出"只有一种情形：**复验过会话文件确实不在了**。删不掉（占用 / 权限 /
 * 只读目录）就是失败，还躺在磁盘上的凭据不能被称为已退出。故障一律用假文件系统注入，
 * 不碰真实会话文件之外的任何东西，也不构造真实 cookie。
 * ------------------------------------------------------------------------- */

function withFakeRm(mode, handler) {
  const real = fs.rmSync
  try {
    if (mode === 'throw') {
      fs.rmSync = () => {
        const err = new Error('fake EPERM')
        err.code = 'EPERM'
        throw err
      }
    } else if (mode === 'noop') {
      fs.rmSync = () => undefined /* 假成功：没报错，但也什么都没删 */
    }
    return handler()
  } finally {
    fs.rmSync = real
  }
}

function rulerLogout(env) {
  const store = require('../lib/studio-store')
  /* 一枚只活在本轮临时目录里的**假**登录态：直接落盘，不借真实会话、也不为了铺数据再发请求。 */
  const seed = () => store.writeSession(env, { cookie: 'DSESSIONID=dsent-dsess-4f7c; _uticket=dsent-utk-3c8f', source: 'paste', verifiedStudio: true })

  /* ① 正常路径（基线守卫）：有登录态 → 退出 → 文件真的没了、ready=false */
  lib.resetRuntimeState()
  cleanFiles()
  seed()
  const clean = lib.logout({ env })
  assert(clean.ok === true && clean.result.ready === false, `正常退出应 ok 且 ready=false，实际 ${J(clean)}`)
  assert(!fs.existsSync(env.DATAINSIGHT_STUDIO_SESSION), '正常退出后会话文件必须不存在')

  /* ② 删除抛 EPERM：必须回报失败，且不许把 cookie 或路径写进文案 */
  cleanFiles()
  store.writeConfig(env, { enabled: true, model: 'auto' })
  seed()
  const before = fs.readFileSync(env.DATAINSIGHT_STUDIO_CONFIG, 'utf8')
  const denied = withFakeRm('throw', () => lib.logout({ env }))
  assert(denied.ok === false, `删不掉会话时 logout 不能返回成功，实际 ${J(denied)}`)
  assert(denied.code === 'capability_failed', `删除失败应判 capability_failed（能力跑过了但失败），实际 ${J(denied)}`)
  assert(/退出|登录态/.test(String(denied.error || '')), `失败文案要说清"退出没生效"，实际 ${String(denied.error || '')}`)
  assert(fs.existsSync(env.DATAINSIGHT_STUDIO_SESSION), '注入删除失败后会话文件应当仍在（故障注入本身生效了）')
  assert(!J(denied).includes('dsent-utk') && !J(denied).includes('dsent-dsess'), '退出失败的文案不得回显 cookie 值')
  assert(!J(denied).includes(env.DATAINSIGHT_STUDIO_SESSION), '退出失败的文案不得回显会话文件路径')
  const stillThere = lib.statusDetail(env)
  assert(stillThere.ready === true, '删除失败后状态复查必须仍说"有登录态"（不得假装已退出）')
  assert(J(stillThere).includes('dsent-utk') === false, '状态复查不得回显 cookie')
  const after = fs.readFileSync(env.DATAINSIGHT_STUDIO_CONFIG, 'utf8')
  assert(after === before, '退出失败不得改动开关与模型配置（两件事分开）')

  /* ③ rmSync 假成功（没报错但文件还在）：复验必须抓住，不能靠"没抛异常"下结论 */
  cleanFiles()
  seed()
  const lying = withFakeRm('noop', () => lib.logout({ env }))
  assert(lying.ok === false, `rmSync 没报错但文件仍在时不能称为已退出，实际 ${J(lying)}`)
  assert(lying.code === 'capability_failed', `复验不过应判 capability_failed，实际 ${J(lying)}`)

  /* ④ 没有配置会话路径 / 本来就没有文件：没有东西要删，等价成功，不冒充失败 */
  const noPath = lib.logout({ env: { ...env, DATAINSIGHT_STUDIO_SESSION: '' } })
  assert(noPath.ok === true, `未配置会话路径时退出应判成功（本来就没有落盘），实际 ${J(noPath)}`)
  assert(noPath.result.ready === false && noPath.result.canPersist === false, '缺路径时的状态要如实说"存不了、也没有登录态"')
  cleanFiles()
  const absent = lib.logout({ env })
  assert(absent.ok === true && absent.result.ready === false, `文件本来就不在时应判成功（无登录态可删），实际 ${J(absent)}`)

  /* ⑤ clearSession 本身要给出可区分结果：removed / absent / failed，且失败只带机器码 */
  cleanFiles()
  const r1 = store.clearSession(env)
  assert(r1 && typeof r1.status === 'string', `clearSession 必须返回可区分结果（removed/absent/failed），实际 ${J(r1)}`)
  assert(r1 && r1.status === 'absent', `文件不在应判 absent，实际 ${J(r1)}`)
  seed()
  const r2 = store.clearSession(env)
  assert(r2 && r2.status === 'removed', `删掉且复查不存在应判 removed，实际 ${J(r2)}`)
  assert(r2 && !fs.existsSync(env.DATAINSIGHT_STUDIO_SESSION), '判 removed 时文件必须真的没了')
  seed()
  const r3 = withFakeRm('throw', () => store.clearSession(env))
  assert(r3 && r3.status === 'failed', `删除报错应判 failed，实际 ${J(r3)}`)
  assert(r3 && String(r3.reason || '') === 'EPERM', `失败原因只带机器码，实际 ${J(r3 && r3.reason)}`)
  assert(r3 && !String(J(r3)).includes(env.DATAINSIGHT_STUDIO_SESSION), '失败结果不得带会话文件路径')
  const r4 = store.clearSession({ ...env, DATAINSIGHT_STUDIO_SESSION: '' })
  assert(r4 && r4.status === 'absent', `未配置路径应判 absent，实际 ${J(r4)}`)
  cleanFiles()
}

/* ---------------------------------------------------------------------------
 * [12] 配置读不出：说法要真、路径不能带（EX-13 第 4 步 · unknown 不伪装 rule）
 *
 * 界面里"开关""登录态"是两件事，"配置读不出"是第三件事。旧形状下第三件事**没有出口**：
 * readConfig 明明算出了 problem，但 studioEffective 的 off 分支把它丢了、studioStatus 只有
 * 四个键、报告抬头的 note 在 off 时恒为空串——于是"引擎读不出你的开关"在用户那边呈现成
 * 「本地规则替身（无模型推理）」，与"你确认关闭了它"**逐字相同**。这两件事对用户完全不同：
 * 一个是没事，一个是他得去重新保存开关。
 * 这一节钉四条：
 *   · "没配过"与"读不出"不是一件事（缺文件 problem 仍为空，不许顺手报错吓用户）；
 *   · 两种读不出（非法 JSON / 合法但不是对象）给两种说法，不并成一句；
 *   · problem 有三个出口且**同一个值**：statusDetail（安卓那条 ErrorBanner 的唯一来源）/
 *     studioEffective（实况）/ createStudioRun（报告 note 的唯一来源）；
 *   · problem 只许带错误码，**绝不带路径**——它会进界面、进报告抬头、随归档与分享出去。
 * ------------------------------------------------------------------------- */

/**
 * 让**配置文件那一次**读取抛一个"没有 code 的异常"（真机上对应非 errno 型失败，例如被安全
 * 软件打断读取）。只拦截这一个路径、其余读取原样放行，无论发生什么都还原——手法与 [11] 的
 * withFakeRm 同源（注入假文件系统故障，不碰真实会话文件之外的东西、不构造真实凭据）。
 * 消息里刻意带上路径：那正是"只取错误码"这条纪律要挡住的东西。
 */
function withFakeConfigReadFailure(file, pathInMessage, handler) {
  const real = fs.readFileSync
  try {
    fs.readFileSync = function patched(...args) {
      if (String(args[0]) === String(file)) {
        const err = new Error(`fake read failure: open '${pathInMessage}'`)
        /* 故意**不设** err.code：读不出的原因不许回退到 message，这一支测的就是这个缺省分支。 */
        throw err
      }
      return real.apply(fs, args)
    }
    return handler()
  } finally {
    fs.readFileSync = real
  }
}

function rulerConfigProblem(env) {
  const store = require('../lib/studio-store')
  const cfgFile = env.DATAINSIGHT_STUDIO_CONFIG
  cleanFiles()

  const fresh = store.readConfig(env)
  assert(fresh.found === false && fresh.problem === '',
    `没有配置文件不该算 problem（第一次运行本来就该没有），实际 ${J({ found: fresh.found, problem: fresh.problem })}`)
  assert(modelStudio.studioEffective(env).configProblem === '',
    '没配过时实况的 configProblem 必须是空串（不许把"没配过"说成异常）')

  /* —— 非法 JSON：三个出口同一个值 —— */
  fs.writeFileSync(cfgFile, '{ 这不是合法 JSON', 'utf8')
  const broken = store.readConfig(env)
  assert(broken.enabled === false, '非法 JSON 仍按关闭处理（不抛、不猜用户意图）')
  assert(String(broken.problem).includes('不是合法 JSON'), `非法 JSON 的 problem 要写明形态，实际 ${J(broken.problem)}`)
  const eff = modelStudio.studioEffective(env)
  assert(eff.mode === 'off', `非法 JSON 时实况仍是 off 且不抛，实际 ${J(eff.mode)}`)
  assert(eff.configProblem === broken.problem, `studioEffective 必须带上同一个 problem，实际 ${J(eff.configProblem)}`)
  assert(modelStudio.createStudioRun({ env }).configProblem === broken.problem,
    'createStudioRun 的 off 分支必须把 problem 交给能力（报告抬头那句「执行说明」的唯一来源）')
  assert(lib.statusDetail(env).configProblem === broken.problem,
    `statusDetail 的 configProblem 必须同源——它是安卓 StudioScreen 那条「登录组件有配置问题」的唯一来源，实际 ${J(lib.statusDetail(env).configProblem)}`)
  const keys = Object.keys(modelStudio.studioStatus(env)).sort()
  assert(J(keys) === J(['enabled', 'mode', 'model', 'ready']),
    `/health 那一层不许因为坏配置多吐一个键（免鉴权面），实际 ${J(keys)}`)

  /* —— 合法 JSON 但不是对象：另一种读不出，说法必须分开 —— */
  fs.writeFileSync(cfgFile, '"只是一段字符串"', 'utf8')
  const notObject = store.readConfig(env)
  assert(String(notObject.problem).includes('不是对象'), `JSON 不是对象时 problem 要说"不是对象"，实际 ${J(notObject.problem)}`)
  assert(notObject.problem !== broken.problem, '两种读不出（非法 JSON / 不是对象）必须给两种说法，不许并成一句')

  /* —— 真实的读不出（把目录当配置文件）：只许带错误码 —— */
  const asDir = fs.mkdtempSync(path.join(os.tmpdir(), 'datainsight-cfg-dir-'))
  try {
    const dirEnv = { ...env, DATAINSIGHT_STUDIO_CONFIG: asDir }
    const problem = String(store.readConfig(dirEnv).problem)
    assert(problem.includes('EISDIR'), `目录当配置文件应给出错误码，实际 ${J(problem)}`)
    assert(!problem.includes(asDir) && !/[A-Za-z]:[\\/]/.test(problem),
      `problem 会进界面与报告，绝不许带路径，实际 ${J(problem)}`)
  } finally {
    fs.rmSync(asDir, { recursive: true, force: true })
  }

  /* —— 拿不到错误码的读不出：说得出原因，但不许借 message 带路径 —— */
  fs.writeFileSync(cfgFile, '{ 这不是合法 JSON', 'utf8')
  const fakePath = 'C:\\Users\\someone\\files\\studio\\config.json'
  const leaked = withFakeConfigReadFailure(cfgFile, fakePath, () => String(store.readConfig(env).problem))
  assert(leaked.includes('未知错误'), `拿不到错误码时也要说得出"读不出"，不许静默当成没配置，实际 ${J(leaked)}`)
  assert(!leaked.includes(fakePath) && !leaked.includes('open'),
    `problem 绝不许带 fs 原始消息（里面有绝对路径）——它进界面、进报告抬头、随归档与分享出去，实际 ${J(leaked)}`)
  cleanFiles()
}

/* ---------------------------------------------------------------------------
 * 主流程
 * ------------------------------------------------------------------------- */

async function main() {
  console.log('== Step Studio 应用内登录闸门 ==')
  const mock = await createMockLoginServer()
  const trap = await createTrapServer()
  const env = {
    DATAINSIGHT_STUDIO_LOGIN_HOST: mock.base,
    DATAINSIGHT_STUDIO_BASE: mock.base,
    DATAINSIGHT_STUDIO_SESSION: sessionFile(),
    DATAINSIGHT_STUDIO_CONFIG: sessionFile('config.json'),
    DATAINSIGHT_STUDIO_SEND_COOLDOWN_MS: '0',
    DATAINSIGHT_STUDIO_LOGIN_TIMEOUT_MS: '5000',
  }
  try {
    console.log('\n[1] 账号规整')
    rulerAccount()

    console.log('\n[2] 验证码发送：字段 / 设备号复用 / 冷却 / 图形验证码')
    await rulerSend(env, mock)

    console.log('\n[3] 登录：业务失败不冒充成功 / 跨域 Set-Cookie / 会话落盘 / Studio 验证')
    await rulerLogin(env, mock)

    console.log('\n[4] 粘贴登录态兜底与退出')
    await rulerPaste(env)

    console.log('\n[5] 开关与状态（配置驱动，env 优先）')
    cleanFiles()
    rulerToggle(env)

    console.log('\n[6] 真实 server.js 接线（/studio/* 在鉴权门后）')
    cleanFiles()
    mock.state.reset()
    await rulerServer(env, mock.base)

    console.log('\n[7] 变异（摘守卫必须被抓）与等效改写（不得误伤）')
    cleanFiles()
    await rulerMutations(env, mock, trap)

    console.log('\n[8] 静态口径')
    rulerStatic()

    console.log('\n[9] 网络失败不得静默成功')
    lib.resetRuntimeState()
    const down = await lib.sendLoginCode({ env: { ...env, DATAINSIGHT_STUDIO_LOGIN_HOST: 'http://127.0.0.1:1' }, phone: '13800138000' })
    assert(down.ok === false && down.code === 'model_unavailable', `登录服务不可达应判 model_unavailable，实际 ${J(down)}`)

    console.log('\n[10] 重定向与出访边界（EX-09：越域不追、越界不收）')
    cleanFiles()
    await rulerRedirect(env, mock, trap)

    console.log('\n[11] 登出的真实结果（EX-09：删不掉就不能说已退出）')
    rulerLogout(env)

    console.log('\n[12] 配置读不出：说法要真、路径不能带（EX-13 第 4 步 · unknown 不伪装 rule）')
    cleanFiles()
    rulerConfigProblem(env)
  } finally {
    mock.server.close()
    trap.server.close()
    fs.rmSync(SESSION_DIR, { recursive: true, force: true })
    for (const dir of MUT_DIRS) fs.rmSync(dir, { recursive: true, force: true })
  }

  console.log(`\n${failures === 0 ? '✅' : '❌'} studio-login-check：${checks} 条判据，${failures} 条失败${skipped ? `，${skipped} 条跳过（不计入通过）` : ''}`)
  process.exit(failures === 0 ? 0 : 1)
}

/* 跑挂＝判据没跑完：这是装配缺口，不是产品不符（C-040 三态，与 D5-T-165 同批对齐）。
 * 已经有真红时仍按红 exit 1；一条红都没有只是崩了 ⇒ exit 2＝本轮不作数。 */
main().catch(async (e) => {
  console.error(`studio-login-check 崩了：${e && e.stack ? e.stack : e}`)
  const { createEvidenceLedger, verdictLine } = require('./evidence-state')
  const ledger = createEvidenceLedger('studio-login-check')
  await ledger.record('顶层未捕获异常（这一轮判据没跑完）', e)
  console.error(verdictLine('studio-login-check', checks, failures, ledger))
  process.exit(failures > 0 ? 1 : 2)
})
