/* =============================================================================
 * stepx/test/loop-check.js —— 模型驱动 AgentLoop 的语义闸门（第九道，D3-D-040 硬标准 2/3）
 *
 * 全部用**脚本化假模型**跑：CI 里没有网络、没有 Key、也没有真插件，但循环的八条
 * 语义必须被逐条验到（T-AGENT-2 ④ 的原话）。判据是外部尺子——期望由本文件手写，
 * 不从实现推导；每条方向① 变异都必须让对应场景变红，等效改写不得变红。
 *
 * 用法：node stepx/test/loop-check.js
 * 退出码：全部通过 0；任一失败 1。
 * ========================================================================== */
'use strict'

require('./tmp-store')
const fs = require('node:fs')
const path = require('node:path')
const impl = require('../lib/agent-loop')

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

/* 源码锚点必须在**读取处**归一化行尾（M3-C-022 / D5-T-128）：本仓 `core.autocrlf=true`
 * 且无 .gitattributes，新克隆的工作树是整树 CRLF。单行锚点不怕，**跨行**锚点会静默落空，
 * 而"落空的变异等于没做变异"。归一化只放宽行尾这一件与判据无关的事，不放宽任何判据，
 * 也不把跨行锚点拆成单行（那是 M3-C-022 明令禁止的绕法）。
 * 两个入口各有唯一用途：readSource 供锚点与静态判据，readRawSource 只为 [8] 那条
 * "模拟整树 CRLF 工作树"的行为判据服务。helper 之外不许再出现裸的 lib 源码读取。 */
const SOURCE_FILE = path.join(__dirname, '..', 'lib', 'agent-loop.js')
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
  if (!SOURCE.includes(from)) throw new Error(`变异落空（找不到目标片段）：${from.slice(0, 40)}…——改不动的变异等于没做变异`)
  const file = path.join(require('./tmp-store').dir, `agent-loop-mutated-${Math.random().toString(36).slice(2)}.js`)
  fs.writeFileSync(file, SOURCE.replace(from, to))
  return { module: require(file), file }
}

/** 假模型：按脚本回答；同时记录每一轮看到的对话，供"截断有没有生效"这类判据回查。 */
function scripted(replies) {
  const seen = []
  let i = 0
  const chat = async (transcript) => {
    seen.push(transcript.map((t) => t.content).join('\u0001'))
    const reply = typeof replies === 'function' ? replies(i, transcript) : replies[Math.min(i, replies.length - 1)]
    i += 1
    if (reply instanceof Error) throw reply
    return { content: reply }
  }
  chat.seen = () => seen
  chat.rounds = () => i
  return chat
}

function spyCall(results) {
  const calls = []
  const call = async (method, args) => {
    calls.push({ method, args })
    return results[method] !== undefined ? results[method] : { ok: true, result: { value: 42 } }
  }
  call.calls = () => calls
  return call
}

const J = (o) => JSON.stringify(o)

