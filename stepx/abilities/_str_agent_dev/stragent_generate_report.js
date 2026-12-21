/* DEV stand-in for str-agent 插件的 `stragent_generate_report` 能力。
 *
 * 真实实现在 str-agent 仓（com.stragent；现形态为 JVM 插件库 + 无头 MCP 桥进程）。
 * 本文件是宿主侧 DEV 替身：让**没有插件进程、也没有模型 Key** 的机器上，
 * 整条「选数据 → 选智能体 → 智能体自己调用能力 → 出中文报告」的链路也能真实跑通。
 *
 * 口径纪律：
 *   - 方法名与真实插件**完全一致**（stragent_generate_report）：真身可达时宿主按
 *     「真身优先、替身兜底」自动切到真身，本替身只在真身缺席时兜底（见 host/registry.js）；
 *   - 默认是**规则替身，不做模型推理**：按预设顺序挑列、填参、调宿主能力，
 *     报告里的每个数字都来自真实的能力调用，结论只做事实陈述；
 *   - 只有用户**显式开启** `STEPX_MODEL_BACKEND=studio` 且应用私有会话存在时，
 *     才走 Step Studio 模型（agent-loop 的模型驱动循环）；任何一步不成立都回落
 *     规则替身，并在报告抬头写明原因——静默换执行体是不允许的；
 *   - 另一条模型通道（批 E-1）：用户**显式**把 `STEPX_REAL_MODEL_BACKEND` 写成
 *     real/on/1 时，同一个循环改由 OpenAI 兼容的真模型驱动（凭据只从环境变量读，
 *     见 lib/real-model.js）。两条通道**互不冒充**：真模型那条一旦显式开启，这一轮
 *     就不悄悄换成 Studio；开关写了但值认不出，按"没开"执行并把"读不出"写进抬头。
 *   - 调用失败如实进调用轨迹并写进报告，不拿猜测补。
 *
 * 能力调用通过 ctx.call 走**宿主同一条 /exec 通路**——所以智能体调的就是用户在
 * 能力目录里手动能调的那些能力，一条不多、一条不少。
 */
'use strict'

const { createHash } = require('node:crypto')
const { withCode } = require('../../lib/error-code')
const {
  runAgent,
  buildReportParts,
  pickAgentProfile,
  rememberAnalysis,
  normalizeBrief,
  composePrompt,
  resolveModelPreference,
  resolveStepBudget,
  detailStepBudget,
  collectFacts,
  deriveHighlights,
  deriveCharts,
  qualityDimensions,
  normalizeRoleOverride,
  validateRoleOverride,
  roleConstraintsFor,
  checkRoleConstraints,
  observedRoles,
  evidenceLines,
  buildSnapshot,
} = require('../../lib/agent-runtime')
const { loadPromptAsset } = require('../../lib/prompt-spec')
const { LOOP_PROTOCOL_VERSION, renderLoopProtocol, escapeInline } = require('../../lib/prompt-template')
const { runLoop } = require('../../lib/agent-loop')
const { createStudioRun, buildToolCatalog } = require('../../lib/model-studio')
/* T-FLOW-2：从 finish 轮的协议 JSON 里增量解出报告正文（纯状态机，见 lib/report-stream.js）。 */
const { createReportExtractor } = require('../../lib/report-stream')
/* 第二条模型通道（批 E-1）：真跑客户端不读文件、不接受 key 位，凭据只来自环境变量。 */
const {
  createRealModelRun,
  realModelSwitchState,
  REAL_MODEL_TRANSPORT,
  REAL_MODEL_ENV,
} = require('../../lib/real-model')
/* 通道选择与 /health 的 active 是同一个函数（批 E-4：断言在发生地定，不在读出端推）。 */
const { activeModelChannel } = require('../../lib/model-backend')
const { agentTools } = require('../../lib/runtime-shared')
/* 本轮模型用量按时间窗取（批 M-1 那一行的同源函数）。规则替身那一支在 `agent-runtime.js` 里算，
 * 模型那一支在这里算——两边都走同一个 `windowSummary`，报告抬头那句「本轮模型」才只有一个定义。
 * `usageStatus` 只为分开了"零次"与"台账没开"：关着时次数交回 null，不折成 0。 */
const { windowSummary, usageStatus } = require('../../lib/model-usage')

/* 摸底能力恒在工具白名单里：模型得先知道表长什么样，才谈得上选维度/指标。 */
const SCOUT_METHODS = ['insight_get_column_profile', 'insight_summarize_dataset']

/* 模型循环的硬上限。步数不是越多越好：每一步都是一次真实的宿主能力调用。 */
const MODEL_MAX_STEPS = 12

/* 能力自身时限（与 timeout 字段同值）与兜底预留：模型通道到点后若已没有
 * 足够余量跑规则替身，就如实报超时，而不是让宿主在 150 秒处硬切断、连一句
 * "为什么没有报告"都给不出。 */
const ABILITY_BUDGET_MS = 150_000
const FALLBACK_RESERVE_MS = 8_000

/**
 * 用户确认的列角色（P1-2）：三个可选参数原样交给运行时校验与使用。
 * 参数形状就是接口现有的顶层 metric / dimension / dateColumn（EX-06 第 2 步：
 * 按真实 inputSchema 说话，不自创一套 params.roles 对象让客户端跟着改）。
 */
function rolesFromParams(params) {
  return {
    metric: params.metric,
    dimension: params.dimension,
    secondDimension: params.secondDimension,
    dateColumn: params.dateColumn,
  }
}

function sha256Text(text) {
  return createHash('sha256').update(String(text)).digest('hex')
}

