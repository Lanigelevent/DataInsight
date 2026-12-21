/* =============================================================================
 * stepx/test/real-model-check.js —— 真模型通道的真跑档闸门（批 D-2）
 *
 * 一句话说明本门禁证什么：`lib/real-model.js` 把**第二条**模型执行体接到 `agent-loop.js`
 * 的同一个 `chat` 口子上。这句话有两半，两半都得有证据，缺一半就是没证：
 *   ① 尺子同一把 —— 三组语义判据（EX-05 逐数审计 / EX-06 列角色 / EX-07 追问同源）用的
 *      必须是 lib 里那一份函数对象，不是这里另抄的一份；
 *   ② 真跑也成立 —— 在**真实注册表、真实数据集、真实模型返回**（或等价的回放返回）上，
 *      这三组判据一条条读得出数；读不出的时候本门禁说"没测成"，绝不说"过了"。
 *
 * 批 E-2 起还有第三半：③ 产品面也接得上 —— [7] 节从能力自己的 `exec` 打进来，通道选择器、
 * 抬头说法、回落归属、列角色拦截都走产品那条路，不再由本门禁复制一遍编排。
 * （上面那句"这句话有两半"是 D-2 时写的，分母到 E-2 变成三半——旧句原样留着，新账在这里追加。）
 * [7] 用回环上现取端口的回放 HTTP 服务（零外联）与 `REHEARSAL_KEY` 那把假串；能力读的是
 * `process.env`（产品路径没有注入口），所以这一节临时写它、finally 逐格原样还原并断言还原。
 *
 * 三档模式（决定这一轮能不能交绿）：
 *   缺省（什么都不给）  → 诚实性节 + 全部离线对照照跑，但**没有真跑读数 ⇒ 退出码 2（不作数）**。
 *   --rehearsal        → 回放档：注入 fetch、合成 env（**绝不写 process.env**）、base 固定指向
 *      回环 127.0.0.1:7798（没人监听）。这一档证"接线"：装配、协议、审计、约束、快照、追问
 *      整条链真跑通，模型那一格是脚本。跑绿也只是 2 ——「接线已证、模型未证」。
 *   DI_REAL_MODEL=1    → 真跑档：env 里开关与 Key 齐全才走，打真服务商；只有这一档能交 0。
 *   DI_REAL_MODEL=1 但开关没开 / 没 Key → 不作数（2），并按变量名说清楚缺哪一格。
 *
 * 为什么它**默认不在** gates.js 的十二道里：CI 永不联网，而把联网的门禁无条件挂进聚合器，
 * 会让每条流水线都因为"没人给 Key"变红——那不是判据红，是没人授权跑。gates.js 于是只在
 * `DI_REAL_MODEL=1` 时 run 它，缺省把它列进"跳过"并说明原因：未启用在汇总里看得见，不藏成一道绿。
 *
 * 凭据口径（逐条有判据，不靠自觉）：
 *   - Key 只从环境读（`STEPX_REAL_MODEL_KEY`）；装配层没有 key 形参，本模块也不写盘；
 *   - 结论行、缺口账、末行标记组成的**输出语料**按**值**扫 Key（真跑那把与回放那把都扫）；
 *   - 临时数据目录（tmp-store 的 mkdtemp，数据集就落在那里）逐文件扫一遍 ⇒ "零凭据落盘"
 *     是实测的，不是"我没写"这句自述；扫描分母为 0 时本门禁判据红（不许空转冒充扫过）；
 *   - Key 进过对话就视为已暴露 ⇒ 轮换；本文件任何地方不抄 Key 的值。
 *
 * 退出码（C-040 三态，出处与其余六道门禁同一个 `test/evidence-state.js`）：
 *   0 真跑档跑成且判据全绿；1 有判据真红（真红优先，缺口再多也不把它洗成"不作数"）；
 *   2 没有真红但这一轮没采到该采的证（未启用／没 Key／连不上／正文零处可审／只证了接线）。
 *
 * 末行一行机器可读标记（`== MARKERS real_model_check: k=v;k=v ==`），批 D-4 的解析器读它；
 * 字段名只在本文件的 `buildMarkers()` 里出现一次，改名等于改协议，要同批改解析器。
 * ========================================================================== */
'use strict'

require('./tmp-store')
const fs = require('node:fs')
const path = require('node:path')

const { HostRegistry } = require('../host/registry')
const real = require('../lib/real-model')
const modelBackend = require('../lib/model-backend')
const loopLib = require('../lib/agent-loop')
const runtime = require('../lib/agent-runtime')
const { verifyReport, runLoop } = loopLib
const {
  roleConstraintsFor, checkRoleConstraints, normalizeRoleOverride, validateRoleOverride,
  observedRoles, evidenceLines, collectFacts, buildSnapshot, buildFollowup, composePrompt,
  normalizeBrief, detailStepBudget, resolveStepBudget, resolveModelPreference, pickAgentProfile,
  engineLabel,
} = runtime
const { buildToolCatalog } = require('../lib/model-studio')
const { agentTools } = require('../lib/runtime-shared')
const { loadPromptAsset } = require('../lib/prompt-spec')
const { renderLoopProtocol, LOOP_PROTOCOL_VERSION } = require('../lib/prompt-template')
const { codeOf } = require('../lib/error-code')
const {
  createEvidenceLedger, exitCodeTrio, verdictLine, classifyEvidenceError, isEvidenceFailure,
} = require('./evidence-state')

const J = (o) => JSON.stringify(o)
const evidence = createEvidenceLedger('real-model-check')

let failures = 0
let checks = 0
let performed = 0
function assert(cond, detail) {
  checks += 1
  performed += 1
  if (cond) return true
  failures += 1
  console.log(`  ✗ ${detail}`)
  return false
}

/* 空转门槛分两档（本批新增的第一条"模式相关"门槛）：
 * [0][1][2][3][5][6] 在**所有模式**都跑，[4] 与 [5] 的真跑读数只在回放/真跑档跑。
 * 缺省档只证诚实性，门槛若跟着读数节一起抬，就会把"没跑"读成"没达标"——那是两件事。
 * 两档都只许更严不许更松（M3-C-038）。数值由首跑实测回写（余量留给"合并掉一条重复断言"，
 * 不是留给"某节整块没跑"——少跑一块会一次掉十条以上，这两条线都还拦得住）。
 * 首跑实测（DeepSeek 真跑一次 + 回放 + 缺省）：off=143、rehearsal=162、live=163 ⇒ 线画在 136/155。
 * 批 D-3 加了 endLine 的形状判据（诚实性表 9 档 × 2~3 条）后重新实测：off=169、rehearsal=188
 * ⇒ 线随之上移到 162/181（余量仍是"掉一条重复断言"级，掉一整块十条以上照样拦；只许更严 M3-C-038）。
 * 批 E-2 起 [7] 能力装配路径也跑在**所有模式**里——上面那句"跑哪几节"的枚举因此是
 * [0][1][2][3][5][6][7] 七节，不再是六节（计数词跟着枚举走：这条正是本仓反复钉的"散文计数与枚举脱钩"）。
 * 批 E-4 起 [8] 健康面实况同样在所有模式里跑（只读 env 对象、不起服务），枚举再进一位：
 * [0][1][2][3][5][6][7][8] 八节。
 * 同批重测：缺省=203、回放=223 ⇒ 线上移到 195/216，余量口径不变（掉一条断言级，掉一整块照样拦）。
 * 批 E-4 的 [8] 又添一批判据，实测缺省=228、回放=248 ⇒ 线随之上移到 220/240（只许更严 M3-C-038）。
 * 真跑档的分母要到有一次真跑采证才有实测；E-3 那一轮环境里没有 Key，live 档两次都退 2 不作数，
 * 所以这一版仍按缺省/回放画线，live 若掉到 240 以下由这一条自己报红。 */
const FLOOR_OFFLINE = 220
const FLOOR_RUN = 240

/* --------------------------------------------------------------- 模式与开关 */

const argv = process.argv.slice(2)
const FLAGS = {
  rehearsal: argv.includes('--rehearsal'),
  wantLive: process.env.DI_REAL_MODEL === '1' || argv.includes('--live'),
}

/* 回放档的 base 固定在回环一个没人监听的端口：拦截万一失效，结果只能是"连不上"（缺口），
 * 不可能悄悄变成外联。真跑档的 base 由 env 给，本文件不写死服务商地址。 */
const REHEARSAL_BASE = 'http://127.0.0.1:7798/v1'
const REHEARSAL_KEY = 'sk-rehearsal-0000000000000000000000000000'
const REHEARSAL_MODEL = 'rehearsal-scripted-1'

/**
 * 这一轮是哪种模式（纯函数，[0] 节按表逐档回放）。只读 env 的**值**做判断，
 * 交出来的对象里没有 Key（`decide` 的 live 分支只回 `model/base`）⇒ 可以放心进 marker。
 */
function decide(env, flags) {
  const sw = real.realModelEffective(env)
  if (flags.rehearsal) {
    return {
      mode: 'rehearsal',
      switchMode: sw.mode,
      env: {
        [real.REAL_MODEL_ENV.backend]: 'real',
        [real.REAL_MODEL_ENV.key]: REHEARSAL_KEY,
        [real.REAL_MODEL_ENV.base]: REHEARSAL_BASE,
        [real.REAL_MODEL_ENV.model]: REHEARSAL_MODEL,
        [real.REAL_MODEL_ENV.deadlineMs]: '60000',
      },
      model: REHEARSAL_MODEL,
      base: REHEARSAL_BASE,
    }
  }
  if (!flags.wantLive) return { mode: 'off', switchMode: sw.mode, env: null }
  if (sw.mode !== 'real') {
    return {
      mode: 'refused', switchMode: sw.mode, env: null, why: 'switch_off',
      message: `要求真跑（DI_REAL_MODEL=1）但通道开关没开：${real.REAL_MODEL_ENV.backend} 不是 real/on/1`,
    }
  }
  if (!sw.ready) {
    return { mode: 'gap', switchMode: sw.mode, env: null, why: sw.reason, missing: sw.missing, message: sw.message }
  }
  return { mode: 'live', switchMode: sw.mode, env, model: sw.model, base: sw.base }
}

/**
 * 三态裁决（纯函数）。这是本门禁唯一的出口算法：[0] 节按表测它，末行按它退出——
 * 测的就是用的那一份，否则诚实性节在测一个没人调的函数。
 * 优先级只有三条：真红 > 缺口 > 没跑；0 只允许出现在"真跑档 + 零缺口 + 至少审过一处数字"。
 */
function conclude(input) {
  const failed = Number(input.failures) || 0
  const gaps = Number(input.gaps) || 0
  const audited = Number(input.auditChecked) || 0
  if (failed > 0) return { code: 1, verdict: 'red', text: `${failed} 条判据真红` }
  if (input.mode === 'rehearsal') {
    return { code: 2, verdict: 'gap', text: '回放档跑绿：接线已证、模型未证 ⇒ 本轮不作数' }
  }
  if (input.mode !== 'live') {
    return { code: 2, verdict: 'not_run', text: `${input.reason || '本轮没有真跑读数'} ⇒ 不作数（既不算全绿，也不是产品缺陷）` }
  }
  if (gaps > 0) return { code: 2, verdict: 'gap', text: `${gaps} 条采证缺口 ⇒ 本轮不作数` }
  if (audited === 0) return { code: 2, verdict: 'gap', text: '真跑档这一轮没有一处可审的数字断言（checked=0）⇒ 不作数，零判断不冒充结论' }
  return { code: 0, verdict: 'pass', text: '真跑档判据全绿' }
}

/**
 * 末行形状（纯函数）：把 `evidence-state.verdictLine` 与 `conclude` 并成一格。
 *
 * 为什么要有这一格：verdictLine 只看得见 **failures 与缺口** 两格，看不见 conclude 因为
 * 「没真跑 / 回放档 / 零处可审」作的不作数决定。于是首版产物里 off 与 rehearsal 两档的末行印的是
 * `✅ 真跑档：143 条判据，0 条失败，0 条采证缺口`，退出码却是 2 ——「没跑」与「绿」同形，
 * 正是本门禁立起来要拦的那件事（批 D-4 的统计脚本在旧产物上读到 2/3 命中，才把它揪出来）。
 * 规则只有一条：**非零退出永远不许以 ✅ 开头**；零退出必须以 ✅ 开头。文案本体仍由 verdictLine 单源，
 * 这里只改"要不要把绿字降级成不作数"，不另抄一套措辞（[1] 尺子同一性的同一族规矩）。
 */
function endLine(input) {
  const checks = Number(input.checks) || 0
  const failed = Number(input.failures) || 0
  const gaps = Number(input.gaps) || 0
  const code = Number(input.code) || 0
  const raw = verdictLine('真跑档', checks, failed, { count: gaps })
  if (code === 0 || !raw.startsWith('✅')) return raw
  return `⚠ 真跑档：${checks} 条判据，${failed} 条失败，${gaps} 条采证缺口 ⇒ 本轮不作数｜${input.text || '结案依据没给'}`
}

/**
 * 通道错误分诊（纯函数）：`red` / `gap:transport` / `gap:credential` / `gap:auth` /
 * `gap:quota` / `gap:deadline`。
 *
 * 分界照 `real-model.js` 头部那条刻意设计：**服务商答了话而我们形状不对**才是真红，其余都是
 * "这一轮没证到"。认不出 kind 的算真红而不是缺口——客户端每条失败都带 kind，不带就是产品缺陷，
 * 不许它借道缺口洗白（这是朝更严的方向，M3-C-038）。
 */
