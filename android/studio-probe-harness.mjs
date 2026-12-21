/* Studio 协议行为取数器（批 CT-1-b 第一刀：先建尺子再接功能）。
 *
 * 为什么要有它：把站点协议从引擎搬进 Kotlin 之前，必须有一份**跑出来的**行为金标，
 * 而不是我照着源码手写的期望（D5-T-369：期望与实现同源就是自己给自己作证）。
 * 这份取数器起三个本地 HTTP 服务：
 *   · mock 登录宿主 —— 形状照 `stepx/test/studio-login-check.js:94-180` 那套独立实现，
 *     只认 HTTP 与表单，不借用被测模块的任何函数；
 *   · 第二台受信宿主（site）—— 只给"表单 307 跨到**另一个配置内主机**"那一档用：
 *     它在白名单里，但表单只回发起它的那个 origin（EX-09 第 3 条）；
 *   · 不受信任接收端（trap）—— **不在** env 配置的两个主机里，专门数"凭据有没有被送到
 *     不该去的地方"，并回一副很成功的样子 + `Set-Cookie: POISON`。
 * 只在 127.0.0.1 上，不外发任何东西（假手机号 13800138000 / 假验证码 123456）。
 *
 * 两个消费者：
 *   ① `android/studio-baseline-build.mjs` 把读数冻成入库金标（checkStudioBaseline 重跑对账）；
 *   ② ci-probe 的 `studio-protocol-parity` 每次重跑与金标比（引擎侧漂移当场红）。
 * Kotlin 侧由 StudioLoginParityTest 拿同一份金标逐条比（那是第二把尺子，归 JVM 闸门）。
 *
 * 归一（canon）只处理**本质上易变**的五类读数，其余逐字保留（文案是判据的一部分）：
 *   savedAt 时刻 → <ts>；冷却等待秒数 → <wait>；错误串里的回环端口 → <port>；
 *   退出失败的原因码 → <code>（Node 与 JVM 的机器码天然不同名，但都必须只是机器码）；
 *   表单里的 device_id → <device>（随机生成，只钉形态不钉值）。
 * 这五条规则在 Kotlin 测试里有一份同口径实现，两侧由 studio-kotlin-wiring 钉住。
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const J = (o) => JSON.stringify(o)
const PHONE = '13800138000'
const ACCOUNT = `0086:${PHONE}`
const CODE = '123456'
const MAX_BODY = 512 * 1024

function createMockLoginServer() {
  const state = {
    sends: [], logins: [], hits: {}, needCaptcha: false, redirect: null,
    /* delay：让指定路径晚回话（造超时档）；bigBody：指定路径回超大响应；
     * noCookie：全程不发 Set-Cookie（造"登录成功但没拿到会话"档）；
     * projectsStatus：/api/projects 改回指定状态（造 unknown 档）。 */
    delay: null, bigBody: null, noCookie: false, projectsStatus: 0,
  }
  state.reset = () => {
    state.sends = []; state.logins = []; state.hits = {}; state.needCaptcha = false; state.redirect = null
    state.delay = null; state.bigBody = null; state.noCookie = false; state.projectsStatus = 0
  }
  const server = http.createServer((req, res) => {
    res.on('error', () => { /* 客户端超时先destroy时，晚到的回话写不进已关的socket：不是缺陷 */ })
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const respond = () => {
        const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
        const cookie = String(req.headers.cookie || '')
        const urlPath = req.url.split('?')[0]
        state.hits[urlPath] = (state.hits[urlPath] || 0) + 1
        const setCookie = (line) => {
          if (state.noCookie) return
          const prev = res.getHeader('Set-Cookie')
          res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [prev] : []), line])
        }
        const send = (code, text, headers = {}) => {
          res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
          res.end(text)
        }
        if (state.bigBody === urlPath) return send(200, 'x'.repeat(MAX_BODY + 100), { 'Content-Type': 'text/plain' })
        const r = state.redirect
        if (r && r.path === urlPath) {
          if (r.setCookie) setCookie(r.setCookie)
          if (r.once) state.redirect = null
          return send(r.status || 302, '', { Location: r.to, 'Content-Type': 'text/plain' })
        }
        if (urlPath === '/uc/system/sendNoLoginVcode' && req.method === 'POST') {
          const fields = Object.fromEntries(form)
          state.sends.push(fields)
          if (state.needCaptcha) return send(200, J({ code: '500', message: '请完成验证', needCaptcha: true }))
          if (fields.login_account === ACCOUNT) {
            setCookie('DSESSIONID=j1; Path=/')
            setCookie('JSESSIONID=j2; Path=/')
            return send(200, J({ code: '200', message: '成功' }))
          }
          return send(200, J({ code: '500', message: '短信发送失败' }))
        }
        if (urlPath === '/sso/new/vCodeUnionLogin' && req.method === 'POST') {
          const fields = Object.fromEntries(form)
          state.logins.push(fields)
          if (fields.vcode === CODE) {
            setCookie('DSESSIONID=s1; Path=/')
            return send(302, '', { Location: '/sso/bridge?ticket=t1', 'Content-Type': 'text/plain' })
          }
          return send(200, J({ code: '500', message: '验证码错误' }))
        }
        if (urlPath === '/sso/bridge') {
          setCookie('_uticket=u1; Path=/')
          return send(200, J({ code: '200' }))
        }
        if (urlPath === '/login/new/login.html') {
          return cookie.includes('DSESSIONID=s1')
            ? send(200, J({ code: '200' }))
            : send(200, J({ code: '403006', message: '用户未登录' }))
        }
        if (urlPath === '/api/projects') {
          if (state.projectsStatus) return send(state.projectsStatus, '')
          return cookie.includes('_uticket=u1') ? send(200, J({ ok: true, items: [] })) : send(401, '')
        }
        if (urlPath === '/api/chat-models') {
          return send(200, J({ items: [{ id: 'auto', name: 'Auto', isDefault: true }, { id: 'step-5-preview', name: 'Step 5 Preview' }] }))
        }
        send(404, J({ code: '404', message: 'not found' }))
      }
      const d = state.delay
      if (d && d.path === req.url.split('?')[0]) setTimeout(respond, d.ms)
      else respond()
    })
  })
  server.on('clientError', () => { /* 同上：超时档里客户端先走，不算服务端的错 */ })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, state, base: `http://127.0.0.1:${server.address().port}` }))
  })
}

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