/* ------------------------------------------------ 场景（期望全部手写在这里） */
const scenarios = {
  '正常完成：两步工具 + finish，数字都带步骤引用': async (lib) => {
    const bad = []
    const chat = scripted([
      J({ thought: '先看总量', tool: 'insight_summarize_dataset', args: { datasetId: 'ds_1' } }),
      J({ thought: '再看分组', tool: 'insight_get_group_aggregate', args: { datasetId: 'ds_1', column: '门店' } }),
      J({ tool: 'finish', args: { report: '合计 1,200〔步骤 1〕，东店 540〔步骤 2〕。' } }),
    ])
    const call = spyCall({
      insight_summarize_dataset: { ok: true, result: { total: 1200 } },
      insight_get_group_aggregate: { ok: true, result: { groups: [{ name: '东店', value: 540 }] } },
    })
    const out = await lib.runLoop({
      chat, call, tools: ['insight_summarize_dataset', 'insight_get_group_aggregate'],
      systemPrompt: '你是分析智能体', prompt: '分析 ds_1', model: 'fake-1',
    })
    if (out.ok !== true) bad.push(`应成功，实际 ok=${out.ok} stopReason=${out.stopReason}`)
    if (out.calls !== 2) bad.push(`应调 2 次能力，实际 ${out.calls}`)
    if (out.steps !== 3) bad.push(`应走 3 轮，实际 ${out.steps}`)
    if (out.degraded !== false) bad.push('不该降级')
    if (out.trace.length !== 2) bad.push(`轨迹应 2 条（finish 不进轨迹），实际 ${out.trace.length}`)
    if (out.findings.length !== 2) bad.push(`findings 应 2 条，实际 ${out.findings.length}`)
    if (out.report !== '合计 1,200〔步骤 1〕，东店 540〔步骤 2〕。') bad.push(`正文不该被审计动过（警示是追加，不是改写），实际 ${JSON.stringify(out.report)}`)
    if (out.auditStatus !== 'passed') bad.push(`数字都可溯源时审计状态应为 passed，实际 ${out.auditStatus}`)
    if (out.engine.model !== 'fake-1') bad.push(`执行体要带模型名，实际 ${JSON.stringify(out.engine)}`)
    if (out.qualityNotes.join('').includes('未通过')) bad.push('数字都能溯源时不该出警示')
    if (call.calls().length === 2 && call.calls()[1].method !== 'insight_get_group_aggregate') bad.push('第二次的工具名应与模型所说一致')
    return bad
  },

  '坏 JSON 一轮 → 修复一轮后成功': async (lib) => {
    const bad = []
    const chat = scripted([
      '我想了想，先调 summarize。',
      J({ thought: '看总量', tool: 'insight_summarize_dataset', args: {} }),
      J({ tool: 'finish', args: { report: '合计 1,200〔步骤 1〕。' } }),
    ])
    const call = spyCall({ insight_summarize_dataset: { ok: true, result: { total: 1200 } } })
    const out = await lib.runLoop({ chat, call, tools: ['insight_summarize_dataset'] })
    if (out.repairs !== 1) bad.push(`应记 1 次修复，实际 ${out.repairs}`)
    if (out.ok !== true) bad.push(`修复后应成功，实际 ok=${out.ok} stopReason=${out.stopReason}`)
    if (call.calls().length !== 1) bad.push('修复轮不该真的去调能力')
    if (!chat.seen()[1].includes('不是一个 JSON 对象')) bad.push('修正提示必须说清哪里不合规')
    if (!chat.seen()[1].includes('insight_summarize_dataset')) bad.push('修正提示必须把白名单交回去')
    return bad
  },

  '连着三轮坏 JSON → 如实降级，不无限要答案': async (lib) => {
    const bad = []
    const chat = scripted(['不像话', '还不像话', '仍然不像话', '再来一次'])
    const call = spyCall({})
    const out = await lib.runLoop({ chat, call, tools: ['x_get_y'] })
    if (out.stopReason !== 'unparseable') bad.push(`应停在 unparseable，实际 ${out.stopReason}`)
    if (out.degraded !== true) bad.push('必须标降级')
    if (out.ok !== false) bad.push('降级时 ok 必须是 false')
    if (out.repairs !== 3) bad.push(`修复计数应为 3（上限 2 的下一轮即停），实际 ${out.repairs}`)
    if (chat.rounds() > 4) bad.push(`不该无限要答案，实际问了 ${chat.rounds()} 轮`)
    return bad
  },

  '白名单外的工具 → 拒，且不落进能力通道': async (lib) => {
    const bad = []
    const chat = scripted([
      J({ thought: '想删库', tool: 'insight_delete_dataset', args: { datasetId: 'ds_1', confirm: true } }),
      J({ tool: 'finish', args: { report: '未执行越界操作。' } }),
    ])
    const call = spyCall({})
    const out = await lib.runLoop({ chat, call, tools: ['insight_summarize_dataset'] })
    if (call.calls().some((c) => c.method === 'insight_delete_dataset')) bad.push('白名单外的工具被真的调用了（这是权限面失守）')
    if (out.failed !== 1) bad.push(`越界应计一次失败，实际 failed=${out.failed}`)
    if (!chat.seen()[1].includes('不在本智能体的工具白名单内')) bad.push('必须把拒绝理由回填给模型')
    if (out.report !== '未执行越界操作。') bad.push(`拒绝后仍应能正常 finish，实际 ${JSON.stringify(out.report)}`)
    return bad
  },

  '步数预算耗尽 → 停，并如实说没拿到报告': async (lib) => {
    const bad = []
    const chat = scripted(() => J({ thought: '再查一次', tool: 'a_get_b', args: {} }))
    const call = spyCall({ a_get_b: { ok: true, result: { v: 1 } } })
    const out = await lib.runLoop({ chat, call, tools: ['a_get_b'], maxSteps: 2 })
    if (out.steps !== 2) bad.push(`应停在预算 2 步，实际 ${out.steps}`)
    if (out.stopReason !== 'steps-exhausted') bad.push(`stopReason 应为 steps-exhausted，实际 ${out.stopReason}`)
    if (out.degraded !== true) bad.push('预算耗尽必须标降级')
    if (out.ok !== false) bad.push('预算耗尽时 ok 必须是 false（不假装交付）')
    /* T-AGENT-5 ③：归因要能回答"预算多少、用到第几步、最后一轮是什么形状"。 */
    const note = (out.qualityNotes || []).join('｜')
    if (!/预算 2 步/.test(note) || !/第 2 步/.test(note)) bad.push(`质量注记要点名预算与实际步数，实际「${note}」`)
    if (!out.turnShape || out.turnShape.maxSteps !== 2) bad.push(`turnShape 应回带本轮预算，实际 ${JSON.stringify(out.turnShape)}`)
    if (!out.turnShape || out.turnShape.toolCalls !== 2) bad.push(`两次都是工具调用，turnShape.toolCalls 应为 2，实际 ${JSON.stringify(out.turnShape)}`)
    if (!out.turnShape || out.turnShape.lastTurn !== 'tool' || !/工具调用/.test(out.turnShape.lastTurnLabel || '')) {
      bad.push(`最后一轮应是工具调用，实际 ${JSON.stringify(out.turnShape)}`)
    }
    return bad
  },

  '取消：每一步都检查': async (lib) => {
    const bad = []
    let tick = 0
    const chat = scripted([
      J({ thought: '查', tool: 'a_get_b', args: {} }),
      J({ thought: '再查', tool: 'a_get_b', args: {} }),
      J({ tool: 'finish', args: { report: '本不该走到这里' } }),
    ])
    const call = spyCall({ a_get_b: { ok: true, result: { v: 1 } } })
    const out = await lib.runLoop({ chat, call, tools: ['a_get_b'], isCancelled: () => (tick += 1) > 1 })
    if (out.stopReason !== 'cancelled') bad.push(`应停在 cancelled，实际 ${out.stopReason}`)
    if (out.report) bad.push('取消后不该交出报告')
    if (out.degraded !== true) bad.push('取消必须可见')
    return bad
  },

  '工具结果超长 → 截断且留痕': async (lib) => {
    const bad = []
    const huge = '字'.repeat(7000)
    const chat = scripted([
      J({ thought: '查', tool: 'a_get_b', args: {} }),
      J({ tool: 'finish', args: { report: '结论见步骤 1。' } }),
    ])
    const call = spyCall({ a_get_b: { ok: true, result: { text: huge } } })
    const out = await lib.runLoop({ chat, call, tools: ['a_get_b'] })
    const fedBack = chat.seen()[1]
    if (!fedBack.includes('已截断')) bad.push('回填给模型的结果必须写明"已截断"（不能假装拿到全文）')
    if (fedBack.includes(huge)) bad.push('7000 字原文整段进对话＝没截断')
    if (out.findings[0].truncated !== true) bad.push('findings 要带 truncated 标记')
    return bad
  },

  '确定性审计：报告里冒出一个没证据的数字': async (lib) => {
    const bad = []
    const chat = scripted([
      J({ thought: '查总量', tool: 'a_get_b', args: {} }),
      J({ tool: 'finish', args: { report: '合计 1,200〔步骤 1〕，另有一个 9,999〔步骤 1〕的说法。' } }),
    ])
    const call = spyCall({ a_get_b: { ok: true, result: { total: 1200 } } })
    const out = await lib.runLoop({ chat, call, tools: ['a_get_b'] })
    if (out.ok !== false) bad.push('审计没过时 ok 必须是 false')
    if (!out.report.includes('写作审计警示')) bad.push('必须照发正文 + 警示块照显（静默删句子是语义判断，代码无权做）')
    if (!out.report.includes('9,999')) bad.push('警示里要点名那个没证据的数字')
    if (out.stopReason !== 'finish') bad.push(`循环本身是正常 finish 的，stopReason 应为 finish（审计结果另说），实际 ${out.stopReason}`)
    if (out.auditStatus !== 'failed') bad.push(`审计没过必须落在 auditStatus 上，实际 ${out.auditStatus}`)
    if (!out.qualityNotes.join('').includes('未通过')) bad.push('qualityNotes 要说明审计结论')
    // 步骤号不存在同样要被抓出来
    const chat2 = scripted([
      J({ tool: 'a_get_b', args: {} }),
      J({ tool: 'finish', args: { report: '合计 1,200〔步骤 7〕。' } }),
    ])
    const out2 = await lib.runLoop({ chat: chat2, call: spyCall({ a_get_b: { ok: true, result: { total: 1200 } } }), tools: ['a_get_b'] })
    if (out2.ok !== false) bad.push('引用了不存在的步骤却没被抓住')
    return bad
  },

  '模型通道自己坏了 → 如实停，不拿猜测续命': async (lib) => {
    const bad = []
    const chat = scripted([new Error('会话过期')])
    const out = await lib.runLoop({ chat, call: spyCall({}), tools: ['a_get_b'] })
    if (out.stopReason !== 'chat-failed') bad.push(`应停在 chat-failed，实际 ${out.stopReason}`)
    if (out.degraded !== false && out.degraded !== true) bad.push('degraded 必须是布尔')
    if (out.degraded !== true) bad.push('模型通道坏了必须标降级')
    if (!out.qualityNotes.join('').includes('会话过期')) bad.push('要把模型通道的原始原因带回去')
    return bad
  },

  /* ———— EX-05 第 7 步：假模型覆盖（一次 finish 合法 / 含错数 / 错误引用 / 无数字边界 / 截断来源）————
   * 这一组的期望全部按卡片与提示词契约手写，不从实现推导。 */

  '正常报告不误伤：千分位、百分号、日期、序号混排且都带引用': async (lib) => {
    const bad = []
    const chat = scripted([
      J({ thought: '先看总量', tool: 'insight_summarize_dataset', args: { datasetId: 'ds_1' } }),
      J({ thought: '再看分组', tool: 'insight_get_group_aggregate', args: { datasetId: 'ds_1', column: '门店' } }),
      J({ tool: 'finish', args: { report: '区间 2026-01 至 2026-03（第 1 次导入）：合计 12,345〔步骤 1〕，东店 5,400〔步骤 2〕，占 43.7%〔步骤 2〕。' } }),
    ])
    const call = spyCall({
      insight_summarize_dataset: { ok: true, result: { total: 12345, rows: 240 } },
      insight_get_group_aggregate: { ok: true, result: { groups: [{ name: '东店', value: 5400 }], share: 43.7 } },
    })
    const out = await lib.runLoop({ chat, call, tools: ['insight_summarize_dataset', 'insight_get_group_aggregate'] })
    if (out.auditStatus !== 'passed') bad.push(`正常报告不该被新审计误伤，实际 ${out.auditStatus}｜${J(out.qualityNotes)}`)
    if (out.ok !== true) bad.push(`ok 应为 true，实际 ${out.ok} stopReason=${out.stopReason}`)
    if (out.report.includes('写作审计警示')) bad.push('不误伤＝一个字都不该被追加警示块')
    return bad
  },

  '基线四例经收口：三条假绿不再绿到产品出口': async (lib) => {
    const bad = []
    const runs = [
      ['F04-①', '合计12〔步骤1〕', { total: 1200 }],
      ['F04-②', '合计42〔步骤1〕，另一个完全无依据的指标42。', { total: 42 }],
      ['F04-③', '增长1.23。', { total: 7 }],
      ['F04-④', '合计99〔步骤1〕', { total: 42 }],
    ]
    for (const [id, report, result] of runs) {
      const chat = scripted([
        J({ thought: '查', tool: 'a_get_b', args: {} }),
        J({ tool: 'finish', args: { report } }),
      ])
      const out = await lib.runLoop({ chat, call: spyCall({ a_get_b: { ok: true, result } }), tools: ['a_get_b'] })
      if (out.auditStatus !== 'failed') bad.push(`${id} 期望 failed，实际 ${out.auditStatus}（假绿漏到出口）`)
      if (out.ok !== false) bad.push(`${id} 审计没过时 ok 必须是 false，实际 ${out.ok}`)
      if (out.degraded !== true) bad.push(`${id} 必须如实标降级`)
      if (!out.report.includes('写作审计警示')) bad.push(`${id} 警示块必须可见（照发正文，不静默删句）`)
    }
    return bad
  },

  '正文没有数字断言 → 审计如实标 skipped，不写通过': async (lib) => {
    const bad = []
    const chat = scripted([
      J({ thought: '查', tool: 'a_get_b', args: {} }),
      J({ tool: 'finish', args: { report: '这份表只有文字结论，没有可核对的量；共 3 行，导入于 2026-10-28。' } }),
    ])
    const out = await lib.runLoop({ chat, call: spyCall({ a_get_b: { ok: true, result: { rows: 3, note: '正常' } } }), tools: ['a_get_b'] })
    if (out.auditStatus !== 'skipped') bad.push(`零处可查不许写 passed（旧口径在这里报"0 处数字全部可指回"），实际 ${out.auditStatus}`)
    const note = out.qualityNotes.join('｜')
    if (!/未跑/.test(note)) bad.push(`质量注记要说清这一轮没审，实际「${note}」`)
    if (/通过/.test(note)) bad.push(`零处可查的文案里不许出现"通过"，实际「${note}」`)
    if (out.ok !== true) bad.push(`没数字可审不是失败，ok 应为 true，实际 ${out.ok}`)
    return bad
  },

  '引用失败那一步的数字 → 判不过，并写明那一步失败': async (lib) => {
    const bad = []
    const chat = scripted([
      J({ thought: '查', tool: 'a_get_b', args: {} }),
      J({ tool: 'finish', args: { report: '合计 1,200〔步骤 1〕。' } }),
    ])
    const out = await lib.runLoop({ chat, call: spyCall({ a_get_b: { ok: false, error: '列不存在，返回 0 条（不足 1,200 条门槛）' } }), tools: ['a_get_b'] })
    if (out.auditStatus !== 'failed') bad.push('失败那一步的结果不能当证据，实际审计 ' + out.auditStatus)
    if (!out.report.includes('那一步调用失败')) bad.push(`警示要写明是"那一步失败"，实际尾部 ${J(String(out.report).slice(-120))}`)
    return bad
  },

  '引用被截断那一步的数：喂回的那段里没有 → 判不过并说明被截断': async (lib) => {
    const bad = []
    const chat = scripted([
      J({ thought: '查', tool: 'a_get_b', args: {} }),
      J({ tool: 'finish', args: { report: '合计 1,200〔步骤 1〕。' } }),
    ])
    const call = spyCall({ a_get_b: { ok: true, result: { filler: '字'.repeat(400), total: 1200 } } })
    const out = await lib.runLoop({ chat, call, tools: ['a_get_b'], truncateChars: 120 })
    if (!out.findings[0].truncated) bad.push('夹具没造出截断，这条判据在空转')
    if (!JSON.stringify(out.findings[0].result).includes('1200')) bad.push('夹具失效：整份结果里本就该有这个数，才验得出"模型没看见"这一层')
    if (out.auditStatus !== 'failed') bad.push(`截断结果不能替查不到的数背书，实际 ${out.auditStatus}`)
    if (!out.report.includes('被截断')) bad.push(`警示要写明那一格被截断，实际尾部 ${J(String(out.report).slice(-120))}`)
    return bad
  },
}