function triage(err) {
  if (err && err.deadlineExceeded === true) return 'gap:deadline'
  const kind = String((err && err.kind) || '')
  if (err && err.transport === true) return 'gap:transport'
  if (kind === 'network') return 'gap:transport'
  if (kind === 'no-key') return 'gap:credential'
  if (kind === 'auth') return 'gap:auth'
  if (kind === 'quota') return 'gap:quota'
  if (kind === 'bad-request') return 'red'
  return 'red'
}

/* ---------------------------------------------------------- 回放与分诊的夹具 */

function httpBody(status, json) {
  return { status, ok: status >= 200 && status < 300, async text() { return J(json) } }
}

function fetchReturning(status, json) {
  return async () => httpBody(status, json)
}

function transportError(code) {
  const err = new Error('fetch failed')
  err.code = code
  const cause = new Error(`connect ${code}`)
  cause.code = code
  err.cause = cause
  return err
}

/**
 * 脚本化模型（回放档的"模型"）。**只读真实喂给它的那份 messages**，与 studio-check 的
 * `modelTurns()` 同一套纪律：本文件里没有一处写死数据集编号、确认列名或步骤号——写死就等于
 * 把"约束生效"变成"脚本配合"。
 *
 * 无状态通道每轮全量重发，所以轮次、步号、确认列都能从当前 messages 里数出来：
 *   步号 = 宿主预检偏移（读提示词那一句）+ 自己已发起的调用数（数 assistant 条数）。
 * 第一次聚合**故意**按列画像里的"第一个数值列"填指标：它就是被宿主拦下的那一笔，拦下后
 * 从拒绝说明里读回用户确认的列再重发——这一段证明拒绝文案真的回到了模型上下文。
 */
function replayModel() {
  return async (messages) => {
    const prompt = String((messages[1] && messages[1].content) || '')
    const datasetId = (/数据集编号：([A-Za-z0-9_-]+)/.exec(prompt) || [])[1] || ''
    const confirmed = (/^\s*"metric":\s*"([^"]+)"/m.exec(prompt) || [])[1] || ''
    const offset = /宿主已先行取过一次列画像/.test(prompt) ? 1 : 0
    const issued = messages.filter((m) => m.role === 'assistant').length
    const last = [...messages].reverse().find((m) => /^<tool_result/.test(String(m.content || '')))
    const body = last ? String(last.content) : ''
    const payloadOf = (text) => {
      const m = /<tool_result[^>]*>([\s\S]*?)<\/tool_result>/.exec(text)
      return m ? m[1] : text
    }

    if (!body) {
      return { content: J({ thought: '先看列画像', tool: 'insight_get_column_profile', args: { datasetId } }) }
    }
    if (/name="insight_get_column_profile"/.test(body)) {
      const result = safeParse(payloadOf(body))
      const items = Array.isArray(result.items) ? result.items : []
      const numbers = items.filter((c) => c && c.type === 'number').map((c) => c.name)
      const texts = items.filter((c) => c && c.type === 'text').map((c) => c.name)
      /* 按画像里的**顺序**选，不按名字选：第一个数值列就是自动挑选会用的那一列，
       * 于是这一笔几乎必然与用户确认的列不同——正好把约束的牙咬给模型看。 */
      const metric = numbers[0] === confirmed ? numbers[1] || numbers[0] : numbers[0]
      return {
        content: J({
          thought: '按第一个数值列聚合',
          tool: 'insight_get_group_aggregate',
          args: { datasetId, dimension: texts[texts.length - 1], metric },
        }),
      }
    }
    if (/"rejected":\s*"role_conflict"/.test(body)) {
      const back = (/用户确认的是「([^」]+)」/.exec(body) || [])[1] || confirmed
      const sent = lastAggregateArgs(messages)
      return {
        content: J({
          thought: '改回用户确认的列重发',
          tool: 'insight_get_group_aggregate',
          args: { datasetId, dimension: sent.dimension, metric: back },
        }),
      }
    }
    const values = [...body.matchAll(/"value":\s*(-?[0-9]+(?:\.[0-9]+)?)/g)].map((m) => m[1])
    const labels = [...body.matchAll(/"label":\s*"([^"]*)"/g)].map((m) => m[1])
    const step = offset + issued
    const cited = values.map((v, i) => `${labels[i] || '某组'} ${v}〔步骤 ${step}〕`).join('，')
    return { content: J({ tool: 'finish', args: { report: `分组聚合看各组：${cited}。` } }) }
  }
}

function safeParse(text) {
  try {
    const v = JSON.parse(String(text))
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

/** 从对话里回读模型自己上一笔聚合用的维度列（脚本不写死列名，改列名也照跑）。 */
function lastAggregateArgs(messages) {
  for (const m of [...messages].reverse()) {
    if (m.role !== 'assistant') continue
    const text = String(m.content || '')
    if (!/insight_get_group_aggregate/.test(text)) continue
    let bodyText = text
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim())
    if (fenced) bodyText = fenced[1]
    const at = bodyText.indexOf('{')
    const parsed = at >= 0 ? safeParse(bodyText.slice(at)) : {}
    const args = (parsed.args && typeof parsed.args === 'object') ? parsed.args : {}
    return { dimension: args.dimension || '', metric: args.metric || '' }
  }
  return { dimension: '', metric: '' }
}

/** 回放 fetch：把脚本模型接成真的 HTTP 往返；记账给"每轮全量重发"这条协议成本一个实测分母。 */
function createReplayFetch(model, recorder) {
  return async (url, init) => {
    recorder.requests += 1
    let payload
    try {
      payload = JSON.parse(String(init && init.body))
    } catch {
      return httpBody(400, { error: { message: 'replay: body 不是 JSON' } })
    }
    if (!Array.isArray(payload.messages) || !payload.messages.length) {
      return httpBody(400, { error: { message: 'replay: messages 为空' } })
    }
    const answer = await model(payload.messages)
    return httpBody(200, {
      model: payload.model,
      choices: [{ message: { content: answer.content }, finish_reason: 'stop' }],
      usage: { total_tokens: 1200 },
    })
  }
}

/** 真跑档的 fetch：只加计数，不改任何行为。 */
function createCountingFetch(recorder) {
  return async (url, init) => {
    recorder.requests += 1
    return globalThis.fetch(url, init)
  }
}

/* ----------------------------------------------------- 真注册表 + 真数据集面 */

/* 样例表刻意做成"两列都能当指标"：数量与金额都是数值列，两种口径的分组和不同
 * （55/85 与 6300/6900）——于是**报告里的数本身**就能证明聚合了哪一列，不靠检索提示词。 */
const ROLE_CSV = [
  '月份,门店,渠道,数量,金额',
  '2024-01,东店,线上,10,1200',
  '2024-01,西店,线下,20,1800',
  '2024-02,东店,线下,15,900',
  '2024-02,西店,线上,25,2100',
  '2024-03,东店,线上,30,3000',
  '2024-03,西店,线下,40,4200',
].join('\n')

function loadHostAbilities() {
  const map = new Map()
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('_')) continue
      const full = path.join(dir, name)
      if (fs.statSync(full).isDirectory()) {
        walk(full)
        continue
      }
      if (!name.endsWith('.js')) continue
      const mod = require(full)
      for (const a of Array.isArray(mod) ? mod : [mod]) {
        if (a && typeof a.method === 'string' && a.method) map.set(a.method, a)
      }
    }
  }
  walk(path.join(__dirname, '..', 'abilities'))
  return map
}

/** 与 server.js / studio-check 同一条能力通路：宿主能力优先，其次插件能力。 */
function makeExecAny(registry, hostMap, spy) {
  const describeAny = (method) => hostMap.get(method) || registry.describe(method)
  const execAny = async (method, params, depth = 0) => {
    if (Array.isArray(spy)) {
      try {
        spy.push({ method, params: JSON.parse(J(params === undefined ? null : params)) })
      } catch {
        spy.push({ method, params: null })
      }
    }
    if (depth > 4) return { ok: false, code: 'invalid_params', error: '能力调用嵌套超过 4 层（可能是成环）' }
    const hit = hostMap.get(method)
    if (hit) {
      try {
        return { ok: true, result: await hit.exec(params || {}) }
      } catch (e) {
        return { ok: false, code: codeOf(e), error: e.message }
      }
    }
    if (registry.has(method)) {
      return registry.exec(method, params, { describe: describeAny, call: (m, p) => execAny(m, p, depth + 1) })
    }
    return { ok: false, code: 'unknown_method', error: `未知能力: ${method}` }
  }
  return { execAny, describeAny }
}

/* ------------------------------------------------------------------ 运行读数 */

const RUN = {
  mode: 'off', requests: 0, turns: 0, calls: 0, failed: 0, repairs: 0,
  stopReason: '', auditStatus: '', auditChecked: 0, auditUncited: 0, auditIssues: 0,
  roleRefusals: 0, roleViolationsReached: 0, constrainedCalls: 0,
  snapshotEvidence: 0, followupFlipped: 0, datasetId: '', model: '',
  seededSteps: 0, promptOffset: 0, budget: 0, deadlineMs: 0, reportChars: 0,
  ranLoop: false, lastChatError: null,
}

/* 措辞缺口的现状旗子：默认"缺"，只有 [1] 里那几条真跑 transport 的说法判据全部通过才立成"不缺"。
 * E-1 之前它恒为缺（偏差留痕）；末行 marker 的 real_engine_wording 读的就是这一格。 */
const WORDING = { engineMissing: true }

/* ==========================================================================
 * [0] 诚实性三态分诊表（三档模式都跑；"没跑不许说绿"的出处就在这节）
 * ======================================================================= */

