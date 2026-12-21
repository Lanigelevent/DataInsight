/* 接入自证的行为取数器（批 CT-1-e）：把引擎 `stepx/lib/model-verify.js` / `model-roles.js` /
 * `real-model.js` 那三件纯件在**注入现场**上的读数逐条取出来，交给 model-verify-baseline-build.mjs 冻成金标。
 *
 * 🔴 期望值一律是跑出来的（D5-T-369）：这里只写「输入现场」，不写「应该等于什么」。
 * 每条用例的 reading 都是引擎自己的返回；Kotlin 侧 `ModelVerifyParityTest` 拿同一份 input 喂
 * `ModelVerifyCore` / `ModelRoles` / `CredentialRedaction`，再与 reading 逐字比。
 *
 * 时钟是常量（FIXED_NOW）：引擎 `verifyAccess` 的 `now` 可注入，两侧同值 ⇒ `at` 与
 * 「试调用抛错那一路的 elapsed」都能逐字比（抛错的 elapsed 由输入里的 elapsedMs 明写，不靠约定）。
 *
 * 覆盖面边界（不当"两边都一样"想当然）：
 *  · 模型名一律字符串——引擎对非字符串走 JS `String(v)`，与 Kotlin 的数字转法不同（`1` vs `1.0`，
 *    `D5-T-311` 那一族），跨运行时比它就是把形状差异读成缺陷 ⇒ `assertCaseInput` 当场拒收；
 *  · `ms` 一律整数或缺省——引擎用 `Math.round`，小数两侧舍法不同，同样当场拒收；
 *  · 抛错折成判定入参那一步用的是引擎自己的写法（`model-verify.js:204-209`：
 *    `kind || 'network'`、`message || String(e)`），不是本取数器发明的形状。
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)

/** 注入时钟：两侧同值，`at` 与抛错的 elapsed 才有得比。 */
export const FIXED_NOW = 1700000000000

const CASE_GROUPS = ['A-目录归一', 'B-候选选择', 'C-逐候选判定', 'D-跳过归因', 'E-整轮', 'F-摘要与档位', 'G-脱敏']

const text = (v) => String(v === null || v === undefined ? '' : v).trim()

/**
 * 把一条 `mode` 化的步骤描述装成引擎那一半的真返回。
 * `raised` 抛出去（Error 带 kind）；`absent` 返 null；其它按字段原样给。
 */
function toValueOrThrow(step) {
  if (!step) return null
  if (step.mode === 'raised') {
    const err = new Error(step.message || '')
    if (step.kind) err.kind = step.kind
    throw err
  }
  if (step.mode === 'absent') return null
  const out = {}
  for (const k of ['source', 'models', 'message', 'ok', 'kind', 'ms']) if (k in step) out[k] = step[k]
  return out
}

/**
 * 引擎在 `callOnce` 抛错时自己造的判定入参（`model-verify.js:204-209`）。
 * 取数侧照同一条写法造，才比得出「抛错怎么归三态」这件事。
 */
function verdictFromThrow(step) {
  return {
    ok: false,
    kind: text(step.kind) || 'network',
    message: step.message ? step.message : 'Error',
    ms: step.elapsedMs ?? 0,
  }
}