/* ———— EX-05：数字审计的外部尺子（期望全部手写，不从实现推导）———— */

/**
 * 基线（D11 §4.1 四个精确输入 / 立案 D5-T-108）：修复前这里是**三条假绿 + 一条正确红**，
 * 实况记在 `android/build/ex05-baseline.txt`（同一份探针把 HEAD 版与工作树版并排跑出来）。
 * 期望照 §4.1"应有结论"那一列写死：三个假绿必须变成判不过，负对照不许被改松。
 */
function rulerBaseline(lib) {
  const bad = []
  const F = (result) => [{ tool: 'insight_x', ok: true, result }]
  const cases = [
    ['F04-①', '合计12〔步骤1〕', F({ total: 1200 }), ['not-in-step-result'], []],
    ['F04-②', '合计42〔步骤1〕，另一个完全无依据的指标42。', F({ total: 42 }), [], ['42']],
    ['F04-③', '增长1.23。', [], [], ['1.23']],
    ['F04-④', '合计99〔步骤1〕', F({ total: 42 }), ['not-in-step-result'], []],
  ]
  for (const [id, text, findings, expectIssues, expectUncited] of cases) {
    const a = lib.verifyReport(text, findings)
    if (a.ok !== false) bad.push(`${id} 期望判不过，实际 ok=${a.ok}（这就是那条假绿）`)
    if (a.checked === 0) bad.push(`${id} 期望至少查到一处，实际 checked=0（零判断不许冒充审过）`)
    const issues = a.cited.map((c) => c.issue).filter(Boolean)
    if (issues.join() !== expectIssues.join()) bad.push(`${id} 引用裁决期望 ${J(expectIssues)}，实际 ${J(issues)}`)
    const got = a.uncited.map((u) => u.number)
    if (got.join() !== expectUncited.join()) bad.push(`${id} 无证据数字期望 ${J(expectUncited)}，实际 ${J(got)}`)
  }
  return bad
}