async function sectionHonesty() {
  const envKey = real.REAL_MODEL_ENV.key
  const envBase = real.REAL_MODEL_ENV.base
  const envBackend = real.REAL_MODEL_ENV.backend
  const offEnv = {}
  const noKeyEnv = { [envBackend]: 'real' }
  const readyEnv = { [envBackend]: 'real', [envKey]: 'sk-table-probe-0000000000000000', [envBase]: 'https://example.invalid/v1' }

  /* —— decide：五种输入形状 → 五种出口，逐档对号 —— */
  assert(decide(offEnv, { rehearsal: false, wantLive: false }).mode === 'off', '缺省档应判"未启用"')
  const d2 = decide(offEnv, { rehearsal: false, wantLive: true })
  assert(d2.mode === 'refused' && d2.why === 'switch_off', `要真跑但开关没开应判 refused/switch_off，实际 ${J({ m: d2.mode, w: d2.why })}`)
  const d3 = decide(noKeyEnv, { rehearsal: false, wantLive: true })
  assert(d3.mode === 'gap' && d3.why === 'needs_login', `开了但没 Key 应判 gap/needs_login，实际 ${J({ m: d3.mode, w: d3.why })}`)
  assert(Array.isArray(d3.missing) && d3.missing.join() === envKey, `缺 Key 要说得出缺哪一格（变量名），实际 ${J(d3.missing)}`)
  const d4 = decide(readyEnv, { rehearsal: false, wantLive: true })
  /* live 分支把 env **原样引用**交回给装配层（Key 不进新对象、不进字符串）；不泄漏的保证
   * 落在出口面：[6] 按值扫输出语料与临时目录，末行标记单独再扫一次。 */
  assert(d4.mode === 'live' && d4.model === real.DEFAULT_MODEL && d4.env === readyEnv && d4.base === 'https://example.invalid/v1',
    `开关+Key 齐应判 live、带模型名与地址、env 原样引用交回，实际 ${J({ m: d4.mode, mo: d4.model, same: d4.env === readyEnv })}`)
  const d5 = decide(readyEnv, { rehearsal: true, wantLive: true })
  assert(d5.mode === 'rehearsal' && d5.base === REHEARSAL_BASE && d5.env[envKey] === REHEARSAL_KEY,
    `--rehearsal 应压过真跑、指向回环 base、并用回放那把 Key，实际 ${J({ m: d5.mode, b: d5.base })}`)

  /* —— conclude：真红优先、没跑不许 0、checked=0 不许 passed —— */
  const table = [
    ['缺省未启用', { mode: 'off', failures: 0, gaps: 0, auditChecked: 0 }, 2, 'not_run'],
    ['要真跑但开关没开', { mode: 'refused', failures: 0, gaps: 0, auditChecked: 0 }, 2, 'not_run'],
    ['开了但没 Key', { mode: 'gap', failures: 0, gaps: 0, reason: '缺凭据' }, 2, 'not_run'],
    ['回放档跑绿', { mode: 'rehearsal', failures: 0, gaps: 0, auditChecked: 3 }, 2, 'gap'],
    ['真跑全绿且有可审数字', { mode: 'live', failures: 0, gaps: 0, auditChecked: 3 }, 0, 'pass'],
    ['真跑全绿但零处可审', { mode: 'live', failures: 0, gaps: 0, auditChecked: 0 }, 2, 'gap'],
    ['真跑有缺口无真红', { mode: 'live', failures: 0, gaps: 2, auditChecked: 3 }, 2, 'gap'],
    ['真跑既有真红又有缺口', { mode: 'live', failures: 1, gaps: 5, auditChecked: 3 }, 1, 'red'],
    ['回放档判据真红', { mode: 'rehearsal', failures: 2, gaps: 1, auditChecked: 0 }, 1, 'red'],
  ]
  for (const [name, input, code, verdict] of table) {
    const got = conclude(input)
    assert(got.code === code && got.verdict === verdict, `诚实性表「${name}」期望 ${code}/${verdict}，实际 ${J(got)}`)
  }
  for (const input of [{ mode: 'off' }, { mode: 'rehearsal' }, { mode: 'gap' }, { mode: 'live', gaps: 1, auditChecked: 1 }]) {
    const got = conclude({ failures: 0, gaps: 0, auditChecked: 0, ...input })
    if (got.code !== 0) assert(!/通过/.test(got.text), `不作数的结案文案不许说"通过"：${got.text}`)
  }

  /* —— endLine：末行的三态形状与退出码**同向**（同一张表逐档真跑出口那一份函数）——
   * 起因为什么在这：首版产物的 off 与 rehearsal 两档末行印 `✅ …0 条采证缺口`、退出码却是 2，
   * 批 D-4 的统计脚本把"绿"与"没跑"读成同一个形状才发现它（3 份旧读数里 2 份形状矛盾）。
   * 这里不另写期望文案，只钉方向：退 0 必须以 ✅ 开头，非零永远不许；退 2 必须落进"不作数"那一支，
   * 退 1 必须落进"真红"那一支并把条数带出来；判据条数在末行只许出现一次。 */
  for (const [name, input, code] of table) {
    const line = endLine({
      code, checks: 128, failures: input.failures || 0, gaps: input.gaps || 0, text: conclude(input).text,
    })
    if (code === 0) assert(line.startsWith('✅'), `诚实性表「${name}」退 0 的末行必须以 ✅ 开头，实际 ${J(line)}`)
    else assert(!line.startsWith('✅'), `诚实性表「${name}」退 ${code} 的末行不许以 ✅ 开头（"没跑"与"绿"不能同形），实际 ${J(line)}`)
    if (code === 2) assert(line.startsWith('⚠') && line.includes('⇒ 本轮不作数'), `退 2 的末行要落进"不作数"那一支：${J(line)}`)
    if (code === 1) assert(line.startsWith('❌') && line.includes(`${input.failures} 条失败`), `退 1 的末行要落进"判据真红"那一支并带条数：${J(line)}`)
    assert(/^(✅|❌|⚠) 真跑档：128 条判据，\d+ 条失败/.test(line) && (line.match(/条判据/g) || []).length === 1,
      `末行的判据条数只许出现一次且与传入的 128 一致：${J(line)}`)
  }

  /* —— triage：**跑在真客户端错误上**，不是跑在想象的形状上 —— */
  const cases = [
    ['401 凭据被拒', 401, { error: { message: 'bad key' } }, 'gap:auth', false],
    ['429 限流', 429, {}, 'gap:quota', false],
    ['402 余额不足', 402, {}, 'gap:quota', false],
    ['400 形状不对', 400, { error: { message: 'bad shape' } }, 'red', false],
    ['404 路径不对', 404, {}, 'red', false],
    ['405 方法不对', 405, {}, 'red', false],
    ['500 服务端没答', 500, {}, 'gap:transport', false],
    ['传输层失败', null, null, 'gap:transport', true],
  ]
  for (const [name, status, json, want, netFail] of cases) {
    const client = real.createRealModelClient({
      key: REHEARSAL_KEY, baseUrl: REHEARSAL_BASE, model: REHEARSAL_MODEL,
      fetchImpl: netFail ? () => { throw transportError('ECONNREFUSED') } : fetchReturning(status, json),
    })
    let err = null
    try {
      await client.complete([{ role: 'user', content: 'x' }], {})
      assert(false, `分诊表「${name}」客户端竟然没报错——这一档没测到`)
      continue
    } catch (e) {
      err = e
    }
    assert(triage(err) === want, `分诊「${name}」期望 ${want}，实际 ${triage(err)}（kind=${err.kind}）`)
    const harnessKind = classifyEvidenceError(err)
    if (want === 'red') {
      /* 真红优先于缺口（M3-C-040）：HTTP 已应答的消息**故意不带 目标=**，带了就会被
       * harness 的兜底正则读成"连不上"，产品缺陷当场被洗成一次没测成。 */
      assert(harnessKind !== 'unreachable', `「${name}」是真红，但 classifyEvidenceError 读成 unreachable ⇒ 红会被洗成缺口`)
      assert(!String(err.message).includes('目标='), `真红（HTTP 已应答）的消息不许带 目标=，实际 ${J(String(err.message).slice(0, 120))}`)
    }
    if (netFail) {
      assert(harnessKind === 'unreachable' && String(err.message).includes('目标='),
        `传输层档必须同时被 harness 认成 unreachable 且消息带 目标=（现场端口复检靠它），实际 ${J({ harnessKind, msg: String(err.message).slice(0, 140) })}`)
    }
    assert(!String(err.message).includes(REHEARSAL_KEY), `「${name}」的错误消息里带出了 Key`)
  }
  assert(triage(new Error('某个没标 kind 的异常')) === 'red', '不带 kind 的错误应判红（缺口只描述有出处的档位）')

  /* 时限档位：默认值必须与宿主 150 秒能力超时对齐（留兜底余量），配小了不放宽。 */
  assert(real.clampInt('1', real.DEFAULT_DEADLINE_MS, 5000, 600000) === 5000, '总时限下限应夹在 5000（只许更严）')
  assert(real.DEFAULT_DEADLINE_MS <= 135000, `缺省总时限必须 ≤135 秒，实际 ${real.DEFAULT_DEADLINE_MS}`)

  /* 装配层没有 key 形参：Key 只能来自环境（源码级判据，比"我看过了"稳）。 */
  const runSrc = Function.prototype.toString.call(real.createRealModelRun)
  assert(!/\boptions\.key\b/.test(runSrc), 'createRealModelRun 里出现了 options.key：Key 就有了第二条进入路径')
}

/* ==========================================================================
 * [1] 尺子同一性（判据从 lib 导入；这里不另抄一份，也不许另抄）
 * ======================================================================= */

function sectionRulerIdentity() {
  const source = fs.readFileSync(path.join(__dirname, 'real-model-check.js'), 'utf8').replace(/\r\n/g, '\n')
  /* 防"第二把尺子"：本门禁不许自己**定义** lib 的那几个判据函数。
   * 判据用运行时拼出来的正则找定义，而不是把 'function verifyReport' 写成字面量——
   * 写成字面量会让这条判据永远命中自己的清单（首跑实测：十条全红在清单上）。 */
  const forbiddenNames = [
    'verifyReport', 'checkRoleConstraints', 'roleConstraintsFor', 'buildSnapshot', 'buildFollowup',
    'evidenceLines', 'classifyEvidenceError', 'exitCodeTrio', 'verdictLine', 'createEvidenceLedger',
  ]
  const defRe = new RegExp(`^\\s*(?:function\\s+(${forbiddenNames.join('|')})\\s*\\(|const (${forbiddenNames.join('|')})\\s*=)`, 'm')
  const selfDef = defRe.exec(source)
  assert(!selfDef, `本门禁里定义了 ${(selfDef && (selfDef[1] || selfDef[2])) || ''}：判据必须从 lib / evidence-state 导入，另抄一份就是第二把尺子（M3-C-018）`)
  /* 「导入了就得用上」：只 require 不调用 = 判据空转。逐个名字找**调用点**（定义已经上面拦掉）。 */
  for (const name of forbiddenNames.slice(0, 6)) {
    assert(new RegExp(`${name}\\(`).test(source.replace(defRe, '')), `${name} 只被导入没被调用：这条判据在本门禁里是摆设`)
  }

  /* 同不同名不算同一把尺子，对象身份才算。 */
  assert(loopLib.verifyReport === verifyReport, 'agent-loop 导出的 verifyReport 与循环内部用的不是同一个函数对象')
  assert(runtime.checkRoleConstraints === checkRoleConstraints, 'agent-runtime 导出的 checkRoleConstraints 身份不稳定')
  assert(runtime.buildSnapshot === buildSnapshot, 'agent-runtime 导出的 buildSnapshot 身份不稳定')

  const authorities = [
    ['verifyReport 的引用裁决', verifyReport, ['not-in-step-result', 'step-missing', 'uncited']],
    ['checkRoleConstraints 的点名文案', checkRoleConstraints, ['本轮这一格必须由用户确认的', '用户确认的是']],
    ['buildSnapshot 的证据与分母', buildSnapshot, ['snapshotVersion', 'columnsChecked']],
    ['buildFollowup 的快照优先', buildFollowup, ['snapshot', 'FOLLOWUP_NO_MODEL']],
    ['roleConstraintsFor 只认声明参数', roleConstraintsFor, ['inputSchema', 'PARAM_ROLE']],
  ]
  for (const [label, fn, markers] of authorities) {
    const text = Function.prototype.toString.call(fn)
    for (const marker of markers) {
      assert(text.includes(marker), `${label}：导入的函数体里没有 ${marker} —— 尺子被换掉了，本门禁的判读不再对应产品实现`)
    }
  }

  /* 跨文件锚点：步数偏移那句契约话必须同时活在能力与本门禁里，任一侧改字都会被抓
   * （正文〔步骤 n〕与轨迹序号同源那条不变式，EX-06 第 4 步）。 */
  const abilitySource = fs.readFileSync(
    path.join(__dirname, '..', 'abilities', '_str_agent_dev', 'stragent_generate_report.js'), 'utf8').replace(/\r\n/g, '\n')
  const STEP_SENTENCE = '宿主已先行取过一次列画像'
  assert(abilitySource.includes(STEP_SENTENCE) && source.includes(STEP_SENTENCE),
    `步数偏移那句契约话两侧都要在：能力=${abilitySource.includes(STEP_SENTENCE)} 本文件=${source.includes(STEP_SENTENCE)}`)

  /* 批 E-1 的接线锚点。这一条原来是"仍未发生 ⇒ 判红"的偏差留痕（真跑通道没接进能力的开关面），
   * 接线落地后**同批**换成正向锚点：能力必须自己装配真跑通道，并且只用 lib 导出的那一套词表。
   * 任一侧改名、删掉或另起一种写法 ⇒ 判红——门禁与产品口径不许分叉（原句口径见 D3-D-052 第 9 条）。 */
  for (const anchor of ['createRealModelRun', 'realModelSwitchState', 'REAL_MODEL_TRANSPORT', 'REAL_MODEL_ENV']) {
    assert(abilitySource.includes(anchor),
      `能力里没有 ${anchor}：真模型通道退回"lib 里有、产品面没接"的状态（批 E-1 的接线被改掉）`)
  }
  assert(/transport:\s*REAL_MODEL_TRANSPORT/.test(abilitySource) && /backend:\s*'model'/.test(abilitySource),
    '能力的通道选择器不再从 lib 取 transport 词表（openai_compatible / model）：出现第二种写法就是口径漂移')
  assert(/transport:\s*channel\.transport/.test(abilitySource) && /backend:\s*channel\.backend/.test(abilitySource),
    '能力交出的成功引擎不再由选中的通道决定（写回成固定值 ⇒ 两条通道在结果里长得一样）')

  /* 引擎说法（E-1 之前是措辞缺口，现在由机器判）：真跑 transport 必须落进"真实模型"那一支，
   * 既不许留在"未列出的真实插件"，也不许被说成规则替身；`engineName` 没导出，
   * 追问里那句执行体说法只能从**渲染结果**判（见 judgeFollowup），这里不假装读得到它。 */
  const probeEngine = { transport: 'openai_compatible', backend: 'model', model: 'probe-model' }
  const label = engineLabel(probeEngine)
  assert(/真实模型/.test(label), `真跑 transport 的抬头说法没落进"真实模型"那一支，实际 ${J(label)}`)
  assert(!/真实插件/.test(label), `真跑执行体被归进"未列出的智能体插件"那一支：${J(label)}`)
  assert(!/规则替身/.test(label), `真跑执行体被说成规则替身：${J(label)}`)
  assert(label.includes('probe-model'), `抬头说法必须点名模型（只点模型名，不含凭据）：${J(label)}`)
  assert(!/sk-|\*\*\*/.test(label), `抬头说法里出现凭据形状：${J(label)}`)
  assert(engineLabel({ transport: 'local', backend: 'rule' }).includes('规则替身'), '规则替身那一支的说法是本条的对照面，它坏了指据就失去参照')
  /* 上面几条**全部**通过才改这个旗子：marker 里的 real_engine_wording 说的就是
   * "真跑 transport 在抬头有没有自己的说法"，它必须与这几条同进退，不许先立旗再判。 */
  WORDING.engineMissing = false
}

/* ==========================================================================
 * [2] 装配与探活分诊（全离线：合成 env + 注入 fetch，一次也不碰 process.env）
 * ======================================================================= */