function shortReason(loop) {
  /* 步数耗尽的那条注记由 budgetAttribution 单独说（T-AGENT-5 ③），这里不重复搬一遍。 */
  const notes = (loop.qualityNotes || []).filter((n) => !String(n).startsWith('步数预算用满'))
  const fallback = loop.stopReason === 'steps-exhausted' ? '达到步数预算仍未收口' : ''
  return String(notes.slice(-1)[0] || fallback || loop.stopReason || '模型通道没有给出报告').slice(0, 300)
}

/** 步数耗尽时的归因片段：预算多少、用到第几步、最后一轮是什么形状（只讲形状，不搬正文）。 */
function budgetAttribution(loop, budget) {
  if (loop.stopReason !== 'steps-exhausted') return ''
  const shape = (loop.turnShape && loop.turnShape.lastTurnLabel) || '未知'
  return `（预算 ${budget} 步、用到第 ${loop.steps} 步仍未收口，最后一轮：${shape}）`
}

/**
 * 用户确认角色时的执行约束段（EX-06 第 4/5 步）。
 *
 * 为什么按「哪条能力的哪个参数」来写而不是一句"请用金额这一列"：模型填的是**参数**，
 * 它能核对的只有参数名；对应关系取自各能力自己声明的 inputSchema（经 roleConstraintsFor），
 * 于是提示词里的约束、宿主调用前的拦截、调用轨迹里记下的参数三者是同一份事实。
 * 列名是不可信数据，照提示词转义口径处理（escapeInline）。
 */
function renderRoleConstraint(known, describe, roleOverride) {
  const lines = []
  for (const method of known) {
    const items = roleConstraintsFor(describe(method), roleOverride)
    if (!items.length) continue
    lines.push(`- ${method}：${items.map((c) => `${c.param}=「${escapeInline(c.column, 120)}」`).join('、')}`)
  }
  if (!lines.length) {
    return '\n\n<role_constraint>本轮可用能力的声明里没有任何参数对应这些列角色，宿主没法把它填进统计调用。' +
      '用户确认的列角色仍会原样回显在结果里；报告正文必须写明"本轮没有能力按这一列算过"，不拿别的列顶替。</role_constraint>'
  }
  return '\n\n<role_constraint>用户确认的列角色由宿主在真正调用前逐参数核对。下面每行是「能力：参数=必须使用的列名」，列名逐字照抄（不同义替换、不删空格标点）：\n' +
    `${lines.join('\n')}\n` +
    '把上表点名的参数缺省掉、或填成别的列，这次调用会在打到能力之前被拒绝执行并回一条错误说明；' +
    '请按错误说明把该参数改回确认的列名后重发同一调用。若确认列确实不适合这个统计口径，如实写进报告并 finish，不要换一列冒充用户的选择。' +
    '上表没有出现的参数不受此约束。</role_constraint>'
}