/**
 * 口径边界（EX-05 第 4 步）：负数 / 多位小数 / 千分位 / 百分号 / 科学计数 / 舍入 /
 * 日期 / 时刻 / 版本号 / 季度 / 序号 / 粘连编号，一条条写清"命中几处、判不过几处、
 * 无证据几处、未检查几处"。**不支持的写法必须出现在未检查那一列**，不许默认过了。
 * [名称, 正文, 每一步的结果, 期望命中, 期望判不过, 期望无证据, 期望未检查]
 */
function rulerAuditBoundary(lib) {
  const bad = []
  const cases = [
    ['千分位与不带分隔符等价', '合计 1,200〔步骤 1〕', [{ total: 1200 }], 1, 0, 0, 0],
    ['正文不带逗号', '合计 1200〔步骤 1〕', [{ total: 1200 }], 1, 0, 0, 0],
    ['短前缀不许冒充长值', '合计 12〔步骤 1〕', [{ total: 1200 }], 0, 1, 0, 0],
    ['长值拆短也不许冒充', '合计 200〔步骤 1〕', [{ total: 1200 }], 0, 1, 0, 0],
    ['负数按符号比对', '下降 -12〔步骤 1〕', [{ delta: -12 }], 1, 0, 0, 0],
    ['符号相反不是同一个数', '下降 12〔步骤 1〕', [{ delta: -12 }], 0, 1, 0, 0],
    ['多位小数逐位比', '占比 12.345678〔步骤 1〕', [{ share: 12.345678 }], 1, 0, 0, 0],
    ['末位不同就是不同', '占比 12.345679〔步骤 1〕', [{ share: 12.345678 }], 0, 1, 0, 0],
    ['小数末位零等价', '环比 1.20〔步骤 1〕', [{ ratio: 1.2 }], 1, 0, 0, 0],
    ['千分位带小数', '合计 1,200.50〔步骤 1〕', [{ total: 1200.5 }], 1, 0, 0, 0],
    ['百分号不换档', '增长 12.5%〔步骤 1〕', [{ ratio: 12.5 }], 1, 0, 0, 0],
    ['百分号不许替小数换算', '增长 12.5%〔步骤 1〕', [{ ratio: 0.125 }], 0, 1, 0, 0],
    ['科学计数是同一个数', '合计 1.2e3〔步骤 1〕', [{ total: 1200 }], 1, 0, 0, 0],
    ['负指数', '占比 1.2e-3〔步骤 1〕', [{ v: 0.0012 }], 1, 0, 0, 0],
    ['舍入不许过', '合计 1,200〔步骤 1〕', [{ total: 1234 }], 0, 1, 0, 0],
    ['字符串型数值整串算一个数', '合计 1,200〔步骤 1〕', [{ total: '1200' }], 1, 0, 0, 0],
    ['文本里的成串数字按 token 比', '合计 1,200〔步骤 1〕', [{ detail: '合计 1,200 元' }], 1, 0, 0, 0],
    ['文本里的数不被子串命中', '合计 12〔步骤 1〕', [{ detail: '合计 1,200 元' }], 0, 1, 0, 0],
    ['嵌套字段带路径命中', '东店 540〔步骤 1〕', [{ groups: [{ name: '东店', value: 540 }] }], 1, 0, 0, 0],
    ['无引用的两位数', '另有一个 42。', [{ total: 42 }], 0, 0, 1, 0],
    ['无引用的一位小数', '增长1.23。', [{ total: 42 }], 0, 0, 1, 0],
    ['同值两次出现各判各的', '合计42〔步骤1〕，另一指标42。', [{ total: 42 }], 1, 0, 1, 0],
    ['引用不存在的步骤', '合计 1,200〔步骤 7〕', [{ total: 1200 }], 0, 1, 0, 0],
    ['引用 0 号步骤', '合计 1,200〔步骤 0〕', [{ total: 1200 }], 0, 1, 0, 0],
    ['引用号本身不进断言', '合计 1,200〔步骤 12〕', [{ total: 1200 }], 0, 1, 0, 0],
    ['一位整数记未检查', '共 3 行', [{ rows: 3 }], 0, 0, 0, 1],
    ['一位百分数记未检查', '增长 5%', [{ p: 5 }], 0, 0, 0, 1],
    ['日期不判为断言', '区间 2026-10-01 至 2026-10-28', [{ d: 1 }], 0, 0, 0, 2],
    ['年月与时刻各算一处', '2026年5月 14:30 导入', [{ d: 1 }], 0, 0, 0, 2],
    ['年月日连成一个日期写法', '2026年5月16日 导入', [{ d: 1 }], 0, 0, 0, 1],
    ['版本号按标签处理', '口径 v1.2.3', [{ d: 1 }], 0, 0, 0, 1],
    ['三段点号数字是版本', '口径 1.2.3', [{ d: 1 }], 0, 0, 0, 1],
    ['尾随字母的编号也要留名', '提交 103204b 起', [{ d: 1 }], 0, 0, 0, 1],
    ['序号第 n 不是断言', '第 12 行异常', [{ d: 1 }], 0, 0, 0, 1],
    ['步骤回指不是断言', '见步骤 12 的结果', [{ d: 1 }], 0, 0, 0, 1],
    ['粘连编号按标签处理', '数据集 ds_12 已导入', [{ d: 1 }], 0, 0, 0, 1],
    ['季度写法', '2026Q2 环比', [{ d: 1 }], 0, 0, 0, 1],
    ['小数前导零与末位零', '合计 0.75〔步骤 1〕，占比 0.750〔步骤 1〕', [{ v: 0.75 }], 2, 0, 0, 0],
    ['正常报告一段（多引用混排）', '2026-01 至 2026-03 合计 12,345〔步骤 1〕，东店 5,400〔步骤 2〕占 43.7%〔步骤 2〕，第 3 行起异常。',
      [{ total: 12345 }, { groups: [{ name: '东店', value: 5400 }], share: 43.7 }], 3, 0, 0, 3],
  ]
  // 先探一次返回形状：旧口径没有 unchecked 这一列，直接跑表会在尺子里抛异常，
  // 负向对照要跑到最后一条才能看出"咬红集合"覆盖到哪。缺列本身就是一种判不过。
  const shape = lib.verifyReport('共 3 行', [{ tool: 'x', ok: true, result: { rows: 3 } }])
  const missing = ['cited', 'uncited', 'unchecked'].filter((k) => !Array.isArray(shape[k]))
  if (missing.length) return [`审计结果缺三态字段 ${missing.join('/')}：没有这一列就谈不上"未检查也如实记一笔"`]
  for (const [name, text, results, hit, fail, nocite, idle] of cases) {
    const findings = results.map((r) => ({ tool: 'insight_x', ok: true, result: r }))
    const a = lib.verifyReport(text, findings)
    const gotHit = a.cited.filter((c) => !c.issue).length
    const gotFail = a.cited.filter((c) => c.issue).length
    const got = `命中${gotHit}/判不过${gotFail}/无证据${a.uncited.length}/未检查${a.unchecked.length}`
    const want = `命中${hit}/判不过${fail}/无证据${nocite}/未检查${idle}`
    if (got !== want) bad.push(`「${name}」期望 ${want}，实际 ${got}｜cited=${J(a.cited.map((c) => `${c.number}@${c.step}:${c.issue || 'ok'}`))} uncited=${J(a.uncited.map((u) => u.number))} unchecked=${J(a.unchecked.map((u) => u.text))}`)
    if (a.ok !== (fail === 0 && nocite === 0)) bad.push(`「${name}」ok=${a.ok} 与四类计数不自洽`)
  }
  return bad
}