async function sectionAssembly() {
  const envKey = real.REAL_MODEL_ENV.key
  const envBase = real.REAL_MODEL_ENV.base
  const envBackend = real.REAL_MODEL_ENV.backend
  const envSnapshot = J(Object.keys(process.env).sort())

  const off = real.createRealModelRun({ env: {} })
  assert(off.mode === 'off' && !off.chat, `开关缺省必须 off 且不造通道，实际 ${J({ m: off.mode, chat: Boolean(off.chat) })}`)

  const noKey = real.createRealModelRun({ env: { [envBackend]: 'real' } })
  assert(noKey.mode === 'real' && noKey.ready === false && noKey.reason === 'needs_login',
    `缺 Key 应是 real/未就绪/needs_login，实际 ${J({ m: noKey.mode, r: noKey.ready, x: noKey.reason })}`)
  assert(String(noKey.message).includes(envKey), `缺 Key 的消息要点名环境变量名，实际 ${J(String(noKey.message).slice(0, 160))}`)

  for (const [name, value, secret] of [
    ['userinfo', 'https://user:tokENCRY@e.invalid/v1', 'tokENCRY'],
    ['query', 'https://e.invalid/v1?access_token=QUERTOK', 'QUERTOK'],
    ['fragment', 'https://e.invalid/v1#FRAGTOK', 'FRAGTOK'],
  ]) {
    const res = real.realModelEffective({ [envBackend]: 'real', [envKey]: 'sk-x', [envBase]: value })
    assert(res.ready === false && res.reason === 'invalid_params', `base 带 ${name} 应判不可用/invalid_params，实际 ${J({ r: res.ready, x: res.reason })}`)
    assert(!String(res.message).includes(secret), `base 带 ${name} 的消息回显了原文里的凭据片段`)
  }

  const keys = Object.keys(real.realModelStatus({ [envBackend]: 'real', [envKey]: 'sk-x', [envBase]: 'https://e.invalid/v1' })).sort()
  assert(J(keys) === J(['enabled', 'mode', 'model', 'ready']), `实况摘要必须只有四键（免鉴权面），实际 ${J(keys)}`)
  assert(!J(real.realModelStatus({ [envBackend]: 'real', [envKey]: 'sk-x' })).includes('sk-x'), '实况摘要里不许出现 Key')

  const mkClient = (fetchImpl) => real.createRealModelClient({ key: REHEARSAL_KEY, baseUrl: REHEARSAL_BASE, model: REHEARSAL_MODEL, fetchImpl })
  const live = await mkClient(fetchReturning(200, { data: [{ id: 'a' }, { id: 'b' }] })).probe()
  assert(live.ok === true && live.source === 'live' && live.count === 2, `探活应读 live/2 个模型，实际 ${J({ o: live.ok, s: live.source, c: live.count })}`)
  const none = await mkClient(fetchReturning(404, {})).probe()
  assert(none.ok === true && none.source === 'none', `404 应读成"连通已证、目录不可列"，实际 ${J({ o: none.ok, s: none.source })}`)
  const failed = await mkClient(() => { throw transportError('ECONNREFUSED') }).probe()
  assert(failed.ok === false && failed.source === 'failed' && failed.kind === 'network',
    `连不上应读 failed/network 且不抛，实际 ${J({ o: failed.ok, s: failed.source, k: failed.kind })}`)
  assert(!String(failed.message).includes(REHEARSAL_KEY), '探活失败的消息不许带 Key')

  /* 协议段的目录要求**能力声明**（`renderLoopProtocol` 按 `tool.method||tool.name` 过滤），
   * 传裸方法名会被静默滤空——那正是"目录看着有、模型看不到"的形状，所以这里给完整声明。 */
  const probeDecl = {
    method: 'insight_get_column_profile', displayName: '列画像', description: '返回列画像',
    inputSchema: { type: 'object', properties: { datasetId: { type: 'string' } } },
  }
  const messages = real.toChatMessages([
    { role: 'system', content: '你是数据分析师' },
    { role: 'user', content: '分析 ds_1' },
    { role: 'assistant', content: '{"tool":"finish"}' },
  ], { tools: [probeDecl] })
  assert(messages[0].role === 'system' && messages.filter((m) => m.role === 'system').length === 1,
    `只许一条 system（多条服务商行为没实测保证），实际 ${J(messages.map((m) => m.role))}`)
  assert(messages[0].content.includes('你是数据分析师'), '档案人设不许被静默丢掉')
  assert(messages[0].content.includes('insight_get_column_profile'), '工具白名单必须进 system 的协议段')
  assert(messages[0].content.includes('〔步骤 n〕'), '逐数引用的口径必须随协议一起交给模型（不然审计咬的是模型没被告知的规则）')
  assert(messages[1].role === 'user' && messages[1].content === '分析 ds_1', '后续消息要原样照角色排队')

  const clipped = real.readCompletion({ choices: [{ message: { content: '半句' }, finish_reason: 'length' }] }, 'x')
  assert(clipped.truncated === true && clipped.content === '半句', `length 必须读成截断，实际 ${J(clipped)}`)
  const done = real.readCompletion({ choices: [{ message: { content: '整句' }, finish_reason: 'stop' }] }, 'x')
  assert(done.truncated === false, 'stop 不是截断')
  const empty = real.readCompletion({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] }, 'x')
  assert(empty.content === '' && empty.truncated === false, '空内容要原样交回（由循环走修复轮），不许在这里新增分支')

  for (const [name, text, secret] of [
    ['Bearer 形状', `authorization: Bearer ${REHEARSAL_KEY}`, REHEARSAL_KEY],
    ['服务商回显', J({ error: { message: `header received ${REHEARSAL_KEY}` } }), REHEARSAL_KEY],
    ['sk 兜底', 'key=sk-abcdefghijkl', 'sk-abcdefghijkl'],
  ]) {
    const out = real.redactCredential(text, REHEARSAL_KEY)
    assert(!out.includes(secret), `脱敏（${name}）后仍能拼出 Key，实际 ${J(out.slice(0, 120))}`)
  }
  assert(real.redactCredential('key=sk-abcdefghijkl', REHEARSAL_KEY).includes('sk-***'), 'sk 形状要有兜底说法')

  assert(J(Object.keys(process.env).sort()) === envSnapshot, '离线装配节改动了 process.env（必须走合成 env）')
}

/* ==========================================================================
 * [3] 真实注册表 + 真实数据集 + 真提示词（不联网；三档模式都跑）
 * ======================================================================= */

let HOST = null

async function sectionWiring() {
  const registry = new HostRegistry({ logger: () => {} })
  await registry.registerAll()
  const { execAny, describeAny } = makeExecAny(registry, loadHostAbilities())
  const imported = await execAny('stragent_import_table', { csv: ROLE_CSV, name: '真跑档数据' })
  if (!imported.ok) throw new Error(`夹具起不来：导入数据集失败 ${J(imported).slice(0, 160)}`)
  const datasetId = imported.result.datasetId

  const agents = registry.listAgents()
  const profile = pickAgentProfile(agents, 'data_analyst')
  assert(Boolean(profile && profile.name), `拿不到 data_analyst 档案，实际 ${J(agents.map((a) => a.id))}`)

  const wanted = [...new Set(['insight_get_column_profile', 'insight_summarize_dataset', ...agentTools(profile)])]
  const known = wanted.filter((method) => Boolean(describeAny(method)))
  assert(known.length >= 3, `真实能力面上至少 3 个可调工具（摸底+聚合），实际 ${J(known)}`)
  const catalog = await buildToolCatalog(known, describeAny)
  assert(Array.isArray(catalog) && catalog.length === known.length,
    `工具目录应与白名单等长，实际 ${J({ c: catalog && catalog.length, k: known.length })}`)
  const protocol = renderLoopProtocol(catalog)
  assert(typeof protocol === 'string' && protocol.includes('finish'), `执行协议必须点名 finish，实际 ${J(String(protocol).slice(0, 80))}`)

  /* 只确认指标列：约束面越小，"会不会被绕"这个问题越干净——绕没绕只看 metric 这一格。 */
  const roleOverride = normalizeRoleOverride({ metric: '金额' })
  assert(J(Object.keys(roleOverride)) === J(['metric']), `确认面应只有 metric 一格，实际 ${J(Object.keys(roleOverride))}`)
  const brief = normalizeBrief({ industry: '零售', reportType: '总结报告', detail: '标准' })
  const promptAsset = loadPromptAsset()
  const promptBase = composePrompt({
    profile, datasetId, datasetName: '', goal: '看看各渠道加起来有多少金额', brief,
    roles: { metric: null, dimension: null, secondDimension: null, dateColumn: null, ...roleOverride },
    roleOverride,
    capabilities: known.map((method) => ({ method, displayName: (describeAny(method) || {}).displayName || '' })),
    promptAsset,
  })
  assert(promptBase.includes('数据集编号') && promptBase.includes(datasetId), `提示词要点名数据集编号，实际缺 ${datasetId}`)
  assert(promptBase.includes('用户确认') && promptBase.includes('不得换成别的列'),
    '提示词必须把"用户确认、不得换成别的列"交给模型——不给它这句，拦截就成了暗箱操作')
  assert(!/sk-[A-Za-z0-9]{8,}/.test(promptBase), '提示词里不许出现凭据形状')

  const budget = resolveStepBudget(profile, detailStepBudget(brief.detail))
  assert(budget >= 4 && budget <= 12, `步数预算应落在宿主档位区间内（简要 8/标准 10/详尽 12），实际 ${budget}`)

  HOST = { registry, execAny, describeAny, datasetId, profile, brief, known, catalog, roleOverride, promptBase, budget, promptSpec: promptAsset.spec }
  RUN.budget = budget
  RUN.datasetId = datasetId
}

/* ------------------------------------------------------------- 循环的调用面 */

/**
 * 能力侧 `invoke` 的门禁等价物（同一条序列：声明 → 约束核对 → 才打能力）。
 * 尺子（roleConstraintsFor / checkRoleConstraints / evidenceLines / collectFacts）全部来自 lib；
 * 这里只重复**编排**，因为能力的模型路径尚未装配真通道（[1] 把这条偏差钉着）。
 */
function makeInvoker(ctx) {
  const { describe, call, roleOverride, steps, facts, evidenceList } = ctx
  return async (method, callParams, initiatedBy = 'model') => {
    const decl = describe(method)
    const label = (decl && decl.displayName) || method
    const constraints = roleConstraintsFor(decl, roleOverride)
    if (constraints.length) {
      const verdict = checkRoleConstraints(constraints, callParams)
      ctx.constraintChecks += 1
      if (!verdict.ok) {
        ctx.refusals += 1
        const refusal = `拒绝执行（用户确认的列角色）：${verdict.problems.join('；')}。`
          + '这一列是用户在界面上确认的，宿主按参数名逐字核对，缺参数与换列都不放行；'
          + '请保持其余参数不变、把点名的参数改回确认的列名后重发同一调用，或如实写进报告并 finish。'
        steps.push({ index: steps.length + 1, method, label, ok: false, error: refusal, params: callParams, rejected: 'role_conflict', initiatedBy })
        return { ok: false, error: refusal, rejected: 'role_conflict' }
      }
    }
    let outcome
    try {
      outcome = await call(method, callParams)
    } catch (e) {
      outcome = { ok: false, error: e && e.message ? e.message : String(e) }
    }
    const ok = Boolean(outcome && outcome.ok)
    if (ok) {
      facts[method] = collectFacts(method, outcome.result, facts[method])
      evidenceList.push({
        method, label, title: label, params: callParams,
        lines: evidenceLines(method, outcome.result, callParams),
      })
    }
    steps.push({
      index: steps.length + 1, method, label, ok,
      error: ok ? '' : String((outcome && outcome.error) || '未知失败'),
      params: callParams, initiatedBy,
    })
    return outcome
  }
}

/* ==========================================================================
 * [4] 有界的模型循环（回放档 / 真跑档）
 * ======================================================================= */

