/* DEV stand-in for str-agent 插件的 `stragent_ask_followup` 能力。
 *
 * 真实实现在 str-agent 仓（com.stragent；现形态为 JVM 插件库 + 无头 MCP 桥进程）。
 * 本文件是宿主侧 DEV 替身：让**没有插件进程、也没有模型 Key** 的机器上，
 * 「看完报告再追问一句」这条链路也能真实跑通。
 *
 * 口径纪律：
 *   - 方法名与真实插件**完全一致**（stragent_ask_followup）：真身可达时宿主按
 *     「真身优先、替身兜底」自动切到真身，本替身只在真身缺席时兜底；
 *   - 回答**基于刚才那次自动分析已经算出来的数**——不重新调用能力编新结论；
 *   - 引擎里没有可复用的那次分析时（如引擎重启后），老实重跑一次并在答案里写明，
 *     不假装「刚刚分析过」。
 */
'use strict'

const { buildFollowup, pickAgentProfile, recallAnalysis, ROLE_SHORT } = require('../../lib/agent-runtime')

module.exports = {
  method: 'stragent_ask_followup',
  displayName: '智能体·继续追问',
  surface: 'agent',
  description:
    '对已生成的分析报告继续追问：智能体在**刚才那次自动分析的结果**里挑出与问题相关的部分作答（不重新编结论）。参数 datasetId 表示要追问的数据集编号，必填；参数 question 表示要问的问题（自然语言），必填；参数 agentId 表示智能体档案编号（插件清单 agents 段声明），缺省取清单里的第一个档案；参数 industry / reportType / detail 表示上一次分析用的行业、报告种类与详尽程度（可选）——引擎里没有上次结果时会按这三个设定重跑，而不是悄悄退回默认设定；参数 goal 与 metric / dimension / secondDimension / dateColumn 表示上一次分析的目标与确认过的列角色（可选，同一套冷启动重跑口径：重跑时原样带回并按分析能力的列角色校验把关，非法列照报错并点名；复用那一轮时不参与，因为答案本就出自那一轮已算出的结果）。回答按**那一轮算过什么**取材，不看报告排版：引擎重启后重跑、报告按篇幅裁掉的小节、模型那一轮没有分节正文的证据，都仍在可问的范围内——算过的不说没算，没算过的如实说没算。返回 {agentId, agentName, datasetId, datasetName, question, answer, reused, rerun, calls, failed, engine, goal, roles, rolesSource, generatedAt}：answer 为中文回答全文（复用时写明沿用的设定，重跑时写明带回了上一轮的哪些设定）；reused 表示是否复用了上一次分析结果（false 表示引擎重启后重跑了一次）；rerun 表示本次追问是否重新调用了分析能力；engine 为那次分析的执行体说明（与报告结果里的 engine 同形：transport=local 规则替身 / studio 模型 / openai_compatible 真模型，回落时含 fallbackReason）——界面据此在追问卡上如实标注执行体；goal / roles / rolesSource 为那一次分析的目标与列角色回显（与报告结果里的同形）。',
  keywords: ['追问', '继续问', '智能体', '补充问题', '细节'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 要追问的数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
      question: {
        type: 'string',
        description: '作用: 要问的问题，一句话自然语言。缺省处理: 必填，无默认值。例值: 哪个门店最近在走弱',
      },
      agentId: {
        type: 'string',
        description:
          '作用: 智能体档案编号（插件清单 agents 段声明的 id）。缺省处理: 未传时取清单里的第一个档案。例值: trend_analyst',
      },
      industry: {
        type: 'string',
        title: '数据所属行业',
        enum: ['通用', '金融', '医疗', '零售', '制造', '教育'],
        default: '通用',
        description:
          '作用: 上一次分析用的行业（引擎里没有上次结果时按它重跑）。缺省处理: 未传时用「通用」。例值: 零售',
      },
      reportType: {
        type: 'string',
        title: '报告种类',
        enum: ['总结报告', '会议报告', '周报', '专项分析报告'],
        default: '总结报告',
        description:
          '作用: 上一次分析用的报告种类（引擎里没有上次结果时按它重跑）。缺省处理: 未传时用「总结报告」。例值: 周报',
      },
      detail: {
        type: 'string',
        title: '详尽程度',
        enum: ['简要', '标准', '详尽'],
        default: '标准',
        description:
          '作用: 上一次分析用的详尽程度（引擎里没有上次结果时按它重跑）。缺省处理: 未传时用「标准」。例值: 详尽',
      },
      goal: {
        type: 'string',
        title: '分析目标',
        description:
          '作用: 上一次分析的目标（自然语言一句话），冷启动重跑时原样带回去，让重跑那轮分析的抬头/提示词/步骤选择与上一轮同一件事。缺省处理: 未传时按该智能体的常规流程重跑，不猜上一轮的目标（复用那一轮时本参数不参与，答案仍出自原轮）。例值: 看看哪个门店最近卖得最好',
      },
      metric: {
        type: 'string',
        title: '指标列',
        description:
          '作用: 上一次确认的指标列名（数值列），冷启动重跑时带回去，避免重跑把用户选过的列换成另一列。缺省处理: 未传时由重跑那轮按列画像自动挑选。例值: 销售额',
      },
      dimension: {
        type: 'string',
        title: '维度列',
        description:
          '作用: 上一次确认的维度列名（文本列），冷启动重跑时带回去。缺省处理: 未传时由重跑那轮按列画像自动挑选。例值: 门店',
      },
      secondDimension: {
        type: 'string',
        title: '第二维度列',
        description:
          '作用: 上一次确认的第二维度列名（交叉分析用的第二列，文本列），冷启动重跑时带回去。缺省处理: 未传时由重跑那轮按列画像自动挑选，挑不到就不做二维交叉。例值: 品类',
      },
      dateColumn: {
        type: 'string',
        title: '时间列',
        description:
          '作用: 上一次确认的时间列名（文本列），冷启动重跑时带回去。缺省处理: 未传时由重跑那轮按列名自动识别月份列。例值: 月份',
      },
      sessionId: {
        type: 'string',
        description: '作用: 会话编号（沿用分析时创建的那条会话）。缺省处理: 可选，未传时不记录到会话。传了会把追问的问题与回答追加到对应会话。例值: sess_a1b2c3d4e5f6',
      },
    },
    required: ['datasetId', 'question'],
  },
  timeout: 120,
  execType: 'LOCAL',
  async exec(params, ctx) {
    if (!ctx || typeof ctx.call !== 'function') {
      throw new Error('智能体能力缺少宿主调用桥（ctx.call）：没有它就没法自主调用宿主能力')
    }
    const profile = pickAgentProfile(ctx.agents, params.agentId)
    let analysis = recallAnalysis(params.datasetId, profile.id)
    let reused = Boolean(analysis)
    let rerun = false

    if (!analysis) {
      /* 引擎里没有那次分析的产出（多半是引擎重启过）→ 重跑一次，如实写明。
       * 重跑要带上上一轮的目标与列角色（EX-07 第 6/7 步）：只带三轴不带这两件，
       * 重跑那轮会把用户选过的列换成自动挑选的列，报告抬头还写着用户那一列——
       * 「追问沿用原设定」这句承诺就只剩三轴，而三轴恰恰是最不影响算的是什么的那三个。 */
      const reportMethod = profile.reportMethod || 'stragent_generate_report'
      const outcome = await ctx.call(reportMethod, {
        datasetId: params.datasetId,
        agentId: profile.id,
        goal: params.goal,
        industry: params.industry,
        reportType: params.reportType,
        detail: params.detail,
        metric: params.metric,
        dimension: params.dimension,
        secondDimension: params.secondDimension,
        dateColumn: params.dateColumn,
      })
      if (!outcome || !outcome.ok) {
        throw new Error(`追问前重跑分析失败：${(outcome && outcome.error) || '未知错误'}`)
      }
      /* 重跑那一轮刚被分析能力记进缓存，从缓存取回的那份才带内部快照（结果本身不带——
       * 快照不上线）。取不到就退回结果本体，追问照答，只是证据面退回裁剪后的小节。 */
      analysis = recallAnalysis(params.datasetId, profile.id) || outcome.result
      reused = false
      rerun = true
    }

    const answer = buildFollowup({
      profile,
      question: params.question,
      analysis,
      answerSections: analysis.sections,
    })
    /* 重跑那句要说得出具体的"带回了什么"：光说"重跑了一次"，用户看不出这一轮与上一轮
     * 是不是同一件事——目标换没换、列换没换就都藏在这句话背后（D3-D-036：口径写在退出面才算数）。 */
    const carried = []
    if (analysis.goal) carried.push(`分析目标「${analysis.goal}」`)
    const roleEntries = Object.entries(analysis.roles || {}).filter(([, value]) => Boolean(value))
    if (roleEntries.length) {
      carried.push(
        `列角色 ${roleEntries.map(([key, value]) => `${ROLE_SHORT[key] || key}=${value}`).join('｜')}` +
          `（${analysis.rolesSource === 'user' ? '沿用你确认的列' : '自动挑选'}）`,
      )
    }
    const rerunCarried = carried.length
      ? `${carried.join('，')}已随上一轮一起带回`
      : '这一轮没有传入上一轮的目标与列角色，按该档案的常规流程重跑'
    const source = rerun
      ? '（本次追问前重跑了一次自动分析——引擎里没有上次那份结果，答案基于刚跑出来的数；' +
        `${rerunCarried}。）`
      : '（本次追问复用了上一次自动分析的结果，没有重新调用能力。）'

    return {
      agentId: profile.id,
      agentName: profile.name,
      datasetId: params.datasetId,
      datasetName: analysis.datasetName || '',
      brief: analysis.brief || null,
      /* 目标与列角色跟着回显（EX-07 第 7 步）：追问卡上要能核对"这一轮是接着上一次那一件事问的"，
       * 只有三轴可核时，换列与丢目标在纸面上都是无痕的。 */
      goal: analysis.goal || '',
      roles: analysis.roles || null,
      rolesSource: analysis.rolesSource || '',
      question: params.question,
      answer: `${answer}\n${source}`,
      reused,
      rerun,
      calls: analysis.calls,
      failed: analysis.failed,
      /* 执行体随那次分析的产出一起带出（T-AGENT-4）：界面在追问卡上也要如实标注
       * 是「规则替身（无模型）」还是「模型智能体 · <model>」——追问复用的是分析结果，
       * 执行体就是那次分析的执行体，不能因为“这次没调模型”就退化成不标注。 */
      engine: analysis.engine || null,
      generatedAt: new Date().toISOString(),
    }
  },
}