/** 正文等效改写（EX-05 第 8 步）：空白 / 全角空格 / 中文标点动一下，结论必须一字不动。 */
function rulerTextEquivalents(lib) {
  const bad = []
  const findings = [
    { tool: 'a', ok: true, result: { total: 1200 } },
    { tool: 'b', ok: true, result: { groups: [{ name: '东店', value: 540 }] } },
  ]
  const same = [
    '合计 1,200〔步骤 1〕，东店 540〔步骤 2〕。',
    '合计1,200 〔步骤1〕，东店540〔 步骤 2 〕。',
    '合计　1,200〔步骤 1〕　东店 540〔步骤 2〕　',
    '合计 1200〔步骤 1〕，东店 540〔步骤 2〕',
  ]
  for (const text of same) {
    const a = lib.verifyReport(text, findings)
    if (!a.ok || a.checked !== 2) bad.push(`等效改写后结论变了：${JSON.stringify(text)} → ok=${a.ok} checked=${a.checked}｜${J(a.cited.map((c) => `${c.number}:${c.issue}`))} uncited=${J(a.uncited.map((u) => u.number))}`)
  }
  const alsoCaught = [
    '另一个指标 42。',
    '另一个指标42。',
    '另一个指标　42　。',
  ]
  for (const text of alsoCaught) {
    const a = lib.verifyReport(text, findings)
    if (a.uncited.length !== 1 || a.ok !== false) bad.push(`等效改写不该放过无证据数字：${JSON.stringify(text)} → ok=${a.ok} uncited=${J(a.uncited.map((u) => u.number))}`)
  }
  return bad
}