module.exports = {
  method: 'stragent_generate_report',
  displayName: '智能体·分析报告',
  surface: 'agent',
  description:
    '智能体生成分析报告：选定数据集、智能体档案与分析设定后，智能体自主完成一次分析——选定要调用的宿主分析能力（列画像、分组聚合、趋势分析、交叉分析、异常扫描等）、把参数填好、最后汇总成一份中文报告，并附上每一步的调用轨迹——用户不必手动逐条触发能力。默认由宿主内置的规则替身执行（按预设顺序调用、无模型推理）；若用户显式开启 Step Studio 模型后端（STEPX_MODEL_BACKEND=studio 且应用内已登录），改由模型驱动同一个能力循环，未就绪/失败时如实回落规则替身并在报告抬头写明原因；若用户显式开启真模型通道（STEPX_REAL_MODEL_BACKEND=real/on/1，且 STEPX_REAL_MODEL_KEY 等凭据只从环境变量注入），同一个能力循环改由 OpenAI 兼容的真模型驱动——两条模型通道互不冒充，显式开启的那条不会在跑不到时悄悄换成另一条，开关值认不出时按未开启执行并在抬头写明「读不出开关状态」不等于「已确认关闭」。参数 datasetId 表示要分析的数据集编号（insight_import_table 返回），必填；参数 agentId 表示智能体档案编号（插件清单 agents 段声明，如 data_analyst / trend_analyst / anomaly_hunter / quality_inspector），缺省取清单里的第一个档案；参数 metric / dimension / secondDimension / dateColumn 表示**用户确认的**指标列 / 维度列 / 第二维度列 / 时间列（可选，覆盖自动挑选；传了就必须是数据集里真实存在且类型匹配的列，否则本次分析直接失败并点名，不会静默忽略）；参数 industry 表示数据所属行业（通用/金融/医疗/零售/制造/教育），决定分析视角与关注点；参数 reportType 表示报告种类（总结报告/会议报告/周报/专项分析报告），决定报告结构与重点；参数 detail 表示报告详尽程度（简要/标准/详尽），控制内容深度与篇幅；参数 goal 表示分析目标（自然语言一句话），缺省时按该智能体的常规流程分析。宿主按 industry/reportType/detail 生成一份**提示词**交给智能体执行，并随结果回传，便于核对「我选的」与「交给智能体的」是否同一件事。返回 {agentId, agentName, datasetId, datasetName, goal, brief, prompt, promptSpec, report, reportHeader, reportBody, highlights, steps, calls, failed, degraded, engine, generatedAt}：brief 为三个设定的回显（{industry, reportType, detail}）；prompt 为按设定生成的提示词全文（正文来自版本化资产 prompts/stragent-report.prompty）；promptSpec 为提示词指纹（{id, version, format, template, sha256, renderedSha256}）；report 为中文报告全文（含分析设定、分节与调用轨迹）；reportHeader 为报告抬头（执行口径元信息，report 的前半段）；reportBody 为报告正文（结论与证据，report 的后半段）；highlights 为结论要点卡（数组，每项 {title, detail, tone}，只从本轮已算出的能力返回提炼，没算到的主题不出现）；roles 为实际使用的列角色（{metric, dimension, secondDimension, dateColumn}），rolesSource 为 auto（自动挑选）/ user（用户确认）；quality 为质量四维三态（[{key, label, status, detail}]，status 取 pass / gap / unchecked——没有证据的维度一律 unchecked，不冒充通过）；charts 为报告内嵌图数据（[{id, title, kind, labelColumn, valueColumn, points:[{label, value, display, share?}]}]，只从已算出的事实取点，最多两张；趋势能力没有月度序列，所以不画折线）；steps 为逐步调用轨迹，每步含 method/label/ok/ms/detail/error；calls 为调用步数、failed 为失败步数、degraded 表示有步骤失败（报告只写已算出的部分）；engine 为执行体说明（transport=local 规则替身 / studio 模型 / openai_compatible 真模型；回落时含 fallbackReason 与原因说明）；走模型时另含 loop（{stopReason, auditStatus, steps, maxSteps, repairs, qualityNotes, trace, turnShape}）——stopReason 说明循环怎么停的、auditStatus 说明数字溯源审计过没过、maxSteps 是这一轮**实际生效**的步数预算（宿主按详尽程度分档：简要 8 / 标准 10 / 详尽 12，档案声明的 maxSteps 只能在档位之下再收窄、从不放宽），turnShape 是**回合形状回痕**（{steps, maxSteps, toolCalls, failedCalls, repairs, lastTurn, lastTurnLabel}，不含正文，用于给 steps-exhausted 归因），四者不混为一个值。工具面口径：档案的 `tools` 是唯一权威（规则替身按它逐条调用、模型路径按它建工具目录），清单里的 `focus` 只是老档案的兼容位与派生展示字段。',
  keywords: ['报告', '分析报告', '智能体', '生成报告', '总结', '自动分析'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 要分析的数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
      agentId: {
        type: 'string',
        description:
          '作用: 智能体档案编号（插件清单 agents 段声明的 id）。缺省处理: 未传时取清单里的第一个档案。例值: trend_analyst',
      },
      metric: {
        type: 'string',
        title: '指标列',
        description:
          '作用: 用户确认的指标列名（数值列），覆盖自动挑选；传了就必须是数据集里真实存在的数值列，否则本次分析直接失败并点名。缺省处理: 未传时按列画像自动挑样本最多的数值列。例值: 销售额',
      },
      dimension: {
        type: 'string',
        title: '维度列',
        description:
          '作用: 用户确认的维度列名（文本列），覆盖自动挑选；传了就必须真实存在且为文本列。缺省处理: 未传时按列画像自动挑基数合适的文本列。例值: 门店',
      },
      secondDimension: {
        type: 'string',
        title: '第二维度列',
        description:
          '作用: 用户确认的第二维度列名（交叉分析用的第二列，文本列），覆盖自动挑选；传了就必须真实存在且为文本列。缺省处理: 未传时按列画像自动挑另一列基数合适的文本列，挑不到就不做二维交叉。例值: 品类',
      },
      dateColumn: {
        type: 'string',
        title: '时间列',
        description:
          '作用: 用户确认的时间列名（文本列），覆盖自动挑选；传了就必须真实存在且为文本列。缺省处理: 未传时按列名自动识别月份列。例值: 月份',
      },
      industry: {
        type: 'string',
        title: '数据所属行业',
        enum: ['通用', '金融', '医疗', '零售', '制造', '教育'],
        default: '通用',
        description:
          '作用: 数据所属行业，决定分析视角与关注点（金融看波动与集中度、医疗看质量与口径、零售看结构与贡献等）。缺省处理: 未传时用「通用」，不预设行业视角。例值: 零售',
      },
      reportType: {
        type: 'string',
        title: '报告种类',
        enum: ['总结报告', '会议报告', '周报', '专项分析报告'],
        default: '总结报告',
        description:
          '作用: 报告种类，决定报告结构与重点（总结报告要点收束、会议报告条目化可念、周报本期/风险/下周关注、专项分析报告背景/事实/核查建议）。缺省处理: 未传时用「总结报告」。例值: 周报',
      },
      detail: {
        type: 'string',
        title: '详尽程度',
        enum: ['简要', '标准', '详尽'],
        default: '标准',
        description:
          '作用: 报告详尽程度，控制内容深度与篇幅（简要每节最多 4 条/3 个数据小节，标准 8 条/6 节，详尽完整展开并附调用参数）。缺省处理: 未传时用「标准」。例值: 详尽',
      },
      goal: {
        type: 'string',
        description: '作用: 分析目标，一句话自然语言（会写进报告开头，并参与选择分析步骤）。缺省处理: 未传时按智能体常规流程分析。例值: 看看哪个门店最近卖得最好',
      },
      sessionId: {
        type: 'string',
        description: '作用: 会话编号（客户端创建的分析会话）。缺省处理: 可选，未传时不记录到会话。传了会把本次分析的用户目标与报告摘要写入对应会话。例值: sess_a1b2c3d4e5f6',
      },
    },
    required: ['datasetId'],
  },
  /* 150 秒 = 模型通道总时限 135 秒（到点会打断正在进行的回合）+ 规则替身兜底的余量。
   * 宿主按这个值判超时；配小了会让"模型慢"变成"连兜底都没跑就被判超时"。 */
  timeout: 150,
  execType: 'LOCAL',
  async exec(params, ctx) {
    if (!ctx || typeof ctx.call !== 'function') {
      throw new Error('智能体能力缺少宿主调用桥（ctx.call）：没有它就没法自主调用宿主能力')
    }
    const profile = pickAgentProfile(ctx.agents, params.agentId)
    const promptAsset = loadPromptAsset()
    const brief = normalizeBrief({
      industry: params.industry,
      reportType: params.reportType,
      detail: params.detail,
    })
    const describe = (method) => (typeof ctx.describe === 'function' ? ctx.describe(method) : null)
    const transport = (ctx && ctx.transport) || 'local'

    /* 模型后端默认关，两条通道都是。`createStudioRun` / `createRealModelRun` 都不抛：
     * 未登录 / 未配置 / 缺凭据都是**产品状态**，这里据此回落规则替身，
     * 并把原因写进报告抬头（不静默换执行体）。
     *
     * 优先位（批 E-1 定的口径）：真模型通道要用户**显式**把 `STEPX_REAL_MODEL_BACKEND` 写成
     * real/on/1 才参与；而它一旦显式开启，这一轮就**不再悄悄换成 Studio**——那等于把
     * "你要的那条路没通"说成"我替你走了另一条路"。Studio 那条的开关与行为逐字不变。
     * 开关写了但不认值（`invalid`）时按"没开"处理，但这句话必须进抬头：把"读不出"说成
     * "确认关闭"是 EX-13 第 4 步钉过的那条 unknown 冒充 rule，换这把开关也一样不许。 */
    const startedAt = Date.now()
    const switchState = realModelSwitchState(process.env)
    /* 选哪条通道**只从 lib 一处取**（批 E-4）：`/health.modelBackend.active` 说的也是这个函数，
     * 所以"开跑前提示面说会走谁"与"这一轮真走了谁"不可能各说各话。switchState 仍单独读一次，
     * 是为了把 invalid 那句写进抬头——那是**说法**，不是**选择**。 */
    const channel =
      activeModelChannel(process.env) === 'real'
        ? {
            kind: 'real',
            transport: REAL_MODEL_TRANSPORT,
            backend: 'model',
            run: createRealModelRun({ env: process.env, describe, persona: true }),
            phrase: {
              idle: '真模型通道未就绪',
              deadline: '真模型通道占满了本次调用时限',
              noReport: '真模型通道未能产出报告',
              hint: '或检查环境变量里的真模型凭据与网络',
              fallbackHint: '已按规则替身回落；这条通道的凭据只从环境变量读取，不落盘、不回显。',
            },
          }
        : {
            kind: 'studio',
            transport: 'studio',
            backend: 'studio',
            run: createStudioRun({ env: process.env, describe, persona: true }),
            phrase: {
              idle: 'Step Studio 通道未就绪',
              deadline: 'Step Studio 占满了本次调用时限',
              noReport: 'Step Studio 模型通道未能产出报告',
              hint: '或检查应用内登录态与网络',
              fallbackHint: '已按规则替身回落。',
            },
          }
    const active = channel.run.mode === channel.kind
    const switchNote =
      switchState.state === 'invalid'
        ? `${REAL_MODEL_ENV.backend} 写了但值不被识别（只认 real / on / 1），真模型通道这一轮没开——这是「读不出开关状态」，不等于「已确认关闭」`
        : ''

    if (!active || !channel.run.ready) {
      /* 三分说法，互不冒充：①模型通道开着但没就绪 ②开关状态**读不出来** ③确认关闭。
       * 第二种以前落到空串——报告于是只说"规则替身"，把"我不知道开关是什么"说成了
       * "你把它关掉了"（EX-13 第 4 步钉的正是这条 unknown 冒充 rule）。
       * note 由宿主打进报告抬头（buildReportParts 的「执行说明：」那一行），
       * 界面、归档、分享都从同一份正文取，所以这一句一旦写对，三个出口一起对。
       * 这里**不写 fallbackReason**：根本没有发生过模型尝试，写了就是把"读不出"
       * 又冒充成"试过并回落了"——studio-check 那条"关闭时不该带回落原因"仍然成立。 */
      /* Studio 那两支（configProblem / 确认关闭 ⇒ 空串）与改动前逐字等价；
       * 真模型这一支多一道兜底：开关明明写了 real，通道却没建立起来（mode 读数不是 real）
       * 时不许落到空串——空串在抬头里就是"什么都没发生"，而那正是没发生过的事的反面。 */
      const unresolved =
        channel.kind === 'studio'
          ? channel.run.configProblem
            ? `模型后端配置读不出（${channel.run.configProblem}），这一轮按规则替身执行——这是「读不出开关状态」，不等于「已确认关闭」`
            : switchNote
          : switchNote || `真模型通道没建立起来（模式读数 ${channel.run.mode || '未知'}），这一轮按规则替身执行`
      const note = active
        ? `${channel.run.message || channel.phrase.idle}（本次按规则替身执行）`
        : unresolved
      const result = await runAgent({
        profile,
        datasetId: params.datasetId,
        goal: params.goal,
        brief,
        roles: rolesFromParams(params),
        call: (method, callParams) => ctx.call(method, callParams),
        describe,
        engine: { transport, backend: 'rule', ...(note ? { note } : {}) },
        promptAsset,
      })
      result.engine = { transport, backend: 'rule', ...(note ? { note } : {}) }
      if (active) {
        /* 回落原因的**归属**跟着通道走：Studio 那条的 slug 逐字不变（studio-check 与界面
         * 的中文映射钉的就是它），真模型那条加 `real-` 前缀。同一个 `needs_login` 在两条
         * 通道上缺的不是同一样东西（应用内登录态 / 环境变量里的凭据）——共用一个 slug
         * 就等于让界面替真模型说"未登录 Step Studio"。 */
        result.engine.fallbackReason =
          channel.kind === 'studio' ? channel.run.reason : `real-${channel.run.reason}`
        result.engine.modelAttempt = null
      }
      stashAnalysis(params.datasetId, profile.id, result)
      return result
    }

    const result = await runModelReport({
      params,
      ctx,
      profile,
      brief,
      promptAsset,
      describe,
      channel,
      switchNote,
      startedAt,
    })
    stashAnalysis(params.datasetId, profile.id, result)
    return result
  },
}