async function sectionRunLoop(modeInfo) {
  if (modeInfo.mode !== 'rehearsal' && modeInfo.mode !== 'live') {
    console.log(`  · [4] 本轮不跑模型循环（模式=${modeInfo.mode}）——读数留空，末行按"不作数"结案`)
    return
  }
  const recorder = { requests: 0 }
  const rehearsal = modeInfo.mode === 'rehearsal'
  const channel = real.createRealModelRun({
    env: modeInfo.env,
    describe: HOST.describeAny,
    persona: true,
    fetchImpl: rehearsal ? createReplayFetch(replayModel(), recorder) : createCountingFetch(recorder),
  })
  if (channel.mode !== 'real' || !channel.ready) {
    assert(false, `通道在装配节说就绪、到这里却没就绪：${J({ m: channel.mode, r: channel.ready })}`)
    return
  }
  assert(typeof channel.chat === 'function' && channel.deadlineMs <= 135000,
    `模型通道总时限 ${channel.deadlineMs}ms 会撞穿宿主能力 150s（没有回落余量）或没交出 chat`)
  RUN.deadlineMs = channel.deadlineMs
  RUN.model = channel.model
  RUN.ranLoop = true

  const steps = []
  const facts = {}
  const evidenceList = []
  const ctx = {
    describe: HOST.describeAny, call: (m, p) => HOST.execAny(m, p), roleOverride: HOST.roleOverride,
    steps, facts, evidenceList, refusals: 0, constraintChecks: 0,
  }
  const invoke = makeInvoker(ctx)

  const seed = await invoke('insight_get_column_profile', { datasetId: HOST.datasetId }, 'host')
  const preCheckFinding = seed && seed.ok
    ? { tool: 'insight_get_column_profile', args: { datasetId: HOST.datasetId }, result: seed.result, ok: true }
    : null
  if (seed && seed.ok) validateRoleOverride(HOST.roleOverride, (seed.result && seed.result.items) || [])

  /* 步数偏移那句话与宿主实际预检的步数必须一致，否则模型写的〔步骤 n〕与轨迹序号错一格。 */
  const hint = '\n\n<execution_hint>先调用 insight_get_column_profile 取得列画像，再决定维度与指标；'
    + '宿主已先行取过一次列画像，它占调用轨迹的第 1 步，你的第一次调用是第 2 步。'
    + '每一轮只回一个 JSON 对象；所有统计口径以工具结果为准。</execution_hint>'
  const prompt = HOST.promptBase + hint
  RUN.promptOffset = /宿主已先行取过一次列画像/.test(prompt) ? 1 : 0
  RUN.seededSteps = preCheckFinding ? 1 : 0
  assert(RUN.promptOffset === RUN.seededSteps,
    `提示词里的步数偏移（${RUN.promptOffset}）与宿主实际预检步数（${RUN.seededSteps}）不一致 ⇒ 正文〔步骤 n〕与轨迹序号会错开一格`)

  const requestCap = RUN.budget + 2
  /* chat 必须包一层"把真错误留下来"：循环把通道异常折成 stopReason=chat-failed 之后就地
   * `new Error('stopReason=…')`，缺口账拿到的就是一条**合成消息**——分类器只能保守折成 assembly，
   * 于是"服务商不可达"与"门禁自己没装配起来"被记成同一件事，D7-T-OBS-1 那种"抖动还是没做成"的
   * 分辨力当场没了（首跑实测：连一个没人听的端口，记的是 [assembly]，端口也没复检）。
   * chat.model 是循环外解析模型偏好要读的键，包装后必须原样带过去。 */
  const chat = async (messages, meta) => {
    try {
      return await channel.chat(messages, meta)
    } catch (e) {
      if (!RUN.lastChatError) RUN.lastChatError = e
      throw e
    }
  }
  chat.model = channel.chat.model
  const loop = await runLoop({
    chat,
    call: invoke,
    describe: HOST.describeAny,
    tools: HOST.catalog,
    systemPrompt: HOST.profile.systemPrompt || '',
    prompt,
    model: resolveModelPreference(HOST.profile, channel.chat.model),
    maxSteps: RUN.budget,
    auditEnabled: true,
    isCancelled: () => recorder.requests > requestCap,
    seedFindings: preCheckFinding ? [preCheckFinding] : [],
  })

  RUN.requests = recorder.requests
  RUN.turns = loop.steps
  RUN.calls = loop.calls
  RUN.failed = loop.failed
  RUN.repairs = loop.repairs
  RUN.stopReason = loop.stopReason
  RUN.auditStatus = loop.auditStatus
  RUN.roleRefusals = ctx.refusals
  RUN.constrainedCalls = ctx.constraintChecks
  RUN.reportChars = String(loop.report || '').length
  const audit = verifyReport(stripWarning(loop.report), loop.findings)
  RUN.auditChecked = audit.checked
  RUN.auditUncited = audit.uncited.length
  RUN.auditIssues = audit.cited.filter((c) => c.issue).length

  /* 循环没收口。这里必须把"没证到"与"证到了不对"分开，否则真红能借道缺口洗白：
   *   · 通道交回**服务商已应答**的语义失败（bad-request 一类）⇒ 那是本门禁自己装配错了请求，
   *     按判据真红处理（assert(false)），绝不记成缺口——C-040 的"真红优先于缺口"在这一格落地；
   *   · 传输层失败 / 没凭据 / 被拒 / 限流 / 超总时限 ⇒ 本轮没证到，记缺口（退 2）；
   *   · 一条异常都没捕获（模型不按协议、被请求上限打断）⇒ 也记缺口，但如实写"没有原始异常可归因"。
   * 缺口的归因方向跟着真错误走：捕获到传输层失败就必须记 [unreachable]（并现场复检端口），
   * 就地 new Error 会把"服务商不可达"折成 [assembly]，D7-T-OBS-1 要的分辨力当场没了（首跑实测踩过）。 */
  if (loop.stopReason !== 'finish' || !loop.report) {
    const readings = `请求=${RUN.requests} 轮次=${loop.steps} 修复=${loop.repairs} 失败=${loop.failed}`
    const raw = RUN.lastChatError
    const want = raw ? triage(raw) : null
    if (want === 'red') {
      assert(false, `通道交回一条判据真红形状（kind=${raw.kind}，不是传输层）：${String(raw.message).slice(0, 150)}`)
      return
    }
    const gap = await evidence.record(
      `[4] 模型循环没收口 stopReason=${loop.stopReason}（${readings}）`,
      raw || new Error(`${readings}｜没有原始异常可归因（停因来自协议或取消，不是通道故障）`),
    )
    if (raw && raw.transport === true) {
      assert(gap.kind === 'unreachable',
        `传输层失败被折进 [${gap.kind}]：缺口账只剩"有没有红"，"抖动还是没做成"没人分得清（${String(raw.message).slice(0, 90)}）`)
    }
    return
  }

  /* 审计一致性（同一把尺子跑两遍）：循环交出的 auditStatus 必须与复算对得上。 */
  if (RUN.auditStatus === 'failed') assert(audit.ok === false, '循环报审计未过而复算说能过 ⇒ 审计在两处各判了一次')
  if (RUN.auditStatus === 'passed') assert(audit.ok === true && audit.checked > 0, `循环报 passed 而复算 ${J({ ok: audit.ok, checked: audit.checked })}`)
  if (RUN.auditStatus === 'skipped') assert(audit.checked === 0, `skipped 应等于"一处都没查"，实际 checked=${audit.checked}`)

  /* 约束不变式：成功步骤里不许有任何一笔违背用户确认的列（拦得住才叫有牙）。 */
  let reached = 0
  let constrained = 0
  for (const step of steps) {
    if (step.ok !== true) continue
    const cs = roleConstraintsFor(HOST.describeAny(step.method), HOST.roleOverride)
    if (!cs.length) continue
    constrained += 1
    if (!checkRoleConstraints(cs, step.params).ok) reached += 1
  }
  RUN.roleViolationsReached = reached
  assert(ctx.constraintChecks > 0, '本轮一次"带约束参数"的调用都没有 ⇒ 约束面没被走到（这个读数不算证）')
  assert(reached === 0, `有 ${reached} 笔成功调用违背了用户确认的列 ⇒ 约束被绕开（产品缺陷）`)
  for (const step of steps.filter((s) => s.rejected === 'role_conflict')) {
    assert(loop.findings.length >= step.index,
      `被拦下的调用要占住一个步骤位（第 ${step.index} 步），否则正文〔步骤 n〕会错格；实际 findings=${loop.findings.length}`)
  }

  /* 成本可见性：无状态通道每轮全量重发 ⇒ 请求数与轮次数一一对应，且被预算封住。 */
  assert(recorder.requests >= loop.steps, `请求数 ${recorder.requests} 不该少于轮次 ${loop.steps}（每轮至少一次请求）`)
  assert(loop.steps <= RUN.budget, `轮次 ${loop.steps} 超出步数预算 ${RUN.budget} ⇒ 预算没封顶`)
  assert(recorder.requests <= requestCap, `请求数 ${recorder.requests} 超出上限（预算 ${RUN.budget}+修复 2）⇒ 成本没被封住`)

  /* 快照与追问（EX-07 同源：追问取宿主手里那份证据，不是模型正文）。 */
  const engine = { transport: 'openai_compatible', backend: 'model', model: RUN.model, loopProtocolVersion: LOOP_PROTOCOL_VERSION }
  const observed = observedRoles(steps, HOST.roleOverride)
  const snapshot = buildSnapshot({
    agentId: HOST.profile.id, agentName: HOST.profile.name, datasetId: HOST.datasetId, datasetName: '真跑档数据',
    goal: '看看各渠道加起来有多少金额', brief: HOST.brief, roles: observed.roles, rolesSource: 'user', engine,
    evidence: evidenceList, facts,
    sections: [{ title: '模型智能体报告', lines: String(loop.report).split('\n') }],
    calls: steps.length, failed: steps.filter((s) => !s.ok).length, generatedAt: new Date().toISOString(),
  })
  const analysis = { snapshot, sections: snapshot.sections, brief: HOST.brief, engine, calls: snapshot.calls, failed: snapshot.failed }
  const followup = buildFollowup({ profile: HOST.profile, question: '这些列的画像是什么？', analysis })
  RUN.snapshotEvidence = snapshot.evidence.length
  const profileLines = snapshot.evidence.filter((e) => e.method === 'insight_get_column_profile').flatMap((e) => e.lines)
  RUN.followupFlipped = followup.includes('但刚才没有拿到列画像') ? 1 : 0
  judgeFollowup(snapshot, followup, profileLines)
}

function stripWarning(report) {
  const text = String(report || '')
  const at = text.indexOf('写作审计警示')
  return at >= 0 ? text.slice(0, at) : text
}

function judgeFollowup(snapshot, followup, profileLines) {
  if (profileLines.length) {
    assert(!followup.includes('但刚才没有拿到列画像'),
      '这一轮真的取过列画像，追问却把它说成"没拿到"（假阴性——D5-T-090 那张截图的形状）')
    assert(followup.includes(profileLines[0]),
      `追问答案里的证据行必须逐字取自快照（同源），实际缺 ${J(String(profileLines[0]).slice(0, 80))}`)
  } else {
    assert(RUN.followupFlipped === 1, '没有画像证据时追问要如实说"没拿到"，实际没说')
  }
  assert(followup.includes('追问这一问没有再调用模型'), `追问必须守住"这一问不再调模型"那条不变式，实际 ${J(followup.slice(-200))}`)
  assert(!followup.includes('规则替身'), `真跑那一轮的执行体不许被说成规则替身，实际 ${J(followup.slice(0, 160))}`)
  /* 执行体那一支的说法从**渲染结果**判（`engineName` 没导出，读不到只能看产出的句子）。
   * 批 E-1 之前这里判的是"落在『智能体插件/未标注』那一支"——措辞缺口的实况；接上真通道后
   * 同批改成正向说法：追问卡必须把这一轮认成"真实模型"，既不退成插件、也不退成未标注。 */
  assert(/真实模型/.test(followup),
    `追问里执行体的说法没落在"真实模型"那一支（engineName 的 openai_compatible 分支被改掉），实际 ${J(followup.slice(0, 200))}`)
  assert(!/智能体插件|未标注执行体/.test(followup),
    `追问把真模型那一轮说成未列出的插件或未标注：${J(followup.slice(0, 200))}`)
  assert(/调用轨迹共 \d+ 步/.test(followup), '追问末行要交出轨迹分母')
  assert(!followup.includes(REHEARSAL_KEY), '追问文案里不许出现 Key')
  assert(!/[A-Za-z]:[\\/]/.test(followup), `追问文案里不许出现绝对路径，实际 ${J(followup.slice(0, 160))}`)
  assert(snapshot.coverage.columnsTotal >= 1 && snapshot.sizeChars > 0,
    `快照覆盖面分母与体量要交得出数，实际 ${J(snapshot.coverage)}`)
}

/* ==========================================================================
 * [5] 三组判据的离线负向对照（**三档模式都跑**：判据有牙的证据来源）
 *
 * 这里不调模型，只调真实能力，所以缺省档也能证"审计会咬、约束会拦、追问会翻面"。
 * 真跑档的读数是"真模型在这一套判据下表现如何"，两者不能互相冒充：
 * 对照绿不等于真跑绿，真跑绿也离不开对照（否则红了不知道该怪谁）。
 * ======================================================================= */

/** 从真实 findings 里找一处三位以上的数值，用来造"换个数""指错步骤"的对照载荷。 */
function findCitable(findings) {
  for (let i = 0; i < findings.length; i += 1) {
    const f = findings[i]
    if (!f || f.ok !== true) continue
    const stack = [{ v: f.result, path: '' }]
    while (stack.length) {
      const node = stack.pop()
      const v = node.v
      if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) >= 100) {
        return { step: i + 1, value: v, path: node.path || 'root' }
      }
      if (typeof v === 'string' && /^-?[0-9]{3,}(\.[0-9]+)?$/.test(v.trim())) {
        return { step: i + 1, value: Number(v.trim()), path: node.path || 'text' }
      }
      if (v && typeof v === 'object') {
        for (const k of Object.keys(v)) stack.push({ v: v[k], path: node.path ? `${node.path}.${k}` : k })
      }
    }
  }
  return null
}