/** parseTurn 的独立尺子（协议形状是唯一权威，界与门禁都不得另抄一份判断）。 */
function rulerParseShape(lib) {
  const bad = []
  const cases = [
    ['', false], ['  ', false], ['不是 JSON', false], ['[1,2]', false], ['{"tool":123}', false],
    ['{"tool":"finish"}', true], ['{"thought":"想","tool":"a_b","args":{}}', true],
    ['{"tool":"a_b","args":[1]}', false], ['```json\n{"tool":"a_b"}\n```', true],
    /* T-FLOW-2：协议示例的两种拼写都必须收（否则照提示写的模型每轮都被判坏 JSON）。 */
    ['<fn:invoke>\n{"name":"a_b","arguments":{}}\n</fn:invoke>', true],
    ['<fn:invoke>{"tool":"finish","args":{"report":"x"}}</fn:invoke>', true],
    ['{"name":"a_b"}', true],
    ['‹fn:invoke›\n{"name":"a_b","arguments":{}}\n‹/fn:invoke›', true],
    ['<fn:invoke>{"tool":"a_b","args":[1]}</fn:invoke>', false],
  ]
  for (const [text, expectOk] of cases) {
    const got = lib.parseTurn(text)
    if (got.ok !== expectOk) bad.push(`parseTurn(${JSON.stringify(String(text).slice(0, 24))}) 期望 ok=${expectOk}、实际 ${got.ok}（${got.error || ''}）`)
  }
  return bad
}