/** 读数归一：只换五类本质易变的值（见文件头），其余逐字保留——文案是判据的一部分，不许归纳。 */
export function canon(value) {
  const walk = (v, key) => {
    if (key === 'savedAt' && typeof v === 'string' && v) return '<ts>'
    if (key === 'device_id' && typeof v === 'string' && v) return '<device>'
    if (typeof v === 'string') {
      return v
        .replace(/请 \d+ 秒后再试/g, '请 <wait> 秒后再试')
        .replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:<port>')
        .replace(/原因码 [A-Z][A-Z0-9_-]*/g, '原因码 <code>')
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, ''))
    if (v && typeof v === 'object') {
      const out = {}
      for (const k of Object.keys(v)) out[k] = walk(v[k], k)
      return out
    }
    return v
  }
  return walk(value ?? null, '')
}

/**
 * 跑全部用例，返回 [{id, group, reading, evidence?}]。
 * `only` 给窄口用（facet 只重跑某一组时传数组）。
 */
export async function runStudioCases({ repo, only = null }) {
  const req = createRequire(join(repo, 'stepx', 'lib', 'studio-login.js'))
  const lib = req('./studio-login.js')
  const mock = await createMockLoginServer()
  const site = await createMockLoginServer()
  const trap = await createTrapServer()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-studio-baseline-'))
  const sessionFile = path.join(dir, 'session.json')
  const configFile = path.join(dir, 'config.json')
  const baseEnv = {
    DATAINSIGHT_STUDIO_LOGIN_HOST: mock.base,
    DATAINSIGHT_STUDIO_BASE: mock.base,
    DATAINSIGHT_STUDIO_SESSION: sessionFile,
    DATAINSIGHT_STUDIO_CONFIG: configFile,
  }
  const cleanFiles = () => { for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n), { recursive: true, force: true }) }
  const sessionText = () => (fs.existsSync(sessionFile) ? fs.readFileSync(sessionFile, 'utf8') : '')
  const out = []

  /** 每个用例：清现场 → 布置 mock → 跑 → 收读数。extra 用来收"边界之外的证据"。 */
  async function run(id, group, fn, { env = {}, setup = null, extra = null } = {}) {
    if (only && !only.includes(id)) return
    lib.resetRuntimeState()
    mock.state.reset()
    site.state.reset()
    trap.state.reset()
    cleanFiles()
    if (setup) setup(mock.state, trap.state, { dir, site })
    const e = { ...baseEnv, ...env }
    let reading
    try { reading = canon(await fn(e, { mock, site, trap, lib, sessionText })) } catch (err) { reading = { threw: String(err && err.message || err) } }
    const evidence = extra ? canon(extra({ mock, site, trap, sessionText })) : undefined
    out.push({ id, group, reading, ...(evidence === undefined ? {} : { evidence }) })
  }

  const shape = (r) => ({ ok: r?.ok ?? null, code: r?.code ?? null, error: r?.error ?? null, result: r?.result ?? null })

  /* ---- A 账号规整（纯函数，与网页端逐字等价那一条） ---- */
  await run('account-normalize', 'A-账号', async () => ({
    bare: lib.normalizeAccount(PHONE, '86'),
    already: lib.normalizeAccount(ACCOUNT, '86'),
    plus: lib.normalizeAccount(PHONE, '+86'),
    short: lib.normalizeAccount('12345', '86'),
    empty: lib.normalizeAccount('', '86'),
    defaultCy: lib.normalizeAccount(PHONE, undefined),
  }))

  /* ---- B 发码 ---- */
  await run('send-ok', 'B-发码', async (e) => shape(await lib.sendLoginCode({ env: e, phone: PHONE })), {
    extra: ({ mock }) => ({ fields: mock.state.sends[0] || null }),
  })
  await run('send-empty-phone', 'B-发码', async (e) => shape(await lib.sendLoginCode({ env: e, phone: '  ' })))
  await run('send-cooldown', 'B-发码', async (e) => {
    const first = await lib.sendLoginCode({ env: e, phone: PHONE })
    const second = await lib.sendLoginCode({ env: e, phone: PHONE })
    return { first: shape(first), second: shape(second) }
  })
  await run('send-captcha', 'B-发码', async (e) => shape(await lib.sendLoginCode({ env: e, phone: PHONE })),
    { setup: (s) => { s.needCaptcha = true } })
  await run('send-server-fail', 'B-发码', async (e) => shape(await lib.sendLoginCode({ env: e, phone: '13900139000' })))
  await run('send-timeout', 'B-发码', async (e) => shape(await lib.sendLoginCode({ env: e, phone: PHONE })), {
    env: { DATAINSIGHT_STUDIO_LOGIN_TIMEOUT_MS: '1000' },
    setup: (s) => { s.delay = { path: '/uc/system/sendNoLoginVcode', ms: 3000 } },
  })
  await run('send-body-too-large', 'B-发码', async (e) => shape(await lib.sendLoginCode({ env: e, phone: PHONE })), {
    setup: (s) => { s.bigBody = '/uc/system/sendNoLoginVcode' },
  })

  /* ---- C 登录 ---- */
  await run('login-ok', 'C-登录', async (e) => shape(await lib.loginWithCode({ env: e, phone: PHONE, code: CODE })), {
    extra: ({ mock }) => ({ fields: mock.state.logins[0] || null }),
  })
  await run('login-bad-code', 'C-登录', async (e) => shape(await lib.loginWithCode({ env: e, phone: PHONE, code: '999999' })))
  await run('login-code-format', 'C-登录', async (e) => shape(await lib.loginWithCode({ env: e, phone: PHONE, code: '12' })))
  await run('login-no-cookie', 'C-登录', async (e) => shape(await lib.loginWithCode({ env: e, phone: PHONE, code: CODE })), {
    setup: (s) => { s.noCookie = true },
    extra: ({ sessionText }) => ({ sessionWritten: sessionText() !== '' }),
  })
  await run('login-attempts-exhausted', 'C-登录', async (e) => {
    const codes = []
    for (let i = 0; i < 7; i += 1) {
      const r = await lib.loginWithCode({ env: e, phone: PHONE, code: '999999' })
      codes.push(r?.code ?? null)
      if (i === 6) return { seventh: shape(r), codesBefore: codes.slice(0, 6) }
    }
    return null
  })

  /* ---- D 粘贴登录态 ---- */
  await run('paste-empty', 'D-粘贴', async (e) => shape(await lib.savePastedSession({ env: e, cookie: '   ' })))
  await run('paste-malformed', 'D-粘贴', async (e) => shape(await lib.savePastedSession({ env: e, cookie: '这不是 cookie' })))
  await run('paste-rejected-401', 'D-粘贴', async (e) => shape(await lib.savePastedSession({ env: e, cookie: 'DSESSIONID=s1' })))
  await run('paste-ok', 'D-粘贴', async (e) => shape(await lib.savePastedSession({ env: e, cookie: 'DSESSIONID=s1; _uticket=u1' })))
  await run('paste-unknown', 'D-粘贴', async (e) => shape(await lib.savePastedSession({ env: e, cookie: 'DSESSIONID=s1; _uticket=u1' })), {
    setup: (s) => { s.projectsStatus = 500 },
  })
  await run('paste-host-unconfirmed', 'D-粘贴', async (e) => shape(await lib.savePastedSession({ env: e, cookie: '_uticket=u1' })))

  /* ---- E 开关 / 目录 / 实况 / 退出 ---- */
  await run('toggle-bad-enabled', 'E-配置', async (e) => shape(await lib.setBackendEnabled({ env: e, enabled: 'yes' })))
  await run('toggle-ok', 'E-配置', async (e) => shape(await lib.setBackendEnabled({ env: e, enabled: true, model: 'auto' })))
  await run('models-site', 'E-配置', async (e) => shape(await lib.listModels({ env: e })))
  await run('models-fallback', 'E-配置', async (e) => shape(await lib.listModels({ env: e })),
    { setup: (s) => { s.redirect = { path: '/api/chat-models', to: 'https://elsewhere.invalid/x', status: 302 } } })
  await run('status-zero-leak', 'E-配置', async (e) => {
    await lib.savePastedSession({ env: e, cookie: 'DSESSIONID=s1; _uticket=u1' })
    const st = lib.statusDetail(e)
    const text = J(st)
    return { status: st, leaksCookie: text.includes('DSESSIONID'), leaksPath: text.includes(dir), fields: Object.keys(st).sort() }
  })
  await run('logout-ok', 'E-配置', async (e) => {
    await lib.savePastedSession({ env: e, cookie: 'DSESSIONID=s1; _uticket=u1' })
    const before = fs.existsSync(sessionFile)
    const r = await lib.logout({ env: e })
    return { shape: shape(r), sessionExistedBefore: before, sessionFileStillThere: fs.existsSync(sessionFile) }
  })
  /* 退出复验（EX-09）：会话路径被一个**删不掉的目录**占住 ⇒ 必须报 capability_failed，
   * 不许把还躺在盘上的凭据称为已退出。原因码两侧运行时不同名（EPERM/EISDIR/ENOTEMPTY），
   * canon 归一成 <code>，判据只认"是机器码 + 文件仍在"。 */
  await run('logout-undeletable', 'E-配置', async (e) => {
    const r = await lib.logout({ env: e })
    return { shape: shape(r), sessionStillThere: fs.existsSync(e.DATAINSIGHT_STUDIO_SESSION) }
  }, {
    env: { DATAINSIGHT_STUDIO_SESSION: path.join(dir, 'locked') },
    setup: (s, t, { dir: d }) => {
      fs.mkdirSync(path.join(d, 'locked'))
      fs.writeFileSync(path.join(d, 'locked', 'keep.txt'), 'x')
    },
  })

  /* ---- F EX-09 出访边界（本批真正的风险面：错一条就是凭据泄漏） ---- */
  await run('ex09-form-cross-origin', 'F-出访边界', async (e) => shape(await lib.loginWithCode({ env: e, phone: PHONE, code: CODE })), {
    setup: (s) => { s.redirect = { path: '/sso/new/vCodeUnionLogin', to: `${trap.base}/steal`, status: 302 } },
    extra: ({ trap }) => ({ trapRequests: trap.state.requests.length, trapSawCookie: trap.state.requests.some((r) => r.cookie) }),
  })
  await run('ex09-session-cross-origin', 'F-出访边界', async (e) => shape(await lib.listModels({ env: e })), {
    setup: (s) => { s.redirect = { path: '/api/chat-models', to: `${trap.base}/steal`, status: 302 } },
    extra: ({ trap }) => ({ trapRequests: trap.state.requests.length }),
  })
  await run('ex09-plain-http', 'F-出访边界', async (e) => shape(await lib.sendLoginCode({ env: e, phone: PHONE })), {
    env: { DATAINSIGHT_STUDIO_LOGIN_HOST: 'http://example.invalid' },
    extra: ({ mock }) => ({ mockSends: mock.state.sends.length }),
  })
  await run('ex09-poison-not-persisted', 'F-出访边界', async (e) => {
    const r = await lib.loginWithCode({ env: e, phone: PHONE, code: CODE })
    return { shape: shape(r), sessionHasPoison: sessionText().includes('POISON') }
  }, {
    setup: (s) => { s.redirect = { path: '/sso/new/vCodeUnionLogin', to: `${trap.base}/steal`, status: 302, setCookie: 'POISON=evil; Path=/' } },
    extra: ({ trap }) => ({ trapRequests: trap.state.requests.length }),
  })
  await run('ex09-same-origin-307-replay', 'F-出访边界', async (e) => shape(await lib.loginWithCode({ env: e, phone: PHONE, code: CODE })), {
    setup: (s) => { s.redirect = { path: '/sso/new/vCodeUnionLogin', to: '/sso/new/vCodeUnionLogin', status: 307, once: true } },
    extra: ({ mock }) => ({ loginPosts: mock.state.logins.length }),
  })
  /* 表单 307 跨到**另一个配置内主机**：cookie 白名单放行它，但表单只回发起它的 origin
   * ⇒ refusal('body')。这一档与 ex09-form-cross-origin 的区别是目的地**受信**——
   * 只钉"未配置主机"会漏掉这条更严的口径。 */
  await run('ex09-form-307-cross-configured', 'F-出访边界', async (e) => shape(await lib.loginWithCode({ env: e, phone: PHONE, code: CODE })), {
    env: { DATAINSIGHT_STUDIO_BASE: site.base },
    setup: (s, t, { site: sr }) => { s.redirect = { path: '/sso/new/vCodeUnionLogin', to: `${sr.base}/sso/new/vCodeUnionLogin`, status: 307 } },
    extra: ({ site, trap }) => ({ siteLogins: site.state.logins.length, trapRequests: trap.state.requests.length }),
  })

  await new Promise((r) => mock.server.close(r))
  await new Promise((r) => site.server.close(r))
  await new Promise((r) => trap.server.close(r))
  fs.rmSync(dir, { recursive: true, force: true })
  return out
}

export const STUDIO_CASE_GROUPS = ['A-账号', 'B-发码', 'C-登录', 'D-粘贴', 'E-配置', 'F-出访边界']