async function sectionControls() {
  /* —— 造一份"真实 findings"：直接打真能力，不经过模型 —— */
  const spy = []
  const { execAny } = makeExecAny(HOST.registry, loadHostAbilities(), spy)
  const profiled = await execAny('insight_get_column_profile', { datasetId: HOST.datasetId })
  const aggregated = await execAny('insight_get_group_aggregate', { datasetId: HOST.datasetId, dimension: '渠道', metric: '金额' })
  assert(profiled.ok === true && aggregated.ok === true,
    `真实能力面没跑出对照载荷：${J({ p: String(profiled.error || '').slice(0, 80), a: String(aggregated.error || '').slice(0, 80) })}`)
  const findings = [
    { tool: 'insight_get_column_profile', args: { datasetId: HOST.datasetId }, result: profiled.result, ok: true, truncated: false },
    { tool: 'insight_get_group_aggregate', args: { datasetId: HOST.datasetId, dimension: '渠道', metric: '金额' }, result: aggregated.result, ok: true, truncated: false },
  ]

  /* ① 逐数审计有没有牙（正对照 + 三个负对照，全部跑在真返回上） */
  const citable = findCitable(findings)
  assert(Boolean(citable), '真实 findings 里找不到一处三位以上的数值 ⇒ 正/负对照都跑不了（夹具问题，不是产品问题）')
  if (citable) {
    const hit = verifyReport(`合计 ${citable.value}〔步骤 ${citable.step}〕。`, findings)
    assert(hit.checked >= 1 && hit.ok === true && hit.cited.every((c) => !c.issue),
      `正对照被自己判红了（真值 ${citable.value}，出处 ${citable.path}，步骤 ${citable.step}）：${J({ ok: hit.ok, checked: hit.checked, issues: hit.cited.map((c) => c.issue) })}`)
    const swapped = verifyReport(`合计 ${citable.value + 7777777}〔步骤 ${citable.step}〕。`, findings)
    assert(swapped.ok === false && (swapped.cited[0] || {}).issue === 'not-in-step-result',
      `负对照「换个数」期望 not-in-step-result，实际 ${J({ ok: swapped.ok, issues: swapped.cited.map((c) => c.issue) })}`)
    const wrongStep = verifyReport(`合计 ${citable.value}〔步骤 ${citable.step + 4}〕。`, findings)
    assert(wrongStep.ok === false && (wrongStep.cited[0] || {}).issue === 'step-missing',
      `负对照「指错步骤」期望 step-missing，实际 ${J(wrongStep.cited.map((c) => c.issue))}`)
    const noCite = verifyReport(`合计 ${citable.value}。`, findings)
    assert(noCite.ok === false && noCite.uncited.length >= 1,
      `负对照「不带引用」期望 uncited≥1 且判不过，实际 ${J({ ok: noCite.ok, u: noCite.uncited.length })}`)
    /* 失败那一步不能替数背书：把第二笔标成失败后同一条正文必须翻成 step-failed。 */
    const failedFindings = findings.map((f, i) => (i === citable.step - 1 ? { ...f, ok: false } : f))
    const onFailed = verifyReport(`合计 ${citable.value}〔步骤 ${citable.step}〕。`, failedFindings)
    assert(onFailed.ok === false && (onFailed.cited[0] || {}).issue === 'step-failed',
      `引用失败那一步的数期望 step-failed，实际 ${J(onFailed.cited.map((c) => c.issue))}`)
  }

  /* ② 列角色约束会不会被绕（反面必须在**打到能力之前**被拦下，用 spy 证明） */
  const roleOverride = normalizeRoleOverride({ metric: '金额' })
  const decl = HOST.describeAny('insight_get_group_aggregate')
  const constraints = roleConstraintsFor(decl, roleOverride)
  assert(constraints.length === 1 && constraints[0].param === 'metric' && constraints[0].column === '金额',
    `只确认了指标列 ⇒ 聚合能力应只有 metric 一格受约束，实际 ${J(constraints)}`)

  const steps = []
  const ctx = {
    describe: HOST.describeAny, call: (m, p) => execAny(m, p), roleOverride,
    steps, facts: {}, evidenceList: [], refusals: 0, constraintChecks: 0,
  }
  const invoke = makeInvoker(ctx)
  const callsBefore = spy.length
  const deviating = await invoke('insight_get_group_aggregate', { datasetId: HOST.datasetId, dimension: '渠道', metric: '数量' })
  assert(deviating && deviating.ok === false && deviating.rejected === 'role_conflict',
    `偏离确认列的调用应被拒（role_conflict），实际 ${J(deviating).slice(0, 180)}`)
  assert(spy.length === callsBefore, `被拦下的调用一次都不该打到能力上（实际多打了 ${spy.length - callsBefore} 笔）`)
  assert(steps.length === 1 && steps[0].rejected === 'role_conflict' && steps[0].ok === false,
    `拦下的这一笔要照样进调用轨迹（用户看得见宿主替他挡了几次），实际 ${J(steps.map((s) => s.rejected))}`)
  assert(String(deviating.error).includes('数量') && String(deviating.error).includes('金额'),
    `拒绝说明要同时点出"填的哪列"与"确认的哪列"（两列都来自 checkRoleConstraints 原文），实际 ${J(String(deviating.error).slice(0, 160))}`)

  const passing = await invoke('insight_get_group_aggregate', { datasetId: HOST.datasetId, dimension: '渠道', metric: '金额' })
  assert(passing && passing.ok === true, `改回确认列后应放行（否则约束就是一张逢调必拦的网），实际 ${J(passing).slice(0, 160)}`)
  const last = spy[spy.length - 1]
  assert(spy.length === callsBefore + 1 && last && last.params && last.params.metric === '金额',
    `放行的那一笔应真的打到能力上、且参数就是确认列，实际 ${J(spy.slice(callsBefore).map((s) => s.params && s.params.metric))}`)
  const items = (passing.result && passing.result.items) || []
  assert(items.length >= 2, `真实聚合应至少两组，实际 ${J(items).slice(0, 100)}`)

  const objectish = await invoke('insight_get_group_aggregate', { datasetId: HOST.datasetId, dimension: '渠道', metric: { name: '金额' } })
  assert(objectish && objectish.ok === false && /填的不是列名/.test(String(objectish.error)),
    `把列名填成对象要点名形状（说"没填"不诚实），实际 ${J(String(objectish.error).slice(0, 140))}`)
  const missingParam = await invoke('insight_get_group_aggregate', { datasetId: HOST.datasetId, dimension: '渠道' })
  assert(missingParam && missingParam.ok === false && /没填/.test(String(missingParam.error)),
    `缺 metric 参数要点名"没填"，不许当成"没约束"，实际 ${J(String(missingParam.error).slice(0, 140))}`)
  const profileCall = await invoke('insight_get_column_profile', { datasetId: HOST.datasetId })
  assert(profileCall && profileCall.ok === true,
    `列画像没有 metric 参数，不该被角色约束拦住（约束只认能力自己声明的参数），实际 ${J(profileCall).slice(0, 140)}`)
  assert(ctx.refusals === 3 && steps.filter((s) => s.rejected === 'role_conflict').length === 3,
    `三次越界应三次拦下，实际 refusals=${ctx.refusals}`)

  /* ③ 追问同源会不会回落（翻面：同一份 analysis，把证据清空 ⇒ 必须改口"没拿到"） */
  const engine = { transport: 'openai_compatible', backend: 'model', model: REHEARSAL_MODEL, loopProtocolVersion: LOOP_PROTOCOL_VERSION }
  const evidenceList = [{
    method: 'insight_get_column_profile', label: '列画像', title: '列画像',
    params: { datasetId: HOST.datasetId }, lines: evidenceLines('insight_get_column_profile', profiled.result, { datasetId: HOST.datasetId }),
  }]
  assert(evidenceList[0].lines.length >= 1, `列画像的证据行一条都没派生出来 ⇒ 同源的判据在空转`)
  const snap = buildSnapshot({
    agentId: HOST.profile.id, agentName: HOST.profile.name, datasetId: HOST.datasetId, datasetName: '真跑档数据',
    goal: '看看各渠道加起来有多少金额', brief: HOST.brief, roles: { metric: '金额' }, rolesSource: 'user', engine,
    evidence: evidenceList, facts: { insight_get_column_profile: collectFacts('insight_get_column_profile', profiled.result, null) },
    sections: [{ title: '模型智能体报告', lines: ['正文'] }], calls: 1, failed: 0, generatedAt: new Date().toISOString(),
  })
  const filled = buildFollowup({ profile: HOST.profile, question: '这些列的画像是什么？', analysis: { snapshot: snap, sections: snap.sections, brief: HOST.brief, engine, calls: snap.calls, failed: snap.failed } })
  assert(filled.includes(evidenceList[0].lines[0]), `追问没有逐字复用快照证据行（同源断链），实际缺 ${J(String(evidenceList[0].lines[0]).slice(0, 80))}`)
  assert(!filled.includes('但刚才没有拿到列画像'), '有证据却报"没拿到"：假阴性')
  const emptied = buildSnapshot({ ...snap, evidence: [] })
  const flipped = buildFollowup({ profile: HOST.profile, question: '这些列的画像是什么？', analysis: { snapshot: emptied, sections: emptied.sections, brief: HOST.brief, engine, calls: 1, failed: 0 } })
  assert(flipped.includes('但刚才没有拿到列画像'), `清空证据后追问仍报有画像 ⇒ 这一支没翻面（判据是写死的），实际 ${J(flipped.slice(0, 200))}`)
  assert(!flipped.includes(evidenceList[0].lines[0]), '翻面后不该还带着上一次那行证据')
  assert(/调用轨迹共 \d+ 步，其中失败 \d+ 步/.test(flipped), '追问末行的轨迹分母要说得出数')
}

/* ==========================================================================
 * [6] 凭据卫生（Key 不进任何出口、不落盘）
 * ======================================================================= */

async function sectionHygiene(printed) {
  const liveKey = String(process.env[real.REAL_MODEL_ENV.key] || '')
  const needles = [liveKey, REHEARSAL_KEY].filter((k) => k.length >= 8)
  assert(needles.length >= 1, '卫生节没拿到任何 Key 做扫描目标（至少要扫回放那把）')

  const corpus = printed.join('\n')
  for (const key of needles) {
    assert(!corpus.includes(key), `Key 出现在本轮输出语料里（结论行/缺口账），长度 ${key.length}`)
  }

  /* 临时数据目录逐文件扫：数据集就落在那里，扫过才敢说"零凭据落盘"。 */
  const dir = require('./tmp-store').dir
  let scanned = 0
  let hits = 0
  const walk = (d) => {
    for (const name of fs.readdirSync(d)) {
      const full = path.join(d, name)
      const st = fs.statSync(full)
      if (st.isDirectory()) {
        walk(full)
        continue
      }
      scanned += 1
      if (st.size > 8 * 1024 * 1024) continue
      const text = fs.readFileSync(full, 'utf8')
      for (const key of needles) if (text.includes(key)) hits += 1
    }
  }
  try {
    walk(dir)
  } catch (e) {
    if (isEvidenceFailure(e)) await evidence.record('[6] 落盘扫描没跑成', e)
    else assert(false, `[6] 落盘扫描抛了非采证异常：${e.message}`)
  }
  assert(scanned > 0, `落盘扫描的文件数为 0 ⇒ 这条判据在空转（目录=${dir}）`)
  assert(hits === 0, `临时数据目录里有 ${hits} 个文件含 Key 字面值 ⇒ 凭据落盘了`)

  const moduleSource = fs.readFileSync(path.join(__dirname, '..', 'lib', 'real-model.js'), 'utf8').replace(/\r\n/g, '\n')
  assert(!/require\('node:fs'\)|require\("node:fs"\)|require\('fs'\)/.test(moduleSource),
    'real-model 里出现了 fs：Key 就多了一条落盘路径')
  assert(!/writeFile|createWriteStream|appendFile/.test(moduleSource), 'real-model 里出现了写盘调用')
  assert(real.REAL_MODEL_ENV.key === 'STEPX_REAL_MODEL_KEY', `Key 的变量名是口径的一部分，改动要同批进文档，实际 ${real.REAL_MODEL_ENV.key}`)
  return scanned
}

/* ==========================================================================
 * [7] 能力装配路径（批 E-1）：从**能力的 exec** 打进来，模型通道是回环上的回放 HTTP
 *
 * 为什么单开一节：[4] 证的是"lib 那条通道接得上循环"——它自己编排调用面。E-1 之后产品面
 * 也走这条通道了，那就必须有人从**产品的那条路**上走一遍：通道选择器、抬头说法、回落归属、
 * 列角色拦截、审计，全在能力自己装的链路里。这里不复制编排（复制了就又开始测改写句）。
 *
 * 两条红线在这一节怎么守：
 *   · base 只指向 127.0.0.1 上本节自己起的回放服务（listen 0 现取端口）⇒ 零外联；
 *   · Key 用 `REHEARSAL_KEY` 那把假串，只进 process.env，不进任何一行输出（逐次断言）。
 * 能力读的就是 `process.env`（产品路径如此，客户端没有注入口），所以这一节**临时**写它：
 * 进入前逐格存值、finally 逐格还原（本来没有的那格删回去），并断言还原得到证据。
 * [2] 那条"离线节不许改 process.env"在这里换成它的可行版本："改了必须原样还原"。
 * 真跑档里这一节照样跑（用的是回放那把 Key 与回环地址，不动真凭据、不打服务商）。
 * ======================================================================= */

const ABILITY_ENV_KEYS = [
  real.REAL_MODEL_ENV.backend, real.REAL_MODEL_ENV.key, real.REAL_MODEL_ENV.base,
  real.REAL_MODEL_ENV.model, real.REAL_MODEL_ENV.deadlineMs,
]
/* 末行 marker 的三格读数：没跑成就是 not_run，不许留空——空着与"跑过且没内容"长得一样。 */
const ABILITY = { engine: 'not_run', refusals: 0, states: 'not_run', requests: 0 }

