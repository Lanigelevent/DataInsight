/* 诊断包的行为取数器（批 CT-1-e）：把引擎 `stepx/lib/diagnostics.js` 里**可移植的那几件纯件**
 * 在注入现场上的读数逐条取出来，交给 diagnostics-baseline-build.mjs 冻成金标。
 *
 * 🔴 期望值一律是跑出来的（D5-T-369）：这里只写「输入现场」，不写「应该等于什么」。
 *
 * 覆盖面边界（写进 meta，不当"两边都一样"想当然）：
 *  · 只取**纯件**：redactText / looksLikeCredential（经 collectSecrets）/ capText / makeZip / fileStamp / 保留策略。
 *    `buildBundle` 与 `exportDiagnostics` 读盘、读 process、读 logcat，manifest 里含 pid/cwd/uptime 这类
 *    每次都变的量 ⇒ 不进金标；它们的组装算法由 JVM 侧 DiagnosticsBundleTest 用合成材料逐条问，
 *    引擎那一侧的行为由既有门禁 stepx/test/diag-check.js 管。
 *  · `collectSecrets` 的文件读取那一半不在本机件里（本机由调用方交值），所以只比 **secrets 列表**，
 *    notes（文件读不出的错误码）不比——用例的 input.candidates 就是本机那一侧会交的同一批值。
 *  · 截断按**字节**：用例里特意放多字节字符，字符数相同而字节数不同的两侧不许被读成等价。
 *  · `fileStamp` 与 `pruneOld` **不是引擎导出成员** ⇒ 不在金标里（取不到就不许假装取到）：
 *    它们由 JVM 侧 DiagnosticsBundleTest 逐条问，常量与格式串由 ci-probe 的漂移尺钉在引擎源上。
 */
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)

export const DIAG_CASE_GROUPS = ['A-脱敏', 'B-凭据判定', 'C-截断', 'D-zip 字节']

const FIXED_NOW = 1700000000000

function mk(id, group, kind, input, reading) {
  return { id, group, kind, input, reading }
}