async function main() {
  console.log('[1] 脚本化假模型：八条循环语义（外部尺子）')
  const names = Object.keys(scenarios)
  for (const name of names) {
    const bad = await scenarios[name](impl)
    assert(bad.length === 0, `${name}${bad.length === 0 ? '' : `：${bad.join('；')}`}`)
    if (bad.length === 0) console.log(`  ✓ ${name}`)
  }

  console.log('\n[2] 基线：D11 §4.1 四个精确输入（三条假绿必须消失，负对照不许放松）')
  const baseBad = rulerBaseline(impl)
  assert(baseBad.length === 0, baseBad.length === 0 ? '四例逐条符合应有结论' : `基线判据不符：${baseBad.join('；')}`)
  if (baseBad.length === 0) console.log('  ✓ 短值冒充长值 / 同值第二次出现 / 一位小数没被查却报通过 / 结果里确无此数——四条裁决与 §4.1 一致')

  console.log('\n[3] 数字审计的口径边界（负数 / 多位小数 / 千分位 / 百分号 / 科学计数 / 舍入 / 日期 / 版本 / 序号）')
  const edgeBad = rulerAuditBoundary(impl)
  assert(edgeBad.length === 0, edgeBad.length === 0 ? '边界表逐条符合手写期望' : `边界判据不符：${edgeBad.join('；')}`)
  if (edgeBad.length === 0) console.log('  ✓ 三十九条边界各归其位：能核的核、不能核的写明未检查，谁也不冒充查过')

  console.log('\n[4] 协议形状的外部尺子（parseTurn）')
  const shapeBad = rulerParseShape(impl)
  assert(shapeBad.length === 0, shapeBad.length === 0 ? '十四个形状的期望逐条符合' : `形状判据不符：${shapeBad.join('；')}`)
  if (shapeBad.length === 0) console.log('  ✓ 合法/不合法十四个形状（空、非对象、缺 tool、args 非对象、围栏容忍、协议示例的 fn:invoke/name 拼写与排版引号变体）逐条符合')

  console.log('\n[5] 双向变异（摘掉守卫必须被对应场景抓住）')
  const mutations = [
    { name: '摘掉工具白名单检查', from: 'if (!white.has(turn.tool)) {', to: 'if (false) {', scenario: '白名单外的工具 → 拒，且不落进能力通道' },
    { name: '摘掉结果截断', from: 'if (text.length <= cap) return { text, truncated: false, total: text.length };', to: 'return { text, truncated: false, total: text.length };', scenario: '工具结果超长 → 截断且留痕' },
    { name: '摘掉修复上限（无限要答案）', from: 'if (repairs > repairLimit) {', to: 'if (false) {', scenario: '连着三轮坏 JSON → 如实降级，不无限要答案' },
    { name: '摘掉确定性审计', from: 'if (report && options.auditEnabled !== false) {', to: 'if (false) {', scenario: '确定性审计：报告里冒出一个没证据的数字' },
    { name: '摘掉步数耗尽的预算归因', from: 'qualityNotes.push(`步数预算用满：', to: 'if (false) qualityNotes.push(`步数预算用满：', scenario: '步数预算耗尽 → 停，并如实说没拿到报告' },
    { name: '摘掉取消检查', from: "if (typeof options.isCancelled === 'function' && options.isCancelled()) {", to: 'if (false) {', scenario: '取消：每一步都检查' },
    /* —— EX-05：审计退回旧口径，必须被对应那一格抓住（ruler 非 scenario 时走尺子）—— */
    { name: '数值比对退回子串包含', from: 'source.evidence.find((e) => sameNumber(dec, e.dec))', to: "source.evidence.find((e) => String(e.raw).includes(dec.int))", ruler: rulerBaseline, wants: ['F04-①'] },
    { name: '引用退回按值全局排除', from: 'citation: cited ? Number.parseInt(cited[1], 10) : null,', to: 'citation: 1,', ruler: rulerBaseline, wants: ['F04-②', 'F04-③'] },
    { name: '一位小数退回不检查', from: "return dec.frac !== '' || dec.grouped || dec.int.length >= 2", to: 'return dec.grouped || dec.int.length >= 2', ruler: rulerBaseline, wants: ['F04-③'] },
    { name: '截断那一步照收整份结果', from: 'if (f && f.truncated) return collectEvidence', to: 'if (false) return collectEvidence', scenario: '引用被截断那一步的数：喂回的那段里没有 → 判不过并说明被截断' },
    { name: '失败步骤的数字照收', from: "if (!source.ok) { cited.push({ ...base, issue: 'step-failed', truncatedSource: source.truncated }); continue }", to: 'if (false) continue', scenario: '引用失败那一步的数字 → 判不过，并写明那一步失败' },
    { name: '零处可查也报通过', from: "auditStatus = audit.checked > 0 ? 'passed' : 'skipped';", to: "auditStatus = 'passed';", scenario: '正文没有数字断言 → 审计如实标 skipped，不写通过' },
  ]
  for (const m of mutations) {
    let mut = null
    try {
      mut = withMutation(m.from, m.to)
      const bad = m.ruler ? m.ruler(mut.module) : await scenarios[m.scenario](mut.module)
      if (m.wants) {
        /* 基线四例各管一条假绿：变异该咬红哪几条是**改之前就推出来写死的**，
         * 实际咬红的集合必须与声明一致——少一条说明这条口径没人守，多一条说明判据互相缠着。 */
        const reddened = [...new Set(bad.map((x) => String(x).split(' ')[0]))].sort()
        const want = [...m.wants].sort()
        assert(reddened.join() === want.join(), `方向① 变异「${m.name}」期望咬红 ${J(want)}，实际 ${J(reddened)}（全绿＝这条口径没人守）`)
        if (reddened.join() === want.join()) console.log(`  ✓ 变异「${m.name}」咬红集合与声明一致：${reddened.join('、')}`)
        continue
      }
      assert(bad.length > 0, `方向① 变异「${m.name}」应被场景「${m.scenario}」抓住（实际它仍全绿＝这条守卫没人守）`)
      if (bad.length > 0) console.log(`  ✓ 变异「${m.name}」被抓住（${bad.length} 处）`)
    } catch (e) {
      assert(false, `变异「${m.name}」没做成：${e.message}`)
    } finally {
      if (mut) { try { fs.rmSync(mut.file, { force: true }) } catch { /* 临时根由 tmp-store 收尾 */ } }
    }
  }

  console.log('\n[6] 等效改写不得误伤')
  const equivalents = [
    { name: '预算判断改成同义写法', from: 'while (steps < maxSteps) {', to: 'while (maxSteps > steps) {' },
    { name: 'finish 常量改成字面量', from: "const FINISH = 'finish';", to: "const FINISH = ['finish'][0];" },
    { name: '口径判断换成同义写法', from: "dec.frac !== '' || dec.grouped || dec.int.length >= 2", to: 'dec.int.length >= 2 || dec.frac !== "" || dec.grouped' },
    { name: '数值相等换成元组比较', from: 'a.negative === b.negative && a.int === b.int && a.frac === b.frac', to: '[a.negative, a.int, a.frac].join("|") === [b.negative, b.int, b.frac].join("|")' },
  ]
  for (const m of equivalents) {
    let mut = null
    try {
      mut = withMutation(m.from, m.to)
      const bad = await scenarios['正常完成：两步工具 + finish，数字都带步骤引用'](mut.module)
      const shape = rulerParseShape(mut.module)
      const base = rulerBaseline(mut.module)
      const edge = rulerAuditBoundary(mut.module)
      const text = rulerTextEquivalents(mut.module)
      const all = [...bad, ...shape, ...base, ...edge, ...text]
      assert(all.length === 0, `方向② 等效改写「${m.name}」不该让任何判据变红（实际 ${all.join('；')}）`)
      if (all.length === 0) console.log(`  ✓ 等效改写「${m.name}」不误伤`)
    } catch (e) {
      assert(false, `等效改写「${m.name}」没做成：${e.message}`)
    } finally {
      if (mut) { try { fs.rmSync(mut.file, { force: true }) } catch { /* 同上 */ } }
    }
  }

  console.log('\n[7] 正文等效改写：空白 / 全角空格 / 中文标点动一下，结论必须一字不动')
  const textBad = rulerTextEquivalents(impl)
  assert(textBad.length === 0, textBad.length === 0 ? '七种写法两向（该绿的绿、该抓的抓）结论一致' : `正文等效改写被判红：${textBad.join('；')}`)
  if (textBad.length === 0) console.log('  ✓ 同一句合法引用换空白/全角/去句号照样通过；无证据数字换个写法照样被抓')

  console.log('\n[8] 行尾归一化的牙齿：源码锚点单入口 + 跨行锚点在模拟 CRLF 工作树上仍成立')
  {
    const own = normalizeEol(fs.readFileSync(__filename, 'utf8')).split('\n')
    /* 计数判据：本文件里"直接 readFileSync 一份 **.js 源码**当锚点"的行只能有两个——
     * readSource 与 readRawSource 自己。多于两个就说明有人绕开了单入口，
     * 在新克隆的整树 CRLF 工作树上，那处裸读取会让跨行锚点静默落空。 */
    const srcReads = own.map((line, i) => ({ n: i + 1, line })).filter(({ line }) => /readFileSync\(/.test(line) && (/SOURCE_FILE/.test(line) || /\.js['"]/.test(line)))
    assert(srcReads.length === 2, `lib 源码读取只许集中在 readSource / readRawSource 两个入口，实际 ${srcReads.length} 处：第 ${srcReads.map((x) => x.n).join(', ')} 行`)
    assert(/normalizeEol\(fs\.readFileSync\(SOURCE_FILE/.test(srcReads[0].line), `readSource 必须在**读取处**归一化行尾，实际 ${srcReads[0].line.trim()}`)
    assert(/^ *return fs\.readFileSync\(SOURCE_FILE, 'utf8'\) *$/.test(srcReads[1].line), `readRawSource 是"原文"那一侧的尺子，自己不许归一化，实际 ${srcReads[1].line.trim()}`)
    assert(/^ *const SOURCE = readSource\(\) *$/m.test(own.join('\n')), 'SOURCE 必须由 readSource 产出（直接读原文＝跨行锚点在 CRLF 工作树上静默落空）')
    /* 行为判据：跨行锚点从**真实源码现取**（取本门禁真在用的一条变异锚点所在行 + 下一行），
     * 再把当前源码逐行换成 CRLF 模拟新克隆的整树工作树：原文必须落空、同一条归一化路径
     * 必须命中。这样本机是 LF 也跑得到，不靠"恰好碰上 CRLF 机器"才算数。 */
    const lines = SOURCE.split('\n')
    const usedAnchor = mutations.map((m) => m.from).find((f) => !f.includes('\n') && SOURCE.includes(f))
    const anchorIdx = usedAnchor === undefined ? -1 : lines.findIndex((l) => l.includes(usedAnchor))
    assert(anchorIdx > -1 && anchorIdx + 2 <= lines.length, '现取跨行探针失败：本门禁的变异锚点应能在源码里定位到整行')
    if (anchorIdx > -1) {
      const crossAnchor = lines.slice(anchorIdx, anchorIdx + 2).join('\n')
      const crlf = normalizeEol(readRawSource()).replace(/\n/g, '\r\n')
      assert(crlf.includes('\r\n'), '模拟整树 CRLF 工作树这一步必须真的产出 CRLF 文本，否则下面两条在测空气')
      assert(!crlf.includes(crossAnchor), '整树 CRLF 下跨行锚点必须"原文落空"（不落空＝这条判据只是在测自己）')
      assert(normalizeEol(crlf).includes(crossAnchor), '同一份 CRLF 文本经 normalizeEol 必须命中（归一化确实在救锚点，不是装饰）')
      assert(SOURCE.includes(crossAnchor), '当前 SOURCE（readSource 的产出）必须命中跨行锚点')
    }
    if (failures === 0) console.log('  ✓ 源码锚点单入口 + 归一化在模拟 CRLF 工作树上确实救回跨行锚点')
  }

  /* 反空转：这一轮若一条比较都没发生，等于什么都没验。下限按"实测量级的六成"取——
   * 旧版 19 条时定 12，EX-05 之后实测 35 条，同比例换成 21（不是拿当轮数字凑一个刚过的阈值）；
   * T-128 泛化补了 [8] 九条归一化验据后，按同比例抬到 26。 */
  assert(performed >= 26, `本门禁只做了 ${performed} 条比较（<26 视为空转，判红）`)
  console.log(`\n${failures === 0 ? '✅' : '❌'} loop-check：${checks} 条判据，${failures} 条失败`)
  if (failures > 0) process.exit(1)
}

/* 跑挂＝判据没跑完：这是装配缺口，不是产品不符（C-040 三态，与 D5-T-165 同批对齐）。
 * 已经有真红时仍按红 exit 1；一条红都没有只是崩了 ⇒ exit 2＝本轮不作数。 */
main().catch(async (e) => {
  console.error(`loop-check 跑挂了：${e && e.stack ? e.stack : e}`)
  const { createEvidenceLedger, verdictLine } = require('./evidence-state')
  const ledger = createEvidenceLedger('loop-check')
  await ledger.record('顶层未捕获异常（这一轮判据没跑完）', e)
  console.error(verdictLine('loop-check', checks, failures, ledger))
  process.exit(failures > 0 ? 1 : 2)
})