/** 当场把关：非字符串模型名 / 非整数 ms / 抛错步骤没写 elapsedMs 一律拒。 */
function assertCaseInput(id, input) {
  const walk = (value, path) => {
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${path}[${i}]`))
      return
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`)
      return
    }
    if (/\.models\[\d+\]$/.test(path) && typeof value !== 'string') {
      throw new Error(`用例「${id}」的 ${path} 不是字符串（${JSON.stringify(value)}）：JS 与 Kotlin 的数字转法不同，带进金标就是比形状差而不是比行为`)
    }
    if (/\.ms$/.test(path) && value !== null && value !== undefined && !Number.isInteger(value)) {
      throw new Error(`用例「${id}」的 ${path} 不是整数（${JSON.stringify(value)}）：引擎走 Math.round，两侧舍法不同`)
    }
  }
  walk(input, '$')
  const steps = []
  if (input.transport) {
    /* 列目录那一步抛错**没有 elapsed 这一说**（引擎只归一成「列目录时抛错」那一格，不计时），
     * 所以只有会进逐候选判定的抛错才必须写 elapsedMs。 */
    for (const [k, v] of Object.entries(input.transport.calls || {})) steps.push([`calls.${k}`, v])
    if (input.transport.defaultCall?.mode === 'raised') steps.push(['defaultCall', input.transport.defaultCall])
  }
  if (input.verdict?.mode === 'raised') steps.push(['verdict', input.verdict])
  for (const [where, step] of steps) {
    if (step.mode === 'raised' && !('elapsedMs' in step)) {
      throw new Error(`用例「${id}」的 ${where} 抛错却没写 elapsedMs：两边的 elapsed 从此没法比（引擎是 ${FIXED_NOW} 常量时钟）`)
    }
  }
}

/** 一条用例：输入 + 引擎读数（读数是 async 的，平摊在最后一步）。 */
function mk(id, group, kind, input, fn) {
  assertCaseInput(id, input)
  return { id, group, kind, input, reading: fn(input) }
}

/** 整轮：装 transport、注时钟、跑引擎，读平成可 JSON 的形状。 */
async function wholeRun(input, mv, roles) {
  const spec = input.transport
  let transport = null
  if (spec) {
    transport = {}
    if (spec.hasListModels) transport.listModels = async () => toValueOrThrow(spec.list)
    if (spec.hasCallOnce) {
      transport.callOnce = async (model) => toValueOrThrow((spec.calls || {})[model] ?? spec.defaultCall ?? { mode: 'absent' })
    }
    if (spec.callNote) transport.callNote = spec.callNote
  }
  const run = await mv.verifyAccess({
    env: input.env,
    channelModel: input.channelModel || '',
    transport,
    now: () => FIXED_NOW,
    blockedNote: input.blockedNote || '',
  })
  void roles
  return {
    at: run.at,
    listed: run.listed,
    listedReason: run.listedReason,
    listedCount: run.listedCount,
    candidates: run.candidates.map((c) => ({
      model: c.model, role: c.role, source: c.source, hasConsumer: c.hasConsumer, pending: c.pending,
      outcome: c.outcome, ms: c.ms ?? null, kind: c.kind ?? '', reason: c.reason ?? '',
    })),
    skipped: run.skipped.map((s) => ({ role: s.role, reason: s.reason })),
    maxCandidates: run.maxCandidates,
    summary: { tried: run.summary.tried, passed: run.summary.passed, failed: run.summary.failed, unverified: run.summary.unverified },
    note: run.note,
  }
}

/** 归一：`undefined` 折成 null，键序固定（金标里每一格都要能被 Kotlin 逐字问）。 */
function canon(value) {
  if (value === undefined) return null
  if (Array.isArray(value)) return value.map(canon)
  if (value && typeof value === 'object') {
    const out = {}
    for (const k of Object.keys(value).sort()) out[k] = canon(value[k])
    return out
  }
  return value
}

/**
 * 跑全部用例（与 studio/session 那两支同形，ci-probe 的 model-verify-parity 也调这一支重跑对账）。
 */