/**
 * 把这一轮记进进程内缓存，同时把**内部快照**从交出去的那份结果里拿掉（EX-07 第 3 步）。
 *
 * 快照里是完整证据行 + 本轮 facts，比界面要渲染的那份大得多；把它留在结果 JSON 里，
 * 等于让每一次报告都把自家底牌推过引擎通道、进界面状态、可能跟着进日志与归档。
 * 所以缓存留 snapshot、结果删 snapshot——两个动作必须同处一地、同一时刻做，
 * 否则要么漏进缓存（追问就没东西可答），要么漏在结果里（上线泄漏内部结构）。
 * 引擎重启后缓存没了 ⇒ 追问退回重跑路径（D3-D-035 同一口径），不影响这一份结果。
 */
function stashAnalysis(datasetId, agentId, result) {
  const snapshot = result && result.snapshot ? result.snapshot : null
  if (snapshot && typeof result === 'object') delete result.snapshot
  rememberAnalysis(datasetId, agentId, result, snapshot)
  return result
}

/**
 * 模型驱动的一次分析：工具目录 → 提示词 → agent-loop（模型自己调能力）→ 报告。
 * 模型通道没产出报告时，**在同一个能力调用内**回落规则替身（还有余量时才这么做）。
 *
 * `channel` 是 exec 那一层选定的**唯一**模型通道（studio 或真跑），本函数不再自己挑：
 * 两条通道的差异只留在 `channel.transport` / `channel.backend` / `channel.run.*` /
 * `channel.phrase.*` 这几处取值上，循环、审计、轨迹、回落一律同一套代码。
 * 换句话说，接进真模型通道**没有**新增第二条执行路径——加的是"哪条通道进这个循环"。
 */