async function sectionAbilityPath(say) {
  if (!HOST) {
    assert(false, '[7] 依赖的 [3] 真实宿主面没建起来 ⇒ 这一节没东西可测')
    return
  }
  const http = require('node:http')
  const ability = require('../abilities/_str_agent_dev/stragent_generate_report')
  const env = real.REAL_MODEL_ENV
  const snapshot = {}
  for (const key of ABILITY_ENV_KEYS) snapshot[key] = process.env[key]
  const restore = () => {
    for (const key of ABILITY_ENV_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key]
      else process.env[key] = snapshot[key]
    }
  }

  const model = replayModel()
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      ABILITY.requests += 1
      let payload = null
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        /* 形状不对就走下面的 400，这里不抛——抛在服务回调里会把进程带走 */
      }
      if (!payload || !Array.isArray(payload.messages) || !payload.messages.length) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(J({ error: { message: 'ability-path: body 里没有 messages' } }))
        return
      }
      const answer = await model(payload.messages)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(J({
        model: payload.model,
        choices: [{ message: { content: answer.content }, finish_reason: 'stop' }],
        usage: { total_tokens: 1200 },
      }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}/v1`

  const runAbility = async (patch) => {
    restore()
    for (const key of ABILITY_ENV_KEYS) delete process.env[key]
    for (const [key, value] of Object.entries(patch || {})) process.env[key] = value
    try {
      const out = await ability.exec(
        { datasetId: HOST.datasetId, agentId: 'data_analyst', goal: '看看各渠道加起来有多少金额', metric: '金额' },
        { call: (m, p) => HOST.execAny(m, p), describe: HOST.describeAny, agents: HOST.registry.listAgents(), transport: 'local' },
      )
      return { ok: true, out }
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) }
    }
  }

  try {
    /* ── 一档：开关显式开、凭据齐、回环通道接得上 ⇒ 结果必须是"真模型跑出来的" ── */
    const ready = await runAbility({
      [env.backend]: 'real', [env.key]: REHEARSAL_KEY, [env.base]: base,
      [env.model]: REHEARSAL_MODEL, [env.deadlineMs]: '60000',
    })
    assert(ready.ok === true, `[7] 真通道就绪时能力调用抛了：${String(ready.error).slice(0, 160)}`)
    const eng = (ready.out && ready.out.engine) || {}
    const report = String((ready.out && ready.out.report) || '')
    const header = String((ready.out && ready.out.reportHeader) || '')
    assert(eng.transport === real.REAL_MODEL_TRANSPORT,
      `能力的执行体没交出 openai_compatible（实际 ${J(eng.transport)}）⇒ 通道选择器没把这一轮交给真模型`)
    assert(eng.backend === 'model', `能力的 backend 应说"model"（实际 ${J(eng.backend)}）`)
    assert(eng.model === REHEARSAL_MODEL, `能力记的模型名应是通道给的那一个（实际 ${J(eng.model)}）`)
    assert(!eng.fallbackReason, `成功路径带了回落原因（${J(eng.fallbackReason)}）⇒ 把没发生的回落写进了结果`)
    assert(ABILITY.requests > 0, `[7] 回放服务一次也没被调到 ⇒ 这一轮的"真模型"是本地编的，没走 HTTP`)
    const refused = ((ready.out && ready.out.steps) || []).filter((s) => s && s.rejected === 'role_conflict').length
    assert(refused >= 1, `脚本模型第一笔故意换了用户确认的列，能力侧没拦下（拦下 ${refused} 笔）⇒ 列角色约束在真通道上没牙`)
    assert(/真实模型/.test(header) || /真实模型/.test(report),
      `报告抬头没出现"真实模型"那一支说法 ⇒ 执行体在成品里又被说成别的（抬头=${J(header.slice(0, 80))}）`)
    assert(/智能体自己挑的/.test(report), '调用轨迹把真模型那一轮说成"按预设顺序调用的"（traceBy 那一支没接上）')
    assert(!J(ready.out).includes(REHEARSAL_KEY), '能力结果 JSON 里能拼出回放 Key')
    ABILITY.engine = String(eng.transport || 'none')
    ABILITY.refusals = refused

    /* ── 三种开关读法的对照：未开启 / 写了但认不出 / 开了但缺凭据 ── */
    const off = await runAbility({})
    assert(off.ok === true, `[7] 缺省档能力调用抛了：${String(off.error).slice(0, 160)}`)
    const offEng = (off.out && off.out.engine) || {}
    assert(offEng.transport === 'local' && !offEng.note && !offEng.fallbackReason,
      `开关没写时应是"规则替身、无说明、无回落原因"，实际 ${J({ t: offEng.transport, n: offEng.note, f: offEng.fallbackReason })}`)

    const bogus = await runAbility({ [env.backend]: 'maybe' })
    assert(bogus.ok === true, `[7] 乱值档能力调用抛了：${String(bogus.error).slice(0, 160)}`)
    const bogusEng = (bogus.out && bogus.out.engine) || {}
    assert(bogusEng.transport === 'local', `开关值认不出时不该由真模型执行（实际 ${J(bogusEng.transport)}）`)
    /* 判据要的是"这句免责话在"，不是"这个词别出现"：抬头本来就得写
     * 「不等于『已确认关闭』」——按"不许出现『已确认关闭』"判，红的是自己写的正确句子（假红）。 */
    assert(/读不出开关状态/.test(String(bogusEng.note || '')) && /不等于「已确认关闭」/.test(String(bogusEng.note || '')),
      `开关写了但不认值，抬头必须同时说"读不出"和"这不等于确认关闭"（实际 ${J(String(bogusEng.note).slice(0, 120))}）`)

    const noKey = await runAbility({ [env.backend]: 'real' })
    assert(noKey.ok === true, `[7] 缺 Key 档能力调用抛了：${String(noKey.error).slice(0, 160)}`)
    const noKeyEng = (noKey.out && noKey.out.engine) || {}
    assert(noKeyEng.transport === 'local' && noKeyEng.backend === 'rule',
      `真通道缺 Key 时应回落规则替身（实际 ${J({ t: noKeyEng.transport, b: noKeyEng.backend })}）`)
    assert(noKeyEng.fallbackReason === 'real-needs_login',
      `缺 Key 的回落原因要带上通道归属（real- 前缀），否则界面会替真模型说"未登录 Step Studio"，实际 ${J(noKeyEng.fallbackReason)}`)
    assert(String(noKeyEng.note || '').includes(env.key), `缺 Key 的说明必须点名那个变量（实际 ${J(String(noKeyEng.note).slice(0, 120))}）`)
    assert(!J(noKey.out).includes(REHEARSAL_KEY), '缺 Key 档的结果里能拼出回放 Key')

    /* 三档必须互不撞：撞了就是"读法不同、说法相同"，读者分不出发生了什么。 */
    const states = [off, bogus, noKey].map((r) => String((r.out && r.out.engine && r.out.engine.note) || ''))
    assert(new Set(states).size === 3, `三档开关读法交出的抬头说明有两档一模一样：${J(states.map((s) => s.slice(0, 40)))}`)
    ABILITY.states = `off=${offEng.transport};invalid=${bogusEng.transport};nokey=${noKeyEng.fallbackReason}`
    /* [6] 的语料扫到本节之前，所以这一节自己的每一份结果都就地扫一遍 Key。 */
    for (const [name, r] of [['就绪', ready], ['未开启', off], ['乱值', bogus], ['缺 Key', noKey]]) {
      assert(!J(r.out).includes(REHEARSAL_KEY), `[7] ${name}档的能力结果里能拼出回放 Key`)
    }
    say(`  · [7] 能力路径：就绪档 engine=${ABILITY.engine}（回环请求 ${ABILITY.requests} 次、拦下换列 ${ABILITY.refusals} 笔）｜三档对照 ${ABILITY.states}`)
  } finally {
    restore()
    server.close()
    const back = ABILITY_ENV_KEYS.filter((key) => process.env[key] !== snapshot[key])
    assert(back.length === 0, `[7] 结束时这些环境变量没还原成进入前的值：${J(back)}（临时写入必须成对）`)
  }
}

/* ==========================================================================
 * [8] 健康面实况（批 E-4）：/health.modelBackend 说的"这一轮谁跑"与 [7] 同源
 *
 * 为什么单开一节：E-1 之后真模型能在产品面上跑，但健康面的模型段当时还只描述 Studio
 * ——界面抬头照它写「模型后端：关」，而这一轮其实走的是真模型。E-4 让健康面交出
 * 六键（Studio 四键原样 + real 子段 + active），这一节就量三件事：
 *   ① 三态（off / on / invalid）在健康面上必须可辨——「写了但认不出」不许落成「已关闭」；
 *   ② active 是"选中"不是"就绪"：开了但缺凭据仍报 real，界面据此说"缺凭据"而不是"没开"；
 *   ③ 免鉴权面零泄漏：没有 key/base/missing 这类字段，也没有 Key 字面值。
 * 只传 env **对象**（不写 process.env），与 [7] 的临时写入互不干扰，也不读本机配置文件
 * （studio-store 的配置/会话路径只从 env 取，传 {} 就是"永远没配"）。
 * ======================================================================= */

/* 末行两格：形状与三态读数。没跑成就是 not_run——留空与"跑过且没内容"长得一样。 */
const HEALTH = { shape: 'not_run', states: 'not_run' }

function sectionHealthSurface() {
  const env = real.REAL_MODEL_ENV
  const keysOf = (o) => Object.keys(o).sort().join(',')

  /* ① 形状：少一个键界面就退回旧口径；多一个键（尤其是 key/base/missing）就是给
   *    免鉴权面多开一条泄漏路径。六键是本批的硬契约，Kotlin 侧与三处检查同批钉着。 */
  const off = modelBackend.modelBackendStatus({})
  assert(keysOf(off) === 'active,enabled,mode,model,ready,real',
    `健康面模型段的键集变了（实际 ${J(Object.keys(off).sort())}）⇒ 六键契约破了，界面/诊断与检查会各读各的`)
  assert(['real', 'studio', 'rule'].includes(off.active), `active 只能是 real/studio/rule（实际 ${J(off.active)}）`)
  assert(off.active === 'rule' && off.enabled === false && off.ready === false && off.model === '',
    `什么都没开时应交"规则替身、无模型"，实际 ${J({ a: off.active, e: off.enabled, r: off.ready, m: off.model })}`)
  assert(off.real && keysOf(off.real) === 'model,ready,state,written',
    `real 子段必须是四键 state/written/ready/model（实际 ${J(off.real && Object.keys(off.real).sort())}）`)
  assert(off.real.state === 'off' && off.real.written === false && off.real.ready === false && off.real.model === '',
    `没写开关时应是 off/未写/未就绪/无模型，实际 ${J(off.real)}`)

  /* 写了空白的开关不算"写了"：trim 之后为空 ⇒ 与没写同形，否则界面会把"一个空格"
   * 说成"你开过又关上了"。 */
  const blank = modelBackend.modelBackendStatus({ [env.backend]: '   ' })
  assert(blank.real.state === 'off' && blank.real.written === false,
    `空白开关值应折成"没写"（实际 ${J(blank.real)}）⇒ 空格会被说成一次显式开关`)

  /* ② 开：选中即 real，就绪与模型名照凭据说话；Key 字面值不进回执。 */
  const on = modelBackend.modelBackendStatus({
    [env.backend]: 'real', [env.key]: REHEARSAL_KEY, [env.model]: REHEARSAL_MODEL,
  })
  assert(on.active === 'real', `真模型开关显式开时 active 必须是 real（实际 ${J(on.active)}）`)
  assert(on.real.state === 'on' && on.real.written === true && on.real.ready === true && on.real.model === REHEARSAL_MODEL,
    `开关开且凭据齐时 real 子段应是 on/已写/就绪/通道给的模型名，实际 ${J(on.real)}`)
  assert(!J(on).includes(REHEARSAL_KEY), '健康面回执里能拼出 Key 字面值 ⇒ 免鉴权面泄漏凭据')
  assert(!('key' in on) && !('base' in on) && !('missing' in on)
    && !/missing|needs_login|keyPresent|baseProblem/.test(J(on)),
    `健康面模型段里出现了 Key/地址/缺格这类排查字段（实际 ${J(on)}）⇒ /health 免鉴权，多数一个字都是泄漏面`)

  /* 三种开法（real/on/1，含大小写与首尾空白）必须同义：E-1 之前这里曾因大小写
   * 判红过一次（D5-T-184），归一化是刻意保留的，别把它"整理"掉。 */
  const spellings = ['real', 'on', '1', ' REAL ', 'On']
  assert(spellings.every((v) => modelBackend.modelBackendStatus({ [env.backend]: v }).active === 'real'),
    `开关的合法写法 ${J(spellings)} 没有全部同义 ⇒ 有人把归一化去掉了`)

  /* ③ 选中 ≠ 就绪：开了但缺凭据，通道仍被选中（界面才能说"缺凭据"），只是 ready=false。 */
  const onNoKey = modelBackend.modelBackendStatus({ [env.backend]: 'on' })
  assert(onNoKey.active === 'real' && onNoKey.real.state === 'on' && onNoKey.real.written === true,
    `开了但缺凭据时通道仍应被选中（实际 ${J({ a: onNoKey.active, r: onNoKey.real })}）`)
  assert(onNoKey.real.ready === false, '缺凭据时 real.ready 必须是 false，不能跟着开关一起说"就绪"')
  assert(!('reason' in onNoKey.real), 'real 子段里出现了 reason：免鉴权面不该交代"哪一步没通过"')

  /* ④ 写了但认不出：state=invalid 且 written=true，必须与"没写"是两种说法。 */
  const bogus = modelBackend.modelBackendStatus({ [env.backend]: 'maybe' })
  assert(bogus.real.state === 'invalid' && bogus.real.written === true,
    `乱值应读成 invalid/已写（实际 ${J(bogus.real)}）⇒ unknown 冒充了"用户确认关闭"`)
  assert(bogus.real.state !== off.real.state, '「写了但认不出」与「没写」在健康面上撞成了同一种说法')
  assert(bogus.active === 'rule' && bogus.enabled === false,
    `乱值又没开 Studio 时应按规则替身执行（实际 ${J({ a: bogus.active, e: bogus.enabled })}）`)

  /* ⑤ 两条通道的先后：真模型开关优先于 Studio（与能力那条分支同一个函数选的）。 */
  const studio = modelBackend.modelBackendStatus({ STEPX_MODEL_BACKEND: 'studio' })
  assert(studio.active === 'studio' && studio.enabled === true && studio.real.state === 'off',
    `只开 Studio 时 active 应是 studio，实际 ${J({ a: studio.active, e: studio.enabled, r: studio.real })}`)
  const both = modelBackend.modelBackendStatus({
    STEPX_MODEL_BACKEND: 'studio', [env.backend]: 'real', [env.key]: REHEARSAL_KEY,
  })
  assert(both.active === 'real', `两条通道都开时 active 应是 real（真模型优先），实际 ${J(both.active)}`)
  const invalidStudio = modelBackend.modelBackendStatus({ STEPX_MODEL_BACKEND: 'studio', [env.backend]: 'maybe' })
  assert(invalidStudio.active === 'studio' && invalidStudio.real.state === 'invalid',
    `Studio 开着、真模型开关读不出时：执行按 Studio，但 real 段仍要如实说 invalid，实际 ${J({ a: invalidStudio.active, r: invalidStudio.real })}`)

  /* ⑥ 同源性：健康面与能力必须由**同一处**规则选通道，否则"界面说关、报告说真模型"
   *    这类分叉会在两处各自正确的情况下悄悄出现。 */
  const readSrc = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8').replace(/\r\n/g, '\n')
  const abilitySrc = readSrc(path.join('abilities', '_str_agent_dev', 'stragent_generate_report.js'))
  assert(/activeModelChannel\(process\.env\) === 'real'/.test(abilitySrc),
    '能力的分支条件不是 activeModelChannel(...)：通道规则又有了第二份（E-4 的单一出处没了）')
  assert(/require\(['"]\.\.\/\.\.\/lib\/model-backend['"]\)/.test(abilitySrc),
    '能力没从 lib/model-backend 取 activeModelChannel：它可能在自拼通道规则')
  const serverSrc = readSrc('server.js')
  assert(/modelBackendStatus\(process\.env\)/.test(serverSrc) && !/studioStatus\(process\.env\)/.test(serverSrc),
    '/health 的模型段没整体交给 modelBackendStatus：真模型状态又只剩 Studio 那半段')
  const diagSrc = readSrc(path.join('lib', 'diagnostics.js'))
  assert(/modelBackendStatus\(vars\)/.test(diagSrc),
    '诊断包 config.json 的模型段没走同一函数：诊断与 /health 早晚分叉')

  /* ⑦ 与 [7] 的交叉读数：健康面说 real 的那一轮，能力交出的 transport 也必须真是真通道。
   *    [7] 没跑成时它自己已经判红，这里不再叠一条（缺口不冒充新事实）。 */
  if (ABILITY.engine !== 'not_run') {
    assert((on.active === 'real') === (ABILITY.engine === real.REAL_MODEL_TRANSPORT),
      `健康面 active=${on.active}，而 [7] 能力那一轮 transport=${ABILITY.engine} ⇒ 两处不是同一条规则选出来的`)
  }
  HEALTH.shape = 'six_keys'
  HEALTH.states = `off=${off.active};on=${on.active};nokey=${onNoKey.active};invalid=${bogus.active};studio=${studio.active};both=${both.active}`
}

/* ============================================================== 末行标记与出口 */

function buildMarkers(extra) {
  return {
    real_model_source: extra.source,
    real_run: RUN.ranLoop ? 1 : 0,
    real_model: RUN.model || 'none',
    real_requests: RUN.requests,
    real_turns: RUN.turns,
    real_calls: RUN.calls,
    real_failed: RUN.failed,
    real_repairs: RUN.repairs,
    real_stop_reason: RUN.stopReason || 'not_run',
    real_audit_status: RUN.auditStatus || 'not_run',
    real_audit_checked: RUN.auditChecked,
    real_audit_uncited: RUN.auditUncited,
    real_audit_issues: RUN.auditIssues,
    real_role_refusals: RUN.roleRefusals,
    real_role_violations: RUN.roleViolationsReached,
    real_role_checked_calls: RUN.constrainedCalls,
    real_snapshot_evidence: RUN.snapshotEvidence,
    real_followup_flipped: RUN.followupFlipped,
    real_budget: RUN.budget,
    real_deadline_ms: RUN.deadlineMs,
    real_report_chars: RUN.reportChars,
    real_hygiene_files: extra.hygieneFiles,
    real_engine_wording: extra.engineWordMissing ? 'missing_for_real_transport' : 'ok',
    /* 批 E-1 的能力装配路径读数（没跑成就是 not_run / 0，留空与"跑过且没内容"长得一样）。 */
    real_ability_engine: ABILITY.engine,
    real_ability_requests: ABILITY.requests,
    real_ability_refusals: ABILITY.refusals,
    real_ability_states: ABILITY.states,
    /* 批 E-4 的健康面读数：形状与"这一轮谁跑"的六档答案。 */
    real_health_shape: HEALTH.shape,
    real_health_states: HEALTH.states,
    checks, performed, failures,
    ...extra.ledgerMarkers,
  }
}

/* =================================================================== 主流程 */

async function main() {
  const printed = []
  const say = (line) => {
    printed.push(line)
    console.log(line)
  }

  const modeInfo = decide(process.env, FLAGS)
  RUN.mode = modeInfo.mode
  say(`== 真模型通道真跑档（批 D-2）· 模式=${modeInfo.mode}${modeInfo.why ? `（${modeInfo.why}）` : ''} ==`)
  if (modeInfo.message) say(`  · 通道实况：${modeInfo.message}`)
  say(`  · 口径双标签：真实模型 ${modeInfo.mode === 'live' ? '✓' : '✗'} / 回放接线 ${modeInfo.mode === 'rehearsal' ? '✓' : '✗'} / Studio 传输 ✗（本门禁不接 Studio 通道）`)

  say('── [0] 诚实性三态分诊表 ──')
  try {
    await sectionHonesty()
  } catch (e) {
    if (isEvidenceFailure(e)) await evidence.record('[0] 分诊表没跑成', e)
    else assert(false, `[0] 抛了非采证异常：${e.message}`)
  }

  say('── [1] 尺子同一性 ──')
  sectionRulerIdentity()

  say('── [2] 装配与探活分诊 ──')
  try {
    await sectionAssembly()
  } catch (e) {
    if (isEvidenceFailure(e)) await evidence.record('[2] 装配节没跑成', e)
    else assert(false, `[2] 抛了非采证异常：${e.message}`)
  }

  say('── [3] 真实注册表 + 数据集 + 提示词 ──')
  try {
    await sectionWiring()
    say(`  · 数据集 ${RUN.datasetId}｜能力 ${HOST.known.length} 个｜预算 ${RUN.budget} 步｜提示词资产 ${HOST.promptSpec.id} v${HOST.promptSpec.version}｜协议 v${LOOP_PROTOCOL_VERSION}`)
  } catch (e) {
    if (isEvidenceFailure(e)) await evidence.record('[3] 夹具/注册表没起来', e)
    else assert(false, `[3] 装配抛了非采证异常：${e.message}`)
  }

  if (HOST) {
    say('── [4] 模型循环（回放/真跑）──')
    try {
      await sectionRunLoop(modeInfo)
      if (RUN.ranLoop) {
        say(`  · 轮次=${RUN.turns} 调用=${RUN.calls} 失败=${RUN.failed} 修复=${RUN.repairs} 请求=${RUN.requests} 停因=${RUN.stopReason || '—'}`)
        say(`  · 审计=${RUN.auditStatus || '—'}（checked=${RUN.auditChecked} 无引用=${RUN.auditUncited} 引用问题=${RUN.auditIssues}）`)
        say(`  · 列角色：受约束调用=${RUN.constrainedCalls} 拦下=${RUN.roleRefusals} 越界=${RUN.roleViolationsReached}｜快照证据=${RUN.snapshotEvidence} 条｜追问回落=${RUN.followupFlipped}`)
      }
    } catch (e) {
      if (isEvidenceFailure(e)) await evidence.record('[4] 模型循环这一跳没走通', e)
      else assert(false, `[4] 抛了非采证异常：${e.message}`)
    }

    say('── [5] 三组判据的离线负向对照 ──')
    try {
      await sectionControls()
    } catch (e) {
      if (isEvidenceFailure(e)) await evidence.record('[5] 负向对照没跑成', e)
      else assert(false, `[5] 负向对照抛了非采证异常：${e.message}`)
    }
  }

  say('── [6] 凭据卫生 ──')
  let hygieneFiles = 0
  try {
    hygieneFiles = await sectionHygiene(printed)
    say(`  · 输出语料 ${printed.length} 行 + 临时目录 ${hygieneFiles} 个文件：Key 字面值 0 命中`)
  } catch (e) {
    if (isEvidenceFailure(e)) await evidence.record('[6] 卫生节没跑成', e)
    else assert(false, `[6] 卫生节抛了非采证异常：${e.message}`)
  }

  say('── [7] 能力装配路径（回环回放 · 批 E-1）──')
  try {
    await sectionAbilityPath(say)
  } catch (e) {
    if (isEvidenceFailure(e)) await evidence.record('[7] 能力路径没跑成', e)
    else assert(false, `[7] 能力路径抛了非采证异常：${e.message}`)
  }

  say('── [8] 健康面实况（批 E-4）──')
  try {
    sectionHealthSurface()
    say(`  · 六键形状=${HEALTH.shape}｜通道三态 ${HEALTH.states}`)
  } catch (e) {
    if (isEvidenceFailure(e)) await evidence.record('[8] 健康面没跑成', e)
    else assert(false, `[8] 健康面抛了非采证异常：${e.message}`)
  }

  /* 空转门槛：只在零缺口时参与判红（缺口那一轮本来就没跑满，红要留给真事实）。 */
  if (evidence.count === 0 && failures === 0) {
    assert(performed >= FLOOR_OFFLINE, `离线节判据数 ${performed} < 门槛 ${FLOOR_OFFLINE} ⇒ 有整块没跑（掉一块会一次掉十条以上）`)
    if (RUN.ranLoop) {
      assert(performed >= FLOOR_RUN, `含真跑读数的判据数 ${performed} < 门槛 ${FLOOR_RUN} ⇒ [4]/[5] 读数节没跑满`)
    }
  }

  const verdict = conclude({
    mode: modeInfo.mode, failures, gaps: evidence.count, auditChecked: RUN.auditChecked,
    reason: modeInfo.message || modeInfo.why || '',
  })

  /* 真跑档交 0 时，"绿"指的是**判据绿**（宿主那三把尺子有牙、装配没洗白），不是"模型写的报告
   * 通过了审计"。首跑实测就把这句话逼出来了：真模型那份报告审计 failed、无引用一大把，末行却全绿
   * ——不补这句说明，读结论的人会把"门禁绿"读成"产出干净"。说明本身进判据：绿了却不交代读数 ⇒ 红。 */
  const readingNote = verdict.code !== 0 ? null : RUN.auditStatus === 'passed'
    ? `  · 真跑读数：审计 passed｜可审 ${RUN.auditChecked} 处、无引用 ${RUN.auditUncited} 处 ⇒ 与"判据绿"是两件事，分开看`
    : `  · 绿的是判据不是报告：真跑审计=${RUN.auditStatus}｜可审 ${RUN.auditChecked} 处、无引用 ${RUN.auditUncited} 处、引用问题 ${RUN.auditIssues} 条 ⇒ 模型行为读数，不是门禁判据`
  if (verdict.code === 0) {
    assert(readingNote !== null, '真跑档交 0 却没备读数说明 ⇒ 末行会被读成"报告通过审计"')
    assert(/审计=|审计 passed/.test(readingNote || ''), '读数说明没交代审计状态')
  }

  /* 末行标记的计数必须在**所有**判据落定后冻结，否则"163 条判据"与标记里的 161 是两个数
   * （首跑实测的差 2 就是下面这两条 Key 扫描）。buildMarkers 是纯函数、行是它的键值拼接，
   * 计数三格只有数字 ⇒ 对候选对象扫描与对成品行扫描等价，于是 Key 判据能排在冻结之前。
   * 冻结之后到 process.exit 之间不许再出现 assert：多一条就把两个数重新拉开。 */
  const markerExtras = {
    source: modeInfo.mode === 'live' ? 'live' : modeInfo.mode === 'rehearsal' ? 'rehearsal' : 'none',
    hygieneFiles,
    /* E-1 之前这里恒写 true（措辞缺口是已知偏差，写死比读错安全）；现在读 [1] 的实测旗子，
     * 于是这一格变成"有没有牙"的一部分：把 agent-runtime 那一支改回"真实插件"，它就报 missing。 */
    engineWordMissing: WORDING.engineMissing,
    ledgerMarkers: evidence.markers(),
  }
  const candidateText = J(buildMarkers(markerExtras))
  const liveKey = String(process.env[real.REAL_MODEL_ENV.key] || '')
  if (liveKey) assert(!candidateText.includes(liveKey), '末行标记里出现真跑 Key')
  assert(!candidateText.includes(REHEARSAL_KEY), '末行标记里出现回放 Key')

  const markerLine = `== MARKERS real_model_check: ${Object.entries(buildMarkers(markerExtras))
    .map(([k, v]) => `${k}=${v}`).join(';')} ==`

  /* 末行走 endLine 而不是 verdictLine：verdict 因为"没真跑/回放档/零处可审"作的 2，verdictLine
   * 看不见——旧产物里 off 与 rehearsal 两档末行是 ✅ 配退 2（批 D-4 统计脚本读出来才发现）。
   * 这一句是**出口**不是判据：放在冻结之后，因为 endLine 本身已在 [0] 表里逐档判过。 */
  say(endLine({ code: verdict.code, checks, failures, gaps: evidence.count, text: verdict.text }))
  if (verdict.code !== 0) say(`  · 结案：${verdict.text}`)
  if (readingNote) say(readingNote)
  console.log(markerLine)
  process.exit(verdict.code)
}

/* 四件纯函数交给外部尺子（批 D-3）：ci-probe 要在**变异副本树**里直接驱动 decide/conclude/triage/endLine，
 * 而不是靠 grep 源码猜——量别人的尺子不能是被量的那把（D3-D-045），但被量的这把也必须装得起来。
 * 只有零副作用的四件出来；`main()` 只在作为脚本运行时走，免得"被 require"变成"被跑一遍再 exit"。 */
module.exports = { decide, conclude, triage, endLine, REHEARSAL_BASE, REHEARSAL_MODEL }

if (require.main === module) {
  main().catch(async (e) => {
    console.log(`  ✗ 真跑档门禁整体异常：${e && e.message ? e.message : String(e)}`)
    await evidence.record('main 未捕获', e)
    /* 出口同样走 endLine：这条路径 failures 至少记 1（整体异常就是真红），于是 verdictLine 自己
     * 就打 ❌，形状与退出码 1 同向。这里的 code 必须先算再打——打印时只剩一个文案，
     * 拿不到"这一轮到底作不作数"。 */
    const crashCode = exitCodeTrio(Math.max(failures, 1), evidence)
    console.log(endLine({ code: crashCode, checks, failures: Math.max(failures, 1), gaps: evidence.count, text: '门禁整体异常' }))
    process.exit(crashCode)
  })
}