export async function runModelVerifyCases({ repo }) {
  const mv = require(join(repo, 'stepx', 'lib', 'model-verify.js'))
  const roles = require(join(repo, 'stepx', 'lib', 'model-roles.js'))
  const real = require(join(repo, 'stepx', 'lib', 'real-model.js'))

  const cases = []

  /* ---------------- A 目录归一 ---------------- */
  const norm = (step) => (step?.mode === 'raised'
    ? mv.normalizeList(null, Object.assign(new Error(step.message || ''), { kind: step.kind }))
    : mv.normalizeList(toValueOrThrow(step), null))
  const normReading = (v) => ({ source: v.source, models: v.models, reason: v.reason })
  cases.push(mk('a-live 两个模型', CASE_GROUPS[0], 'normalizeList', { mode: 'shaped', source: 'live', models: ['m1', 'm2'] }, (i) => normReading(norm(i))))
  cases.push(mk('a-live 却没给数组', CASE_GROUPS[0], 'normalizeList', { mode: 'shaped', source: 'live' }, (i) => normReading(norm(i))))
  cases.push(mk('a-none 空文案', CASE_GROUPS[0], 'normalizeList', { mode: 'shaped', source: 'none', message: '' }, (i) => normReading(norm(i))))
  cases.push(mk('a-none 带原因', CASE_GROUPS[0], 'normalizeList', { mode: 'shaped', source: 'none', message: '该服务商只认对话端点' }, (i) => normReading(norm(i))))
  cases.push(mk('a-failed 显式', CASE_GROUPS[0], 'normalizeList', { mode: 'shaped', source: 'failed', message: '网关 502' }, (i) => normReading(norm(i))))
  cases.push(mk('a 什么都没返', CASE_GROUPS[0], 'normalizeList', { mode: 'absent' }, (i) => normReading(norm(i))))
  cases.push(mk('a 抛错带原因', CASE_GROUPS[0], 'normalizeList', { mode: 'raised', kind: 'network', message: '连不上' }, (i) => normReading(norm(i))))
  cases.push(mk('a 抛错没原因', CASE_GROUPS[0], 'normalizeList', { mode: 'raised', kind: 'network', message: '' }, (i) => normReading(norm(i))))
  cases.push(mk('a 空数组是真给了零个', CASE_GROUPS[0], 'normalizeList', { mode: 'shaped', source: 'live', models: [] }, (i) => normReading(norm(i))))
  cases.push(mk('a 名字里的空白与空项', CASE_GROUPS[0], 'normalizeList', { mode: 'shaped', source: 'live', models: ['  m1  ', '', '   ', 'm2'] }, (i) => normReading(norm(i))))
  cases.push(mk('a 来源不在三档', CASE_GROUPS[0], 'normalizeList', { mode: 'shaped', source: 'maybe', models: ['m1'] }, (i) => normReading(norm(i))))
  cases.push(mk('a 原因里塞了 Key', CASE_GROUPS[0], 'normalizeList', { mode: 'shaped', source: 'failed', message: '鉴权没过 sk-ABCDEFGHIJKLMNOP' }, (i) => normReading(norm(i))))

  /* ---------------- B 候选选择 ---------------- */
  const pick = (i) => mv.pickCandidates(roles.roleStatuses(i.env, i.channelModel || ''), i.listedModels ?? null)
  cases.push(mk('b 只有三档', CASE_GROUPS[1], 'pickCandidates', { env: { STEPX_MODEL_PRIMARY: 'm1', STEPX_MODEL_VISION: 'm2' }, listedModels: [] }, (i) => pick(i)))
  cases.push(mk('b 目录补位', CASE_GROUPS[1], 'pickCandidates', { env: { STEPX_MODEL_PRIMARY: 'm1' }, listedModels: ['m1', 'x2', 'x3', 'x4'] }, (i) => pick(i)))
  cases.push(mk('b 主档回落通道名', CASE_GROUPS[1], 'pickCandidates', { env: {}, channelModel: 'chan-1', listedModels: [] }, (i) => pick(i)))
  cases.push(mk('b 上限截到三', CASE_GROUPS[1], 'pickCandidates', { env: { STEPX_MODEL_PRIMARY: 'm1', STEPX_MODEL_VISION: 'm2', STEPX_MODEL_LIGHT: 'm3' }, listedModels: ['x9'] }, (i) => pick(i)))
  cases.push(mk('b 空白档名不算', CASE_GROUPS[1], 'pickCandidates', { env: { STEPX_MODEL_PRIMARY: '  ', STEPX_MODEL_VISION: 'm2' }, listedModels: [] }, (i) => pick(i)))
  cases.push(mk('b 目录里的空白与重复', CASE_GROUPS[1], 'pickCandidates', { env: { STEPX_MODEL_PRIMARY: 'm1' }, listedModels: ['', 'm1', ' m2 ', 'm2'] }, (i) => pick(i)))
  cases.push(mk('b 没给目录也不报错', CASE_GROUPS[1], 'pickCandidates', { env: {}, listedModels: null }, (i) => pick(i)))

  /* ---------------- C 逐候选判定 ---------------- */
  const cand = { model: 'm1', role: '主', source: 'role', hasConsumer: true, pending: '' }
  const judge = (i) => (i.verdict.mode === 'raised'
    ? mv.judgeCandidate(cand, verdictFromThrow(i.verdict))
    : mv.judgeCandidate(cand, toValueOrThrow(i.verdict)))
  cases.push(mk('c 通了', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'shaped', ok: true, ms: 120 } }, (i) => judge(i)))
  cases.push(mk('c 没通带原因', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'shaped', ok: false, kind: 'model_missing', message: '没这个模型', ms: 88 } }, (i) => judge(i)))
  cases.push(mk('c 没通没原因有档名', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'shaped', ok: false, kind: 'timeout', ms: 30000 } }, (i) => judge(i)))
  cases.push(mk('c 没通没档名', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'shaped', ok: false } }, (i) => judge(i)))
  cases.push(mk('c 结论不是布尔', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'shaped', kind: 'odd', message: '回了个字符串' } }, (i) => judge(i)))
  cases.push(mk('c 什么都没返', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'absent' } }, (i) => judge(i)))
  cases.push(mk('c 抛错', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'raised', kind: 'network', message: '连不上', elapsedMs: 0 } }, (i) => judge(i)))
  cases.push(mk('c 抛错没归因', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'raised', kind: '', message: '', elapsedMs: 0 } }, (i) => judge(i)))
  cases.push(mk('c 负数计时不算数', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'shaped', ok: true, ms: -5 } }, (i) => judge(i)))
  cases.push(mk('c 原因里塞 Key', CASE_GROUPS[2], 'judgeCandidate', { verdict: { mode: 'shaped', ok: false, kind: 'auth', message: 'Bearer abcdef123456 被拒' } }, (i) => judge(i)))

  /* ---------------- D 跳过归因 ---------------- */
  const sk = (i) => mv.skippedRoles(i.statuses, i.candidates ?? [])
  cases.push(mk('d 没配且没消费者', CASE_GROUPS[3], 'skippedRoles', { statuses: [{ role: '看图', effective: null, written: false, hasConsumer: false, pending: 'T-MIKA-2（图片 / 截图表格导入）' }] }, (i) => sk(i)))
  cases.push(mk('d 写了但空白', CASE_GROUPS[3], 'skippedRoles', { statuses: [{ role: '轻量', effective: null, written: true, hasConsumer: false, pending: '尚未立项' }] }, (i) => sk(i)))
  cases.push(mk('d 主档没回落', CASE_GROUPS[3], 'skippedRoles', { statuses: [{ role: '主', effective: null, written: false, hasConsumer: true, pending: '' }] }, (i) => sk(i)))
  cases.push(mk('d 同名被去重', CASE_GROUPS[3], 'skippedRoles', { statuses: [{ role: '看图', effective: 'm1', written: true, hasConsumer: false, pending: '' }], candidates: [{ model: 'm1' }] }, (i) => sk(i)))
  cases.push(mk('d 试过的档不进跳过', CASE_GROUPS[3], 'skippedRoles', { statuses: [{ role: '主', effective: 'm1', written: true, hasConsumer: true, pending: '' }], candidates: [{ model: 'm1' }] }, (i) => sk(i)))

  /* ---------------- E 整轮 ---------------- */
  cases.push(mk('e 完全没 transport', CASE_GROUPS[4], 'verifyAccess', { env: { STEPX_MODEL_PRIMARY: 'm1' }, transport: null }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 只给列目录', CASE_GROUPS[4], 'verifyAccess', { env: { STEPX_MODEL_PRIMARY: 'm1' }, transport: { hasListModels: true, hasCallOnce: false, list: { mode: 'shaped', source: 'live', models: ['m1', 'x2'] } } }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 没试调用通道时带解释', CASE_GROUPS[4], 'verifyAccess', { env: { STEPX_MODEL_PRIMARY: 'm1' }, transport: { hasListModels: true, hasCallOnce: false, callNote: '这条通道只认流式端点，试调用得走另一格', list: { mode: 'shaped', source: 'live', models: [] } } }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 混合三态', CASE_GROUPS[4], 'verifyAccess', {
    env: { STEPX_MODEL_PRIMARY: 'm1', STEPX_MODEL_VISION: 'm2', STEPX_MODEL_LIGHT: 'm3' },
    transport: {
      hasListModels: true, hasCallOnce: true,
      list: { mode: 'shaped', source: 'live', models: ['m1', 'm2', 'm3'] },
      calls: {
        m1: { mode: 'shaped', ok: true, ms: 210 },
        m2: { mode: 'shaped', ok: false, kind: 'model_missing', message: '没这个模型', ms: 40 },
        m3: { mode: 'shaped', ms: 55 },
      },
    },
  }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 列目录抛错但档名还在', CASE_GROUPS[4], 'verifyAccess', {
    env: { STEPX_MODEL_PRIMARY: 'm1' },
    transport: { hasListModels: true, hasCallOnce: true, list: { mode: 'raised', kind: 'network', message: '连不上' }, defaultCall: { mode: 'shaped', ok: true, ms: 99 } },
  }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 服务商不给目录', CASE_GROUPS[4], 'verifyAccess', {
    env: { STEPX_MODEL_PRIMARY: 'm1' },
    transport: { hasListModels: true, hasCallOnce: true, list: { mode: 'shaped', source: 'none', message: '' }, defaultCall: { mode: 'shaped', ok: false, kind: 'none', message: '', ms: 12 } },
  }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 一个候选都没有', CASE_GROUPS[4], 'verifyAccess', {
    env: {},
    transport: { hasListModels: true, hasCallOnce: true, list: { mode: 'shaped', source: 'live', models: [] }, defaultCall: { mode: 'shaped', ok: true, ms: 7 } },
  }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 阻塞原因写进目录档', CASE_GROUPS[4], 'verifyAccess', { env: {}, blockedNote: '这一档没配 Key，整轮先不到 transport 那一步', transport: null }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 候选过上限要说截断', CASE_GROUPS[4], 'verifyAccess', {
    env: { STEPX_MODEL_PRIMARY: 'm1', STEPX_MODEL_VISION: 'm2', STEPX_MODEL_LIGHT: 'm3' },
    transport: { hasListModels: true, hasCallOnce: true, list: { mode: 'shaped', source: 'live', models: ['m4', 'm5'] }, defaultCall: { mode: 'shaped', ok: true, ms: 10 } },
  }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 试调用全抛', CASE_GROUPS[4], 'verifyAccess', {
    env: { STEPX_MODEL_PRIMARY: 'm1' },
    transport: { hasListModels: true, hasCallOnce: true, list: { mode: 'shaped', source: 'live', models: [] }, defaultCall: { mode: 'raised', kind: 'network', message: '连不上', elapsedMs: 0 } },
  }, (i) => wholeRun(i, mv, roles)))
  cases.push(mk('e 目录给了没配的档名', CASE_GROUPS[4], 'verifyAccess', {
    env: {},
    transport: { hasListModels: true, hasCallOnce: true, list: { mode: 'shaped', source: 'live', models: ['x1', 'x2'] }, defaultCall: { mode: 'shaped', ok: true, ms: 5 } },
  }, (i) => wholeRun(i, mv, roles)))

  /* ---------------- F 摘要与档位 ---------------- */
  const envCases = [
    { env: {}, channelModel: '' },
    { env: { STEPX_MODEL_PRIMARY: 'm1' }, channelModel: '' },
    { env: { STEPX_MODEL_PRIMARY: '' }, channelModel: 'chan-1' },
    { env: { STEPX_MODEL_VISION: 'v1', STEPX_MODEL_LIGHT: 'l1' }, channelModel: 'chan-1' },
    { env: { STEPX_MODEL_PRIMARY: '  两边空白也算没写  ' }, channelModel: '' },
  ]
  envCases.forEach((i, n) => cases.push(mk(`f 档位实况 ${n + 1}`, CASE_GROUPS[5], 'roles', i, (x) => roles.roleStatuses(x.env, x.channelModel || ''))))
  cases.push(mk('f 摘要只出计数', CASE_GROUPS[5], 'summary', { run: { at: FIXED_NOW, listed: 'live', summary: { tried: 3, passed: 1, failed: 1, unverified: 1 }, maxCandidates: 3 } }, (i) => mv.verifySummaryOf(i.run)))
  cases.push(mk('f 没跑过就是 null', CASE_GROUPS[5], 'summary', { run: null }, (i) => mv.verifySummaryOf(i.run)))

  /* ---------------- G 脱敏 ---------------- */
  const redact = (i) => real.redactCredential(i.textIn, i.keyIn || '')
  cases.push(mk('g Bearer 形状', CASE_GROUPS[6], 'redact', { textIn: 'header: Bearer ABCD1234xyz', keyIn: '' }, (i) => redact(i)))
  cases.push(mk('g sk 形状', CASE_GROUPS[6], 'redact', { textIn: '用了 sk-ABCDEFGHIJKLMNOP 这一枚', keyIn: '' }, (i) => redact(i)))
  cases.push(mk('g 会话票据留名字', CASE_GROUPS[6], 'redact', { textIn: 'DSESSIONID=abcdef123456 过期', keyIn: '' }, (i) => redact(i)))
  /* 两条分开才说清两件事：自家 Key 那一档不看长度（步骤①），
   * 会话 cookie 那一档看长度（步骤②，值不足四位就不许拿去整串替换——否则 `true` 这种标志位会被抹平整包）。 */
  cases.push(mk('g 自家 Key 短于四位也换', CASE_GROUPS[6], 'redact', { textIn: '鉴权失败 abc 被拒', keyIn: 'abc' }, (i) => redact(i)))
  cases.push(mk('g 会话 cookie 值不足四位不抹', CASE_GROUPS[6], 'redact', { textIn: 'authorization=ab 之后还有话', keyIn: '' }, (i) => redact(i)))
  cases.push(mk('g 没有凭据原样过', CASE_GROUPS[6], 'redact', { textIn: '服务商回了 502，重试即可', keyIn: '' }, (i) => redact(i)))
  cases.push(mk('g Key 出现在回显里', CASE_GROUPS[6], 'redact', { textIn: 'body echoed: sk-AAAAAAAAAAAAAAAA and Bearer BBBBBBBBBBBB', keyIn: 'sk-AAAAAAAAAAAAAAAA' }, (i) => redact(i)))
  cases.push(mk('g 长文本截到二百二', CASE_GROUPS[6], 'safeReason', { textIn: `x ${'y'.repeat(300)}` }, (i) => mv.verifySummaryOf(null) === null && safeReasonVia(mv, i.textIn)))

  const flat = []
  for (const c of cases) {
    const reading = await c.reading
    flat.push({ id: c.id, group: c.group, kind: c.kind, input: canon(c.input), reading: canon(reading) })
  }
  return flat
}

/**
 * `safeReason` 不是引擎导出的成员，但它就在 `normalizeList` 的失败原因那一格里——
 * 想问"超长原因怎么被截"，就拿一条超长的原因走一次目录归一，别去复制那两行实现。
 */
function safeReasonVia(mv, long) {
  const out = mv.normalizeList({ source: 'failed', message: long }, null)
  return { reason: out.reason, length: out.reason.length }
}

export const MODEL_VERIFY_CASE_GROUPS = CASE_GROUPS