async function runModelReport({ params, ctx, profile, brief, promptAsset, describe, channel, switchNote, startedAt }) {
  /* 流式正文（T-FLOW-2）：服务器只在 /exec/stream 上传 onReportDelta；/exec 不带，
   * 于是这里的 sink 为空、请求形状与批 I 之前逐字一致。只有真模型通道会真的逐 token
   * 回调（Studio 通道的 chat 不看这个选项）。 */
  const reportSink = typeof ctx.onReportDelta === 'function' ? ctx.onReportDelta : null
  const reportStream = reportSink ? createReportExtractor() : null
  const onDelta = reportStream
    ? (delta, meta) => {
        /* 每轮开头清一次：上一轮（尤其是修复轮）里的 report 字样不能漏到这一轮。 */
        if (meta && meta.first) reportStream.reset()
        const added = reportStream.feed(delta)
        if (added) reportSink(added)
      }
    : undefined
  /* 工具白名单只认档案声明的 tools（focus 降级为派生展示字段，D3-D-047）。
   * 两者都没声明时退成「只摸底」——摸底项恒在白名单里，行为与改动前逐字一致。 */
  const tools = agentTools(profile)
  const wanted = [...new Set([...SCOUT_METHODS, ...tools])]
  /* 只把能力面上真实存在的 method 交给模型：目录里列了清单外的名字，
   * 等于诱导模型去调一个必然 unknown_method 的工具。 */
  const known = wanted.filter((method) => describe(method))
  if (!known.length) {
    /* 能力面空着还走模型循环，只会让模型 finish 一份没有证据的报告。 */
    return fallbackReport({
      params, ctx, profile, brief, promptAsset, describe,
      engine: {
        transport: (ctx && ctx.transport) || 'local',
        backend: 'rule',
        note: '当前能力面里没有可调用的分析能力（describe 查不到工具声明），本次按规则替身执行。',
        fallbackReason: 'no_tools',
        modelAttempt: null,
      },
      loop: null,
    })
  }
  const catalog = await buildToolCatalog(known, describe)
  const protocolText = renderLoopProtocol(catalog)

  /* 用户确认的列角色（EX-06）：规范化与校验只有一套口径（agent-runtime），模型路径从这里
   * 开始也照它说话。形状仍是接口现有的顶层 metric / dimension / dateColumn，不动成 params.roles。 */
  const roleOverride = normalizeRoleOverride(rolesFromParams(params))
  const confirmedRoles = Object.keys(roleOverride)
  /* 预检是否会发生，在拼提示词之前就要定下来：它决定模型看到的步骤序号从几开始算。 */
  const rolePreCheck = confirmedRoles.length && Boolean(describe('insight_get_column_profile'))

  const capabilities = known.map((method) => ({
    method,
    displayName: (describe(method) || {}).displayName || '',
  }))
  let prompt = composePrompt({
    profile,
    datasetId: params.datasetId,
    datasetName: '',
    goal: params.goal,
    brief,
    /* 已确认的角色在这一刻就是**已知事实**，不再是"待判定"；未确认的留 null，
     * 由模型从列画像判断（EX-06 第 4 步：只让模型选没确认的那几格）。 */
    roles: { metric: null, dimension: null, secondDimension: null, dateColumn: null, ...roleOverride },
    roleOverride,
    capabilities,
    promptAsset,
  })
  /* 列角色要由模型先摸出来（规则替身才在进循环前自己算）。
   * 这段是**执行指引**，不是报告口径；报告口径仍只来自版本化资产。
   * 用户确认过的角色不归模型摸，指引就跟着换成"没确认的那几格才归你判断"。 */
  prompt += confirmedRoles.length
    ? '\n\n<execution_hint>用户确认的列角色已由宿主判定并在真正调用前核对（见下面的 role_constraint），这几格不要自行换列；其余角色由你判断——先调用 insight_get_column_profile 取得列画像（可用时再调用 insight_summarize_dataset 了解数据规模），再决定它们。' +
      /* 步骤序号只有一套：宿主的列角色预检也进调用轨迹，所以它占第 1 步，模型的动作从第 2 步起。
       * 不写清这句，模型写的〔步骤 n〕与用户看到的第 n 步会错开一格（审计按同一序号核对）。 */
      (rolePreCheck
        ? '宿主已先行取过一次列画像，它占调用轨迹的第 1 步，你的第一次调用是第 2 步——正文里的〔步骤 n〕按这个序号标注。'
        : '') +
      '每一轮只发一个调用块；所有统计口径以工具结果为准。</execution_hint>'
    : '\n\n<execution_hint>列角色尚未判定：第一个动作先调用 insight_get_column_profile 取得列画像（可用时再调用 insight_summarize_dataset 了解数据规模），再决定维度、指标与其余调用。每一轮只发一个调用块；所有统计口径以工具结果为准。</execution_hint>'
  if (confirmedRoles.length) prompt += renderRoleConstraint(known, describe, roleOverride)
  const promptSpec = { ...promptAsset.spec, renderedSha256: sha256Text(prompt) }

  const steps = []
  const facts = {}
  /* 快照的证据位（EX-07 第 4 步）：模型路径的报告正文不分节，追问若回头去找
   * 「列画像」这类小节名，永远找不到——但**这一轮确实调过、结果确实在宿主手里**。
   * 证据按调用逐笔记下（含宿主预检那一笔），与报告小节同一把 summarizer 格式化。 */
  const evidence = []
  let datasetName = ''
  const invoke = async (method, callParams, initiatedBy = 'model') => {
    const startedAt = Date.now()
    const decl = describe(method)
    const label = (decl && decl.displayName) || method
    /* 用户确认的列角色在模型路径同样要成立（EX-06 第 5 步）：偏离在 **ctx.call 之前**拦下，
     * 一次都不让"换列"的调用打到能力上；拦下的这一笔照样进调用轨迹（params 就是模型交出来的
     * 原参数），并把人话回给模型让它改回来。既不当橡皮图章偷偷改参，也不静默放行。
     * 拦截只认能力自己声明的参数（roleConstraintsFor），没声明就谈不上约束——
     * 也不会因为模型偏离去扩工具白名单（EX-06 第 7 步）。 */
    const constraints = roleConstraintsFor(decl, roleOverride)
    if (constraints.length) {
      const verdict = checkRoleConstraints(constraints, callParams)
      if (!verdict.ok) {
        const refusal =
          `拒绝执行（用户确认的列角色）：${verdict.problems.join('；')}。` +
          '这一列是用户在界面上确认的，宿主按参数名逐字核对，缺参数与换列都不放行；' +
          '请保持其余参数不变、把点名的参数改回确认的列名后重发同一调用，或如实写进报告并 finish。'
        steps.push({
          index: steps.length + 1,
          method,
          label,
          ok: false,
          ms: 0,
          detail: '',
          error: refusal,
          params: callParams,
          rejected: 'role_conflict',
          initiatedBy,
        })
        return { ok: false, error: refusal, rejected: 'role_conflict' }
      }
    }
    let outcome
    try {
      outcome = await ctx.call(method, callParams)
    } catch (e) {
      outcome = { ok: false, error: e && e.message ? e.message : String(e) }
    }
    const ok = Boolean(outcome && outcome.ok)
    if (ok) {
      /* 模型路径也留一份结构化事实（P2-3）：要点卡、质量三态与图数据都从
       * **模型自己调出来的返回**派生，不从正文里二次抽取——正文是模型写的，
       * 事实是宿主手里的，两者同源不同工。
       * 传 previous（EX-07 第 1 步 / D5-T-118）：模型常先取全表画像、再对某一列窄查一次，
       * 只留最后一次会让列画像从"50 列"塌成"1 列"，覆盖面与质量维度跟着失真。 */
      facts[method] = collectFacts(method, outcome.result, facts[method])
      evidence.push({
        method,
        label,
        title: label,
        params: callParams,
        lines: evidenceLines(method, outcome.result, callParams),
      })
    }
    if (ok && method === 'insight_summarize_dataset' && outcome.result && outcome.result.name) {
      datasetName = String(outcome.result.name)
    }
    let detail = ''
    if (ok) {
      try {
        detail = `结果 ${JSON.stringify(outcome.result === undefined ? outcome : outcome.result).length} 字`
      } catch {
        detail = '结果已交回模型'
      }
    }
    steps.push({
      index: steps.length + 1,
      method,
      label,
      ok,
      ms: Date.now() - startedAt,
      detail,
      error: ok ? '' : String((outcome && outcome.error) || '未知失败'),
      params: callParams,
      initiatedBy,
    })
    return outcome
  }

  /* 确认过的列先由宿主拿列画像把一次关（EX-06 第 3 步）。inputSchema 承诺的是
   * 「传了就必须真实存在且类型匹配，否则本次分析直接失败并点名」，规则路径一直守这条，
   * 模型路径此前根本不读这三个参数——于是用户选的列被换成另一列，抬头与提示词却照写他那一列。
   * 把关要**在烧模型预算之前**：非法列当场点名（validateRoleOverride 抛错，与规则路径同一句），
   * 而不是等模型轮空转到步数耗尽、回落时才露出来。这次预检走同一条 invoke，
   * 所以它进调用轨迹、标 initiatedBy=host，不藏成一次看不见的额外调用。 */
  let roleCheck = { verified: false, note: '' }
  let preCheckFinding = null
  if (confirmedRoles.length) {
    if (!rolePreCheck) {
      roleCheck = { verified: false, note: '能力面上没有 insight_get_column_profile：用户确认的列没做存在性与类型校验，只按参数名强制核对' }
    } else {
      const checked = await invoke('insight_get_column_profile', { datasetId: params.datasetId }, 'host')
      preCheckFinding = {
        tool: 'insight_get_column_profile',
        args: { datasetId: params.datasetId },
        result: checked && checked.result !== undefined ? checked.result : checked,
        ok: Boolean(checked && checked.ok),
      }
      if (checked && checked.ok) {
        validateRoleOverride(roleOverride, (checked.result && checked.result.items) || [])
        roleCheck = { verified: true, note: '' }
      } else {
        roleCheck = {
          verified: false,
          note: `列画像预检没成功（${String((checked && checked.error) || '未知失败').slice(0, 120)}）：用户确认的列没做存在性与类型校验，只按参数名强制核对`,
        }
      }
    }
  }

  /* 档案的自述字段在这一刻才真的生效（D3-D-047）：
   *   systemPrompt → 作为 system 消息进循环（agent-loop 的 transcript 头一条）
   *   maxSteps     → 步数预算，**只能收窄宿主上限**；宿主上限本身按详尽程度分档
   *                  （D3-D-052：简要 8 / 标准 10 / 详尽 12），裁决只走
   *                  agent-runtime 的 detailStepBudget + resolveStepBudget，这里不另抄判据
   *   model        → **偏好**：档案写了就用它覆盖通道缺省，没写沿用通道值
   * 三者都缺省时，本段与改动前逐字等价。 */
  const usedModel = resolveModelPreference(profile, channel.run.model)
  const hostBudget = detailStepBudget(brief.detail)
  const budget = resolveStepBudget(profile, hostBudget)
  const loop = await runLoop({
    chat: channel.run.chat,
    call: invoke,
    describe,
    tools: catalog,
    systemPrompt: profile.systemPrompt || '',
    prompt,
    model: usedModel,
    maxSteps: budget,
    auditEnabled: true,
    /* 预检那一步也在调用轨迹里（第 1 步），所以它同时进证据位：正文的〔步骤 n〕、
     * 用户看的轨迹序号、审计核对的序号，三者必须是同一套数。 */
    seedFindings: preCheckFinding ? [preCheckFinding] : [],
    ...(onDelta ? { onDelta } : {}),
  })
  /* 结果里的列角色必须说得出"哪一次调用真的用了它"（EX-06 第 6 步）：从**真实调用轨迹**
   * 回读，用户确认的那几格原样覆盖（它们已被强制），模型自选的那几格取第一次成功调用
   * 用掉的列。同一角色本轮换过好几列时不藏——如实留一条说明，roles 只认第一次那一列。 */
  const observed = observedRoles(steps, roleOverride)
  const roles = observed.roles
  const rolesSource = confirmedRoles.length ? 'user' : 'auto'
  if (roleCheck.note) loop.qualityNotes.push(roleCheck.note)
  for (const note of observed.unused) loop.qualityNotes.push(note)
  for (const note of observed.multi) {
    loop.qualityNotes.push(`列角色回读：${note}（roles 记第一次成功使用的那一列）`)
  }
  /* 抬头里的角色回显要跟"真的进了哪一次调用"对齐：确认过却一次都没用上的角色，
   * 光在 roles 里写着就成了产假"用户确认"——把这句同时写进执行说明（抬头看得见）。
   * 开关写了但不认值那句也走同一个位置（switchNote 在前）：抬头是执行口径的最后一道
   * 可见面，"这一轮走的是哪条通道、开关到底读不读得出"必须在抬头说清，不留在代码注释里。 */
  const engineNote = [switchNote, roleCheck.note, ...observed.unused].filter(Boolean).join('；')
  /* 失败步数按轨迹算，不按"模型那一侧"算：宿主预检失败与拦下来的冲突调用都在同一张
   * 轨迹上，只数 loop.failed 会把它们漏成"没发生过"。 */
  const failedSteps = steps.filter((step) => !step.ok).length

  const loopSummary = {
    stopReason: loop.stopReason,
    auditStatus: loop.auditStatus,
    steps: loop.steps,
    maxSteps: budget,
    repairs: loop.repairs,
    qualityNotes: loop.qualityNotes,
    trace: loop.trace,
    turnShape: loop.turnShape,
  }

  if (loop.report) {
    const engine = {
      transport: channel.transport,
      backend: channel.backend,
      model: usedModel,
      loopProtocolVersion: LOOP_PROTOCOL_VERSION,
      loopProtocolSha256: sha256Text(protocolText),
      ...(engineNote ? { note: engineNote } : {}),
    }
    /* 本轮模型用量（批 W-2）：窗口起点是这一次分析的开始（`startedAt`），不是进程启动、不是今天零点
     * ——与规则替身那一支 `agent-runtime.js:1820` 同一个口径、同一个函数。
     * 台账整块关着时把次数交回 null 而不是 0：这一支确实跑了模型，"没记到"不许折成"没跑"。 */
    const usageWindow = windowSummary({ fromMs: startedAt, toMs: Date.now() })
    const modelUsage = usageStatus().enabled === true
      ? usageWindow
      : { ...usageWindow, calls: null }
    const reportParts = buildReportParts({
      profile,
      datasetId: params.datasetId,
      goal: params.goal,
      datasetName,
      sections: [],
      steps,
      /* 抬头"没能完成的部分"只说**调用失败**；审计没过由正文里的警示块表达，
       * 两者混用会让"审计有警示"被读成"能力调用失败"。 */
      degraded: failedSteps > 0,
      engine,
      brief,
      prompt,
      promptSpec,
      dropped: 0,
      body: loop.report,
      roles,
      rolesSource,
      /* 本轮模型用量（批 W-2）：这一支以前不传 `modelUsage`，而 `modelUsageLine(undefined)`
       * 按"不猜"的规矩返回空串——于是**只有真走了模型的那一轮**，抬头里没有「本轮模型：」那一行。
       * 规则替身那一支有这一行（`agent-runtime.js:1821`），离线判据走的也正是那一支，所以这个
       * 缺口在离线全绿里藏住了；真机第一次真跑通模型（13 次调用）当场把它照出来（D5-T-248）。
       * 读者看到的形状是"这一行压根没写"，与"这一轮没调模型"在界面上长得一模一样。 */
      modelUsage,
    })
    /* 快照与结果共用一个时间戳：analysisId 里那个时间和 generatedAt 必须是同一刻，
     * 否则"这一轮"在诊断里对不上自己（buildSnapshot 会复用传进去的那个）。 */
    const generatedAt = new Date().toISOString()
    const snapshot = buildSnapshot({
      agentId: profile.id,
      agentName: profile.name,
      datasetId: params.datasetId,
      datasetName,
      goal: params.goal,
      brief,
      roles,
      rolesSource,
      engine,
      facts,
      evidence,
      sections: [{ title: '模型智能体报告', lines: String(loop.report).split('\n') }],
      calls: steps.length,
      failed: failedSteps,
      generatedAt,
    })
    return {
      agentId: profile.id,
      agentName: profile.name,
      datasetId: params.datasetId,
      datasetName,
      goal: params.goal || '',
      brief,
      prompt,
      promptSpec,
      /* 与抬头那一行同源（批 W-2）：JSON 里也要交出本轮用量，客户端显不显都不丢事实。 */
      modelUsage,
      report: reportParts.text,
      reportHeader: reportParts.header,
      reportBody: reportParts.body,
      /* 模型正文不是由宿主按小节拼的，但**它自己调出来的能力返回**在宿主手里：
       * 要点、质量三态与图数据都从这些事实派生（P2-3），不从正文里再抽一遍做二次总结。 */
      highlights: deriveHighlights(facts),
      quality: qualityDimensions(facts),
      charts: deriveCharts(facts),
      /* 模型路径以前不回显 roles：界面那格"列角色"对模型报告是空的，
       * 用户看不出自己选的列到底进没进统计调用。 */
      roles,
      rolesSource,
      sections: [{ title: '模型智能体报告', lines: String(loop.report).split('\n') }],
      steps,
      calls: steps.length,
      failed: failedSteps,
      degraded: failedSteps > 0 || loop.auditStatus === 'failed',
      stopReason: loop.stopReason,
      auditStatus: loop.auditStatus,
      qualityNotes: loop.qualityNotes,
      engine,
      loop: loopSummary,
      /* 交给 stashAnalysis 收进进程内缓存，同一次调用里就从结果里删掉——不上线（EX-07 第 3 步）。 */
      snapshot,
      generatedAt,
    }
  }

  /* 模型通道没产出报告（连不上/登录过期/协议不合规/步数耗尽/被取消）：
   * 回合已结束，剩余时限还够跑规则替身，就在同一次能力调用里回落并写明原因。
   * 两句话按通道取 phrase.*，Studio 那条取到的字符串与改动前**逐字相同**
   * （studio-check / agent-check 里钉的是整串精确匹配，改一个字就红——这里只把来源换成 channel）。 */
  if (Date.now() - startedAt > ABILITY_BUDGET_MS - FALLBACK_RESERVE_MS) {
    throw withCode(
      new Error(
        `${channel.phrase.deadline}（模型循环停在 ${loop.stopReason}：${shortReason(loop)}），` +
          '剩余时间不够规则替身兜底；请稍后重试，' + channel.phrase.hint,
      ),
      'timeout',
    )
  }
  /* 换列被拦下的那几笔不能因为回落就消失：规则替身自己会调一次聚合，模型被拒的调用混进它的
   * 轨迹会和审计的步骤编号错位，所以逐笔留在 modelAttempt.steps（不藏），同时把次数写进执行说明
   * （抬头看得见）——否则"用户确认的列被模型换掉过 N 次"会被回落抹成没发生过。 */
  const roleRefusals = steps.filter((step) => step.rejected === 'role_conflict').length
  const engine = {
    transport: 'local',
    backend: 'rule',
    note:
      `${channel.phrase.noReport}（${loop.stopReason}）${budgetAttribution(loop, budget)}：${shortReason(loop)}。` +
      (roleRefusals
        ? `模型有 ${roleRefusals} 次调用想换掉用户确认的列，逐笔拦下并留在回落前的调用轨迹（modelAttempt.steps）里。`
        : '') +
      channel.phrase.fallbackHint,
    fallbackReason: loop.stopReason,
    modelAttempt: {
      model: usedModel,
      stopReason: loop.stopReason,
      auditStatus: loop.auditStatus,
      qualityNotes: loop.qualityNotes,
      /* 这里原来挂的是 loop.steps——那是**模型回合数**（一个数字），字段名却叫 steps，
       * 谁按轨迹读都会读空（回落后再想看被拦的那几笔，看不到）。回合数改名 turns，
       * steps 交回落前的调用轨迹逐笔记录（含宿主预检与被拦下的换列调用）。 */
      turns: loop.steps,
      steps,
      maxSteps: budget,
      turnShape: loop.turnShape,
      ...(roleRefusals ? { roleRefusals } : {}),
    },
  }
  return fallbackReport({ params, ctx, profile, brief, promptAsset, describe, engine, loop: loopSummary })
}

/** 回落规则替身（模型路径与"能力面为空"共用同一条出口，保证回落形状一致）。 */
async function fallbackReport({ params, ctx, profile, brief, promptAsset, describe, engine, loop }) {
  const result = await runAgent({
    profile,
    datasetId: params.datasetId,
    goal: params.goal,
    brief,
    roles: rolesFromParams(params),
    call: (method, callParams) => ctx.call(method, callParams),
    describe,
    engine,
    promptAsset,
  })
  result.engine = engine
  if (loop) result.loop = loop
  return result
}