/** 建一个临时 baseDir，按用例描述放黑名单文件（只取值、不取内容进包）。 */
function withBaseDir(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'di-diag-baseline-'))
  try {
    for (const [rel, content] of Object.entries(files || {})) {
      const abs = join(dir, rel)
      mkdirSync(join(abs, '..'), { recursive: true })
      writeFileSync(abs, content, 'utf8')
    }
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function runDiagnosticsCases({ repo }) {
  const d = require(join(repo, 'stepx', 'lib', 'diagnostics.js'))
  /* 取数器只认引擎真导出的成员：缺一个就当场抛，不许产出 null 读数冒充「比过了」
   * （fileStamp / pruneOld 不是导出成员 ⇒ 它们由 JVM 单测 + 漂移尺管，不在金标里假装有一格）。 */
  for (const fn of ['redactText', 'collectSecrets', 'capText', 'makeZip']) {
    if (typeof d[fn] !== 'function') throw new Error(`引擎没导出 ${fn}：取数器与引擎不是同一批，先读盘再改这里`)
  }
  const cases = []

  /* ---------------- A 脱敏 ---------------- */
  const redactCases = [
    ['a 具体值整串替换', { text: 'token=abcdef123456 之后还有话', secrets: ['abcdef123456'] }],
    /* 名字要说准：短值不被当成**凭据值**去全局替换，但 `authorization=` 这个**赋值形态**照样抹——
     * 两层是独立的，混成一句「短值不抹」就把这道形态防护读没了。 */
    ['a 短值不当凭据值但形态仍抹', { text: 'authorization=ab 之后还有话', secrets: ['ab'] }],
    ['a 通用词不当凭据', { text: 'enabled=true ready=true ok=true', secrets: ['true'] }],
    ['a 会话赋值形态', { text: 'DSESSIONID=abcdef123456 过期', secrets: [] }],
    ['a 整行 Cookie', { text: 'Cookie: a=1; b=2; c=3\n下一行还在', secrets: [] }],
    ['a 整行 Set-Cookie', { text: '  set-cookie: sid=zzzzzzzz; Path=/', secrets: [] }],
    ['a Bearer 形状', { text: 'header: Bearer ABCD1234xyz 被拒', secrets: [] }],
    ['a 签名头三件', { text: 'x-sig: aaaa1111 x-nonce=bbbb2222 authorization: cccc3333', secrets: [] }],
    ['a 键值形态一族', { text: 'api_key=sk-ABCDEFGHIJ password:"hunter2secret" token=tttttttt', secrets: [] }],
    ['a 私钥块', { text: '-----BEGIN RSA PRIVATE KEY-----\nMIIEow==\nAAAA\n-----END RSA PRIVATE KEY-----', secrets: [] }],
    ['a 宿主令牌变量名', { text: 'STEPX_HOST_TOKEN_VALUE=zzzzzzzzzzzz', secrets: [] }],
    ['a 没有凭据原样过', { text: '服务商回了 502，重试即可', secrets: [] }],
    ['a 多枚值按长度先长后短', { text: '短 abcdef 与长 abcdef123456 都在', secrets: ['abcdef', 'abcdef123456'] }],
    ['a 值里带正则元字符', { text: 'key=a.b*c+d 出现两次 a.b*c+d', secrets: ['a.b*c+d'] }],
    ['a 空文本', { text: '', secrets: ['abcdef123456'] }],
    ['a null 文本', { text: null, secrets: [] }],
  ]
  for (const [id, input] of redactCases) {
    cases.push(mk(id, DIAG_CASE_GROUPS[0], 'redactText', input, d.redactText(input.text, input.secrets)))
  }

  /* ---------------- B 凭据判定（经 collectSecrets 问） ---------------- */
  const secretCases = [
    ['b 只有宿主令牌', { files: {}, env: { STEPX_HOST_TOKEN_VALUE: 'token-abcdefgh' }, candidates: ['token-abcdefgh'] }],
    ['b 令牌文件与变量都在', { files: { 'host-token': 'file-token-123456' }, env: { STEPX_HOST_TOKEN_VALUE: 'env-token-abcdef' }, candidates: ['env-token-abcdef', 'file-token-123456'] }],
    ['b 会话整串与分段', { files: { 'studio/session.json': JSON.stringify({ cookie: 'DSESSIONID=aaaaaaaa1111; _uticket=bbbbbbbb2222; _islogin=true' }) }, env: {}, candidates: ['DSESSIONID=aaaaaaaa1111; _uticket=bbbbbbbb2222; _islogin=true', 'aaaaaaaa1111', 'bbbbbbbb2222', 'true'] }],
    ['b cookies 数组', { files: { 'studio/session.json': JSON.stringify({ cookie: '', cookies: [{ value: 'cccccccc3333' }, 'dddddddd4444'] }) }, env: {}, candidates: ['', 'cccccccc3333', 'dddddddd4444'] }],
    ['b 通用词与短值都不收', { files: {}, env: { STEPX_HOST_TOKEN_VALUE: 'true' }, candidates: ['true', 'ab', 'ok', 'session'] }],
    /* candidates 必须与引擎真读到的那批值一致（env 先、令牌文件后）：多写一个引擎看不到的值，
     * 本机侧就会多收一枚，金标当场红——这一格比的正是「去重 + 等长保插入序」。 */
    ['b 重复值去重且等长保插入序', { files: { 'host-token': 'bbbbbbbb2222' }, env: { STEPX_HOST_TOKEN_VALUE: 'aaaaaaaa1111' }, candidates: ['aaaaaaaa1111', 'bbbbbbbb2222', 'aaaaaaaa1111'] }],
  ]
  for (const [id, input] of secretCases) {
    const reading = withBaseDir(input.files, (dir) => d.collectSecrets(input.env, dir))
    cases.push(mk(id, DIAG_CASE_GROUPS[1], 'collectSecrets', input, { secrets: reading.secrets }))
  }

  /* ---------------- C 截断 ---------------- */
  const capCases = [
    ['c 没超上限', { text: '短文本', maxBytes: 64 }],
    ['c 刚好等于上限', { text: 'abcd', maxBytes: 4 }],
    ['c 超一个字节', { text: 'abcde', maxBytes: 4 }],
    ['c 多字节按字节切', { text: '中文中文中文', maxBytes: 7 }],
    ['c 上限为零', { text: '还有内容', maxBytes: 0 }],
    ['c 空文本', { text: '', maxBytes: 8 }],
  ]
  for (const [id, input] of capCases) {
    cases.push(mk(id, DIAG_CASE_GROUPS[2], 'capText', input, d.capText(input.text, input.maxBytes)))
  }

  /* ---------------- D zip 字节 ---------------- */
  const zipCases = [
    ['d 单条目', { entries: [{ name: 'README.txt', text: 'hello' }] }],
    ['d 多条目与中文名', { entries: [{ name: 'manifest.json', text: '{"a":1}' }, { name: '说明.txt', text: '中文内容' }] }],
    ['d 空条目集合', { entries: [] }],
    ['d 空内容条目', { entries: [{ name: 'audit-tail.jsonl', text: '' }] }],
  ]
  for (const [id, input] of zipCases) {
    const entries = input.entries.map((e) => ({ name: e.name, data: Buffer.from(e.text, 'utf8') }))
    cases.push(mk(id, DIAG_CASE_GROUPS[3], 'makeZip', input, { hex: d.makeZip(entries).toString('hex') }))
  }
  /* 非法条目名必须抛（路径穿越不许从这一层漏出去）：读数记「抛了什么」。 */
  for (const [id, name] of [['d 非法名 绝对路径', '/etc/passwd'], ['d 非法名 上跳', '../evil.txt'], ['d 非法名 反斜杠', 'a\\b.txt'], ['d 非法名 空', '']]) {
    let threw = ''
    try {
      d.makeZip([{ name, data: Buffer.from('x', 'utf8') }])
    } catch (err) {
      threw = String(err.message)
    }
    cases.push(mk(id, DIAG_CASE_GROUPS[3], 'makeZipThrows', { name }, { threw }))
  }

  return cases
}
