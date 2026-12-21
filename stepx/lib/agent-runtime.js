/* =============================================================================
 * stepx/lib/agent-runtime.js —— 智能体的「自主分析」运行时（零依赖 · 纯逻辑）
 *
 * 它解决的是「用户选数据 → 选智能体 → 智能体自己把活干完」这件事：
 * 智能体**不等用户逐条点能力**，而是自己决定调用宿主里的哪些分析能力、
 * 自己把参数填好（列角色从列画像里挑）、自己把结果汇成一份中文报告，
 * 并把每一次调用记进**调用轨迹**——轨迹是给用户看的证据，不是内部日志。
 *
 * 为什么是「纯逻辑 + 注入式调用」：
 *   - 能力调用由调用方注入（call(method, params)），所以本模块不碰引擎、不碰 IO，
 *     单元测试能直接喂假调用，判据不依赖真服务器；
 *   - 真身（LLM 插件）与替身（本地规则）共用同一套「选列 → 填参 → 汇总」的骨架：
 *     真身走 MCP 通道时由插件自己回调查询，本模块是**替身**的口径实现。
 *
 * 诚实纪律（本模块的自我约束）：
 *   ① 能力调用失败**如实进轨迹**，并在报告里写明失败原因——不假装成功；
 *   ② 报告里只写算出来的数字与判定，不编业务结论；
 *   ③ 报告开头标明这份报告由「规则替身」生成，接了真插件才是模型撰写的。
 * ============================================================================= */
'use strict';

/* 提示词渲染是纯函数；资产由能力层从固定路径载入后注入（本模块不碰 IO）。 */
const { renderTemplate, escapeInline, tagJson, sha256Text } = require('./prompt-template')
const { loadPacks, selectPacks, renderNotes } = require('./knowledge-pack')
const { windowSummary } = require('./model-usage')
const { agentTools } = require('./runtime-shared')
/* 质量维度与列名口径住在 quality.js：报告要点、报告正文、质量卡三处共用同一份判定，
 * 不在本文件另抄一份（两边漂了就会出现"要点说没问题、质量卡说有缺口"）。 */
const { ID_LIKE, DATE_LIKE, qualityDimensions, qualitySection, profileCoverage } = require('./quality')

/* ---------------------------------------------------------------------------
 * 参数名 → 列角色：智能体按**参数名**把列画像里的列填进各能力的参数里。
 * 这样新增一条能力时不必改这里——只要它的参数叫 dimension/metric，
 * 智能体就能自动填上。名字对不上的能力照样能调，只是拿不到列（失败会进轨迹）。
 * ------------------------------------------------------------------------- */
const PARAM_ROLE = {
  datasetid: 'datasetId',
  dimension: 'dimension',
  metric: 'metric',
  value: 'metric',
  measure: 'metric',
  datecolumn: 'dateColumn',
  seconddimension: 'secondDimension',
};

/* 标识类 / 时间类列名的口径在 quality.js（与唯一性、及时性判定同一份）。 */

/* ---------------------------------------------------------------------------
 * 小工具
 * ------------------------------------------------------------------------- */

/** 数字显示：整数不带小数点，小数最多两位。 */
function fmtNumber(value) {
  if (value === null || value === undefined) return '—'
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value)
  if (Number.isInteger(value)) return String(value)
  return String(Math.round(value * 100) / 100)
}

/** 百分比显示（保留一位小数）。 */
function fmtPercent(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '—'
  return `${(ratio * 100).toFixed(1)}%`
}

/** 截断长文本（报告里的一句话摘要用）。 */
function clip(text, max = 120) {
  const s = String(text === null || text === undefined ? '' : text)
  return s.length > max ? `${s.slice(0, max)}…` : s
}

/* ---------------------------------------------------------------------------
 * 分析设定三轴：数据所属行业 / 报告种类 / 详尽程度
 *
 * 为什么这三轴住在这里而不是客户端：提示词是**引擎**按设定生成的，报告的
 * 结构与篇幅也由引擎执行；客户端只负责把用户的选择原样传回来。三轴的合法值
 * 由报告能力的 inputSchema 声明（enum），客户端从声明里渲染选项——多一轴 =
 * 能力声明里多一个 enum 参数，客户端一行不改。
 * ------------------------------------------------------------------------- */

const BRIEF_LABELS = {
  industry: '数据所属行业',
  reportType: '报告种类',
  detail: '详尽程度',
}

const INDUSTRIES = {
  通用: {
    perspective: '不预设行业视角：从数据自身的规模、结构与波动出发，不把行业经验当成事实。',
    watch: ['数据规模与完整度', '结构分布', '明显偏离'],
    questions: [
      '数据覆盖了多大的范围？有效行与缺失情况如何？',
      '哪些列、分组或时间点构成数据的主体结构？',
      '哪些数值明显偏离常态，需要先核查？',
    ],
  },
  金融: {
    perspective: '按金融口径看金额规模、结构与波动：先看集中度与走势偏离，再看异常变化。',
    watch: ['金额规模与集中度', '走势偏离', '异常突变'],
    questions: [
      '金额的规模与集中度如何？头部占了多少？',
      '最近一期相对基线偏离多少？偏离最大的是哪一组？',
      '有哪些异常突变需要先核查？',
    ],
  },
  医疗: {
    perspective: '按医疗口径先确认数据质量与口径（缺失、取值基数），再看分组结构。',
    watch: ['缺失与口径一致性', '分组结构', '异常值'],
    questions: [
      '缺失与口径问题在哪里？哪些列最需要先确认？',
      '分组结构的取值基数是否支持比较？',
      '哪些异常值或离群记录需要复核？',
    ],
  },
  零售: {
    perspective: '按零售口径看门店/品类/渠道的结构与贡献：关注头部集中与长尾差异。',
    watch: ['结构占比与贡献', '头部集中度', '交叉维度差异'],
    questions: [
      '各门店/品类/渠道的占比与贡献如何？',
      '头部集中度有多高？长尾差异在哪里？',
      '交叉维度上哪些格子的差异最大？',
    ],
  },
  制造: {
    perspective: '按制造口径看产能、批次与良率的稳定性：关注异常波动与离群。',
    watch: ['批次稳定性', '异常波动', '离群值'],
    questions: [
      '批次/产线的波动是否稳定？',
      '有哪些异常波动或离群需要先核查？',
      '连续走弱的段落出现在哪里？',
    ],
  },
  教育: {
    perspective: '按教育口径看招生/班级/课程的结构与完成情况：关注分布不均。',
    watch: ['结构分布', '完成度', '异常值'],
    questions: [
      '招生/班级/课程的结构如何？',
      '完成度分布是否均衡？',
      '有哪些异常值或长尾需要复核？',
    ],
  },
}

const REPORT_TYPES = {
  总结报告: {
    structure: '概览 → 关键结构 → 异常 → 总结要点',
    outline: ['数据概览', '关键结构', '异常与风险', '总结要点'],
    order: ['数据概览', '分组聚合', '交叉分析', '趋势分析', '异常扫描', '列画像'],
    focusTitle: '总结要点',
    prompt: '按「总结报告」组织：先给规模与结构，再给关键发现，结尾用可复核的事实要点收束。',
  },
  会议报告: {
    structure: '概览 → 关键指标 → 风险与异常 → 汇报要点',
    outline: ['数据概览', '关键指标', '风险与异常', '汇报要点'],
    order: ['数据概览', '分组聚合', '趋势分析', '异常扫描', '交叉分析', '列画像'],
    focusTitle: '汇报要点',
    prompt: '按「会议报告」组织：条目化、可直接念出来；先给关键指标，再给风险与待讨论点。',
  },
  周报: {
    structure: '本期概览 → 关键指标 → 风险与异常 → 下周关注',
    outline: ['本期概览', '关键指标', '风险与异常', '下周关注'],
    order: ['数据概览', '趋势分析', '异常扫描', '分组聚合', '交叉分析', '列画像'],
    focusTitle: '下周关注',
    prompt: '按「周报」组织：本期覆盖与关键指标 → 风险与异常 → 下周值得关注的点；不写与本期无关的背景。',
  },
  专项分析报告: {
    structure: '背景与口径 → 数据事实 → 发现 → 专项结论与核查建议',
    outline: ['背景与口径', '数据事实', '发现', '专项结论与核查建议'],
    order: ['数据概览', '异常扫描', '交叉分析', '趋势分析', '分组聚合', '列画像'],
    focusTitle: '专项结论与核查建议',
    prompt: '按「专项分析报告」组织：先说清分析目标与口径，再列数据事实，最后把需要人工核查的点单列。',
  },
}

const DETAIL_LEVELS = {
  简要: {
    lineCap: 3,
    sectionCap: 2,
    profileItems: 4,
    anomalyItems: 2,
    includeStepParams: false,
    prompt: '简要：正文只保留结论性事实，每个数据小节最多 3 条、最多 2 个数据小节；不展开过程细节。',
  },
  标准: {
    lineCap: 8,
    sectionCap: 6,
    profileItems: 12,
    anomalyItems: 8,
    includeStepParams: false,
    prompt: '标准：每个数据小节最多 8 条，保留主要结构与关键异常，够复核即可。',
  },
  详尽: {
    lineCap: 30,
    sectionCap: 99,
    profileItems: 24,
    anomalyItems: 20,
    includeStepParams: true,
    prompt: '详尽：尽量展开每一节（列画像最多 24 列、异常最多 20 条），调用轨迹附带每次调用的参数，便于逐项复核。',
  },
}

const DEFAULT_BRIEF = { industry: '通用', reportType: '总结报告', detail: '标准' }

/**
 * 把外部传入的三轴归一化。
 *
 * 口径：缺省（undefined / null / 空串）取默认值；**给了但不认识就报错**——
 * 静默退回默认值会让用户以为「按零售分析」生效了，实际按通用跑。
 */
function normalizeBrief(input) {
  const source = input && typeof input === 'object' ? input : {}
  const pick = (name, table) => {
    const raw = source[name]
    if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_BRIEF[name]
    const value = String(raw).trim()
    if (!Object.prototype.hasOwnProperty.call(table, value)) {
      throw new Error(
        `未知的${BRIEF_LABELS[name]}「${value}」：可选 ${Object.keys(table).join(' / ')}`,
      )
    }
    return value
  }
  return {
    industry: pick('industry', INDUSTRIES),
    reportType: pick('reportType', REPORT_TYPES),
    detail: pick('detail', DETAIL_LEVELS),
  }
}

/**
 * 生成交给智能体的提示词。
 *
 * 正文来自版本化资产 `prompts/stragent-report.prompty`（Prompty 子集：YAML
 * frontmatter + {{name}} 变量替换），本函数只负责把三轴、档案、列角色、分析
 * 目标与可用能力**安全地**填进去：
 *   - 目标/数据集名/列名是不可信数据：JSON 编码 + 尖括号转义，放进
 *     <user_goal> 等标签后不可能闭合标签、伪造指令；
 *   - 其余元信息压成单行并限长，避免用换行伪造结构；
 *   - 资产未注入就报错，不静默退回一段内嵌提示词。
 *
 * 规则替身按结构化 brief 执行；提示词是**同一份设定的自然语言表达**，
 * 真插件（模型撰写）拿到的就是它。把它随结果交出去，用户能核对「我选的」
 * 与「交给智能体的」是不是同一件事。
 *
 * @param {object} input
 * @param {{body:string, spec:{id:string, version:string}}} input.promptAsset 已载入的提示词资产
 */
function composePrompt(input) {
  const { profile, datasetId, datasetName, goal, brief, roles, capabilities, promptAsset, knowledge } = input
  if (!promptAsset || typeof promptAsset.body !== 'string' || !promptAsset.spec) {
    throw new Error('缺少提示词资产（promptAsset）：应由能力层从 prompts/stragent-report.prompty 载入后注入')
  }
  const industry = INDUSTRIES[brief.industry]
  const type = REPORT_TYPES[brief.reportType]
  const detail = DETAIL_LEVELS[brief.detail]
  const roleValues = {
    dimension: roles && roles.dimension ? String(roles.dimension) : null,
    secondDimension: roles && roles.secondDimension ? String(roles.secondDimension) : null,
    metric: roles && roles.metric ? String(roles.metric) : null,
    dateColumn: roles && roles.dateColumn ? String(roles.dateColumn) : null,
  }
  /* 角色来源要跟着参数说（EX-06 第 4 步）：资产里那句"由列画像自动判定"在用户
   * 确认过列时是**假的**——它会让智能体以为这一格可以自己换。逐角色标 user/auto，
   * 没判定的也如实说没判定，不拿"自动挑选"冒充用户的选择，也不反过来。 */
  const roleOverride = normalizeRoleOverride(input.roleOverride)
  const noteParts = []
  const openRoles = []
  for (const role of Object.keys(ROLE_LABELS)) {
    if (roleOverride[role]) {
      noteParts.push(`${ROLE_LABELS[role]}=${escapeInline(roleOverride[role], 120)}（用户确认，必须用于对应参数，不得换成别的列）`)
      continue
    }
    if (roleValues[role]) {
      noteParts.push(`${ROLE_LABELS[role]}=${escapeInline(roleValues[role], 120)}（自动挑选）`)
      continue
    }
    openRoles.push(ROLE_LABELS[role])
  }
  if (openRoles.length) noteParts.push(`${openRoles.join('、')}尚未判定：由你按列画像判断，宿主不预设`)
  const rolesNote = noteParts.length ? noteParts.join('；') : '列角色尚未判定：先取列画像，再由你判断各列归属'
  const roleJson = JSON.stringify(roleValues)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
  const goalText = goal && String(goal).trim() ? String(goal).trim() : '未指定，按该智能体的常规流程分析。'
  const capabilityLines = (Array.isArray(capabilities) ? capabilities : []).map(
    (c) => `- ${escapeInline(c.displayName || c.method, 120)}（${escapeInline(c.method, 80)}）`,
  )
  const values = {
    profileName: escapeInline(profile.name || '数据事实分析师', 80),
    profileSummary: escapeInline(profile.summary || '对数据集做事实分析并输出报告。', 400),
    datasetId: escapeInline(datasetId, 120),
    datasetName: tagJson(datasetName || '（未命名数据集）', 200),
    industry: brief.industry,
    industryPerspective: escapeInline(industry.perspective, 300),
    industryQuestions: industry.questions.map((q) => `  - ${escapeInline(q, 200)}`).join('\n'),
    /* 领域知识包：命中几份写几份；没命中也占一格，让"这一轮没参考行业口径"是看得出的事实
     * 而不是提示词里少了一块、读者以为资产坏了。默认话术由 knowledge-pack 一处给（两份来源早晚会分叉）。 */
    knowledgeNotes: (knowledge && knowledge.notes) || renderNotes([]),
    reportType: brief.reportType,
    reportStructure: escapeInline(type.structure, 200),
    reportOutline: type.outline.map((s, i) => `  ${i + 1}. ${escapeInline(s, 80)}`).join('\n'),
    reportFocus: escapeInline(type.prompt, 300),
    detail: brief.detail,
    detailRule: escapeInline(detail.prompt, 300),
    roles: roleJson,
    rolesNote,
    goalJson: tagJson(goalText, 2000),
    capabilities: capabilityLines.length
      ? capabilityLines.join('\n')
      : '- （本次没有声明可调用能力）',
    promptId: escapeInline(promptAsset.spec.id, 80),
    promptVersion: escapeInline(promptAsset.spec.version, 20),
  }
  return renderTemplate(promptAsset.body, values)
}

/* ---------------------------------------------------------------------------
 * 列角色挑选：维度列、指标列、第二维度列
 * ------------------------------------------------------------------------- */

/**
 * 从列画像里挑出三��角色。
 * @param {Array<{name:string,type:string,count:number,missing:number,distinct?:number}>} items
 */
function chooseRoles(items) {
  const list = Array.isArray(items) ? items : []
  const numeric = list
    .filter((c) => c.type === 'number' && (c.count || 0) > 0)
    .sort((a, b) => (b.count || 0) - (a.count || 0))
  const text = list.filter((c) => c.type === 'text' && (c.count || 0) > 0)
  /* 时间列先挑走：它一旦被当成维度，「按月分组再算月走势」就退化成自己跟自己比。 */
  const dateColumn = text.find((c) => DATE_LIKE.test(c.name)) || null
  const usable = text.filter(
    (c) => !ID_LIKE.test(c.name) && (c.distinct === undefined || c.distinct >= 2),
  )
  const dimensionCandidates = usable.filter((c) => !dateColumn || c.name !== dateColumn.name)
  // 维度列优先取「基数够用又不至于一格一行」的那一列
  const dimension =
    dimensionCandidates
      .filter((c) => typeof c.distinct !== 'number' || c.distinct <= 50)
      .sort((a, b) => (b.distinct || 0) - (a.distinct || 0))[0] ||
    dimensionCandidates[0] ||
    null
  const secondDimension = dimensionCandidates.find((c) => !dimension || c.name !== dimension.name) || null
  return {
    metric: numeric[0] ? numeric[0].name : null,
    dimension: dimension ? dimension.name : null,
    secondDimension: secondDimension ? secondDimension.name : null,
    dateColumn: dateColumn ? dateColumn.name : null,
  }
}

/* ---------------------------------------------------------------------------
 * 用户确认的列角色（P1-2）：覆盖自动挑选，但**必须落在真实列上**
 *
 * 自动挑选是启发式（数值列里取样本最多的一列当指标），挑错列时用户无从纠正。
 * 这一层让用户可以把「指标 / 维度 / 时间」三件事指定死；引擎照样校验列存在与类型，
 * 不因为"用户说的"就跳过判据——用户选错列也要如实报错，不能静默忽略。
 * ------------------------------------------------------------------------- */

const ROLE_LABELS = {
  metric: '指标列',
  dimension: '维度列',
  secondDimension: '第二维度列',
  dateColumn: '时间列',
}

/** 只留用户真正给了的角色；空串/undefined 不覆盖自动挑选（界面里"自动"就是没传）。 */
function normalizeRoleOverride(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  for (const role of Object.keys(ROLE_LABELS)) {
    const value = source[role]
    if (value === undefined || value === null || String(value).trim() === '') continue
    out[role] = String(value).trim()
  }
  return out
}

/**
 * 校验用户确认的列角色：列必须存在且类型对得上；问题一次说全（不修一个报一个）。
 * @throws {Error} 有任何一项不成立时抛出，消息里逐条点名
 */
function validateRoleOverride(override, items) {
  const list = Array.isArray(items) ? items : []
  if (!list.length || !Object.keys(override).length) return
  const byName = new Map(list.map((item) => [item.name, item]))
  const problems = []
  for (const [role, name] of Object.entries(override)) {
    const item = byName.get(name)
    if (!item) {
      problems.push(`${ROLE_LABELS[role]}「${name}」不在数据集的列里`)
      continue
    }
    if (role === 'metric' && item.type !== 'number') {
      problems.push(`指标列「${name}」不是数值列`)
    }
    if (role !== 'metric' && item.type !== 'text') {
      problems.push(`${ROLE_LABELS[role]}「${name}」不是文本列`)
    }
  }
  if (problems.length) {
    throw new Error(`列角色无效：${problems.join('；')}`)
  }
}

/**
 * 一条能力的声明里，哪些参数受「用户确认的列角色」约束（D12 EX-06 第 3/5 步）。
 *
 * 只读能力**自己声明的** inputSchema，映射只走 PARAM_ROLE 这一张表（与规则路径
 * fillParams 同一份口径），所以这里没有第二套列名启发式：能力没声明这个参数，
 * 就不凭空要求它（拿约束去敲一扇没有门的墙，只会把合法的调用拦死）。
 *
 * @param {object|null} decl describe(method) 交出的能力声明
 * @param {object} override normalizeRoleOverride 之后的用户确认角色
 * @returns {Array<{param:string, role:string, column:string}>} 没有受约束的参数 ⇒ 空数组
 */
function roleConstraintsFor(decl, override) {
  const properties = (decl && decl.inputSchema && decl.inputSchema.properties) || null
  if (!properties || !override) return []
  const out = []
  for (const name of Object.keys(properties)) {
    const role = PARAM_ROLE[String(name).toLowerCase()]
    if (!role || role === 'datasetId') continue
    const column = override[role]
    if (!column) continue
    out.push({ param: name, role, column })
  }
  return out
}

/**
 * 核对一次调用的参数有没有守住用户确认的列（纯函数，供调用前拦截与门禁直接喂）。
 *
 * 两种偏离都算，而且都得拦：
 *   · 填了别的列——用户确认金额、模型聚合数量，报告里的数就不是用户要的那一列；
 *   · 干脆没填——能力会按它自己的默认列走，用户的选择静默失效，比填错更难查。
 * 缺省放行的是「这个参数与用户确认的角色无关」那一类，不是「宿主没在看参数」。
 *
 * @param {Array} constraints roleConstraintsFor 的结果
 * @param {object} callParams 模型这一轮交出来的参数
 * @returns {{ok:boolean, problems:string[]}} problems 是人话（列名已按提示词口径转义），可直接回给模型
 */
function checkRoleConstraints(constraints, callParams) {
  const params = callParams && typeof callParams === 'object' ? callParams : {}
  const problems = []
  for (const item of Array.isArray(constraints) ? constraints : []) {
    const label = ROLE_LABELS[item.role] || item.role
    const wanted = escapeInline(item.column, 120)
    const value = params[item.param]
    if (value === undefined || value === null || String(value).trim() === '') {
      problems.push(`${label}参数 ${item.param} 没填，本轮这一格必须由用户确认的「${wanted}」承担`)
      continue
    }
    /* 交出来的是一个结构体而不是列名：说"没填"不诚实（它确实填了东西），说"填的是「[object
     * Object]」"模型也修不动。点名形状，再点名要填回哪一列。 */
    if (typeof value === 'object' || typeof value === 'boolean') {
      const kind = Array.isArray(value) ? '数组' : typeof value === 'boolean' ? '布尔值' : '对象'
      problems.push(`${label}参数 ${item.param} 填的不是列名（是一个${kind}），本轮这一格必须由用户确认的「${wanted}」承担`)
      continue
    }
    if (String(value).trim() !== item.column) {
      problems.push(`${label}参数 ${item.param} 填的是「${escapeInline(value, 120)}」，用户确认的是「${wanted}」`)
    }
  }
  return { ok: problems.length === 0, problems }
}

/**
 * 从**真实调用轨迹**回读本轮实际用掉的列角色（EX-06 第 6 步：结果里的 roles
 * 要说得出是哪一次调用真的用了它，不是提示词里写过就算）。
 * 同一角色本轮用过好几列时取第一次成功的那一列，并把「用过几列」如实报出来。
 *
 * @param {Array<{ok:boolean, params?:object}>} steps 调用轨迹
 * @param {object} override 用户确认的角色（原样覆盖：它已被强制，不需要再观察）
 * @returns {{roles:object, multi:string[], unused:string[]}} multi 是「角色=列1、列2」这类人话；
 *   unused 是「用户确认了、但本轮没有任何成功调用真的用过它」的角色——这一格不能只写进
 *   roles 就当"生效了"，acceptance 要求的是**进了统计调用**。
 */
function observedRoles(steps, override) {
  const roles = { metric: null, dimension: null, secondDimension: null, dateColumn: null }
  const seen = { metric: [], dimension: [], secondDimension: [], dateColumn: [] }
  for (const step of Array.isArray(steps) ? steps : []) {
    if (!step || !step.ok) continue
    const params = (step.params && typeof step.params === 'object') ? step.params : {}
    for (const name of Object.keys(params)) {
      const role = PARAM_ROLE[String(name).toLowerCase()]
      if (!role || role === 'datasetId') continue
      const value = params[name]
      if (value === undefined || value === null || String(value).trim() === '') continue
      const column = String(value).trim()
      if (roles[role] === null) roles[role] = column
      if (!seen[role].includes(column)) seen[role].push(column)
    }
  }
  const normalized = normalizeRoleOverride(override)
  const multi = []
  const unused = []
  for (const role of Object.keys(ROLE_LABELS)) {
    if (seen[role].length > 1) multi.push(`${ROLE_LABELS[role]}本轮用过 ${seen[role].length} 列：${seen[role].join('、')}`)
    /* 判"没用上"认的是**用户确认的那一列**有没有进过成功调用，不是这个角色有没有被碰过：
     * 确认品类、成功调用用了门店，roles 里写着品类就是产假"用户确认已生效"——那种情况
     * 必须点名（正常路径下它进不来：换列会被 checkRoleConstraints 拦在前面）。 */
    if (normalized[role] && !seen[role].includes(normalized[role])) {
      unused.push(
        `${ROLE_LABELS[role]}「${normalized[role]}」本轮没有进入任何成功的调用` +
          (seen[role].length
            ? `（成功调用用的是「${seen[role].join('、')}」，这一格的确认没有落地）`
            : '（能力声明里没有对应参数，或这一类调用没发生）'),
      )
    }
  }
  return { roles: { ...roles, ...normalized }, multi, unused }
}

/* ---------------------------------------------------------------------------
 * 自动填参：按能力自己声明的 inputSchema 决定要传哪些参数
 * ------------------------------------------------------------------------- */

/**
 * 依据能力声明的 inputSchema 填参数。
 *
 * 只传「声明里有、且我们能填」的参数——不猜、不多传（契约：多余参数宿主忽略，
 * 但多传会让能力自己那道的参数校验变得难以复现）。
 *
 * @param {object|null} decl 能力声明（含 inputSchema）
 * @param {object} roles 列角色
 * @param {string} datasetId
 */
function fillParams(decl, roles, datasetId) {
  const schema = (decl && decl.inputSchema) || null
  if (!schema) return { params: {}, missing: [] }
  const properties = schema.properties || {}
  const required = Array.isArray(schema.required) ? schema.required : []
  const params = {}
  const missing = []
  for (const name of Object.keys(properties)) {
    const role = PARAM_ROLE[String(name).toLowerCase()]
    if (!role) continue
    let value = null
    if (role === 'datasetId') value = datasetId
    else value = roles[role]
    if (value === null || value === undefined || value === '') {
      if (required.includes(name)) missing.push(name)
      continue
    }
    params[name] = value
  }
  return { params, missing }
}

/* ---------------------------------------------------------------------------
 * 分能力的摘要：把一条能力的返回压成报告里的几行
 * ------------------------------------------------------------------------- */

/** 异常严重度是 high/medium/low（能力口径），报告面向中文读者，映射只在展示层。 */
const SEVERITY_CN = { high: '高', medium: '中', low: '低' }

const SUMMARIZERS = {
  insight_get_column_profile(result, ctx) {
    const items = Array.isArray(result.items) ? result.items : []
    const max = (ctx && ctx.limits && ctx.limits.profileItems) || 12
    const lines = []
    for (const item of items.slice(0, max)) {
      const bits = [`样本 ${item.count}`]
      if (item.missing) bits.push(`缺失 ${item.missing}`)
      if (item.distinct !== undefined) bits.push(`取值 ${item.distinct}`)
      lines.push(`- ${item.name}（${item.type === 'number' ? '数值' : '文本'}）：${bits.join('，')}`)
    }
    if (items.length > max) lines.push(`- （另有 ${items.length - max} 列未列出）`)
    return lines
  },
  insight_summarize_dataset(result) {
    return [
      `- 数据集「${result.name}」共 ${result.rows} 行 × ${result.columns} 列`,
      `- 有效行 ${result.validRows}，单元格密度 ${fmtPercent(result.density)}`,
    ]
  },
  insight_get_group_aggregate(result) {
    const items = Array.isArray(result.items) ? result.items : []
    const lines = items.map(
      (item) =>
        `- ${item.label}：${fmtNumber(item.value)}` +
        (typeof item.share === 'number' ? `（占 ${fmtPercent(item.share)}）` : '') +
        `，${item.count} 行`,
    )
    if (!lines.length) lines.push('- （没有可分组的行）')
    return lines
  },
  insight_get_group_trend(result) {
    const items = Array.isArray(result.items) ? result.items : []
    const lines = []
    for (const item of items) {
      const periods = item.periods ? `，有数据的月份 ${item.periods} 期` : ''
      if (item.lastValue === null || item.lastValue === undefined) {
        /* 能力口径：基线至少覆盖 6 个月才成立。月份不够时它给的是空值——
         * 这里照实说「不成立」，不把空值渲染成一个看起来正常的数字。 */
        lines.push(`- ${item.label}${periods}：基线月份不足，走势与偏离不成立（能力口径：基线至少覆盖 6 个月）`)
        continue
      }
      const run = item.run
        ? `；连续 ${item.run.months} 期走弱（${item.run.direction}，偏离 ${fmtPercent(item.run.deviation)}）`
        : ''
      const dev = typeof item.deviation === 'number' ? `，较基线偏离 ${fmtPercent(item.deviation)}` : ''
      lines.push(
        `- ${item.label}${periods}：最近一期 ${fmtNumber(item.lastValue)}（${item.lastMonth || '—'}）${dev}${run}`,
      )
    }
    if (!lines.length) lines.push('- （没有可分析的走势分组）')
    return lines
  },
  insight_get_cross_tab(result) {
    const items = Array.isArray(result.items) ? result.items : []
    const lines = items.map(
      (item) =>
        `- ${item.dimensionValue} × ${item.secondDimensionValue}：合计 ${fmtNumber(item.value)}，` +
        `行均 ${fmtNumber(item.yield)}（${item.count} 行）`,
    )
    if (!lines.length) lines.push('- （没有可交叉的格子）')
    if (result.bestYield) {
      lines.push(
        `- 行均最高的格子：${result.bestYield.dimensionValue} × ${result.bestYield.secondDimensionValue}` +
          `（${fmtNumber(result.bestYield.yield)}）`,
      )
    }
    return lines
  },
  insight_scan_anomalies(result, ctx) {
    const findings = Array.isArray(result.findings) ? result.findings : []
    const max = (ctx && ctx.limits && ctx.limits.anomalyItems) || 8
    const lines = findings.slice(0, max).map((f) => {
      const where = [f.dimension, f.period].filter(Boolean).join(' · ')
      const sev = SEVERITY_CN[f.severity] || f.severity || '中'
      return `- [${sev}] ${f.kindLabel || f.kind}${where ? `（${where}）` : ''}：${clip(f.detail || '', 80)}`
    })
    if (!lines.length) lines.push('- （没有发现异常）')
    if (result.warnings && result.warnings.length) {
      for (const w of result.warnings.slice(0, 3)) lines.push(`- 注意：${clip(w, 100)}`)
    }
    return lines
  },
  insight_list_rows(result) {
    const rows = Array.isArray(result.rows) ? result.rows : []
    return [`- 取到 ${rows.length} 行（limit 上限 ${result.limit || '—'}）`]
  },
  insight_filter_rows(result) {
    const rows = Array.isArray(result.rows) ? result.rows : []
    return [`- 筛出 ${rows.length} 行`]
  },
};

/** 一句话摘要（进调用轨迹的 detail 列）。 */
function summarizeResult(method, result) {
  if (!result || typeof result !== 'object') return ''
  if (Array.isArray(result.items)) return `${result.items.length} 项`
  if (Array.isArray(result.findings)) return `${result.findings.length} 条发现`
  if (Array.isArray(result.rows)) return `${result.rows.length} 行`
  if (typeof result.total === 'number') return `共 ${result.total}`
  return ''
}

/* ---------------------------------------------------------------------------
 * 分析设定落到报告：行业视角节 + 报告种类的要点节 + 篇幅裁剪
 * ------------------------------------------------------------------------- */

/**
 * 从能力返回里留一份结构化事实，供行业视角/报告要点/质量维度复用（不重新解析正文）。
 *
 * **第三个参数 `previous` 是关键**（D5-T-118）：原来这里按方法名后写覆盖，
 * 而同一个方法可以被两次不同的参数调用——全表列画像 `{total,returned,items:[50]}` 之后
 * 再问一次 `insight_get_column_profile{column:"月份"}`，单列返回是**扁平对象、没有 items**，
 * 于是整表画像被一次更窄的查询抹平，质量四维全体退回「没拿到列画像」。
 * 真机/真模型那一批已经拍到过这个形状（D5-T-118 的 `full` vs `nodup` 对照）。
 * 现在按「列」归并：同列后写更新那一列，新列并进来，窄查不再能清空宽查。
 *
 * 归并不了的（换了维度的第二组聚合）不硬塞进顶层——顶层保持"后写"是老消费方的兼容位
 * （要点卡与图数据都读它），前几组原样留在 `variants` 里，谁也没被丢掉。
 *
 * @param {string} method 能力方法名
 * @param {object} result 该次调用的返回
 * @param {object} [previous] 同一方法此前攒下的事实（同一轮分析内）
 */
function collectFacts(method, result, previous) {
  if (!result || typeof result !== 'object') return null
  switch (method) {
    case 'insight_summarize_dataset':
      return withVariants(
        {
          name: result.name || '',
          rows: result.rows,
          columns: result.columns,
          validRows: result.validRows,
          density: result.density,
        },
        previous,
        (v) => `dataset:${v.name}`,
      )
    case 'insight_get_column_profile':
      return mergeProfileFacts(result, previous)
    case 'insight_get_group_aggregate':
      return withVariants(
        {
          dimension: result.dimension || '',
          metric: result.metric || '',
          total: result.total,
          items: Array.isArray(result.items) ? result.items : [],
        },
        previous,
        (v) => `dimension:${v.dimension}|metric:${v.metric}`,
      )
    case 'insight_get_group_trend':
      return withVariants(
        {
          dimension: result.dimension || '',
          metric: result.metric || '',
          dateColumn: result.dateColumn || '',
          items: Array.isArray(result.items) ? result.items : [],
        },
        previous,
        (v) => `dimension:${v.dimension}|metric:${v.metric}|date:${v.dateColumn}`,
      )
    case 'insight_get_cross_tab':
      return withVariants(
        {
          bestYield: result.bestYield || null,
          items: Array.isArray(result.items) ? result.items : [],
        },
        previous,
        (v) => `cells:${v.items.length}`,
      )
    case 'insight_scan_anomalies':
      return withVariants(
        {
          findings: Array.isArray(result.findings) ? result.findings : [],
          summary: result.summary || null,
        },
        previous,
        (v) => `findings:${v.findings.length}`,
      )
    default:
      return null
  }
}

/**
 * 顶层后写 + 多份来源：把这次的结果放到顶上（兼容位），把此前各次的结果留在 `variants`。
 * 同一口径的重复调用（键相同）只更新那一份，不重复堆叠。
 */
function withVariants(fresh, previous, keyOf) {
  const list = previous && Array.isArray(previous.variants) ? previous.variants.slice() : []
  const key = keyOf(fresh)
  const at = list.findIndex((v) => keyOf(v) === key)
  if (at === -1) list.push(fresh)
  else list[at] = fresh
  return { ...fresh, variants: list }
}

/**
 * 列画像的归并：按**列名**并条目，`total/returned/fullTable` 只由全表那一次给出。
 *
 * 单列返回长这样：`{dataset, column, caliber, name, type, count, missing, distinct?, min/max/…}`；
 * 全表返回长这样：`{dataset, total, returned, items:[{name,type,count,missing,distinct?}]}`。
 * 两者的列条目取同一个形状进 `items`，覆盖面才谈得上分母（EX-07 第 4 步）。
 */
function mergeProfileFacts(result, previous) {
  const prev = previous && typeof previous === 'object' ? previous : {}
  const items = Array.isArray(prev.items) ? prev.items.map((c) => ({ ...c })).filter(Boolean) : []
  const dataset = result.dataset || prev.dataset || ''
  /* 不同数据集的事实不许并到一张表上（正常同轮分析不会遇到；遇到了就是有人跨轮复用事实表）。 */
  const sameDataset = !prev.dataset || !result.dataset || prev.dataset === result.dataset
  if (!sameDataset) items.length = 0
  const incoming = Array.isArray(result.items)
    ? result.items.map(profileItem).filter(Boolean)
    : [profileItem(result)].filter(Boolean)
  for (const item of incoming) {
    const at = items.findIndex((c) => c.name === item.name)
    if (at === -1) items.push(item)
    else items[at] = { ...items[at], ...item }
  }
  const fullTable = Array.isArray(result.items)
  const num = (v) => (typeof v === 'number' ? v : null)
  return {
    dataset,
    items,
    total: num(result.total) !== null ? num(result.total) : num(prev.total),
    returned: num(result.returned) !== null ? num(result.returned) : num(prev.returned),
    /* 本轮是否真做过**全表**画像：只有做过，才谈得上"整张表都看过了"。 */
    fullTable: fullTable || Boolean(prev.fullTable),
    /* 逐列补查过哪些列（超出全表覆盖面的那部分），供覆盖说明与追问溯源。 */
    columnQueries: (Array.isArray(prev.columnQueries) ? prev.columnQueries.slice() : []).concat(
      fullTable ? [] : incoming.map((i) => i.name),
    ),
  }
}

/** 一条列画像结果（整表条目或单列扁平对象）→ 归一化的列条目。 */
function profileItem(source) {
  if (!source || typeof source !== 'object') return null
  const name = source.name || source.column || ''
  if (!name) return null
  const item = {
    name,
    type: source.type || 'text',
    count: source.count,
    missing: source.missing || 0,
  }
  if (typeof source.distinct === 'number') item.distinct = source.distinct
  return item
}

/** 严重度计数（异常能力的 summary 已经给了就优先用它）。 */
function severityCounts(anomaly) {
  if (anomaly && anomaly.summary) {
    return {
      high: anomaly.summary.high || 0,
      medium: anomaly.summary.medium || 0,
      low: anomaly.summary.low || 0,
      total: anomaly.summary.total,
    }
  }
  const findings = (anomaly && anomaly.findings) || []
  const count = (level) => findings.filter((f) => f.severity === level).length
  return { high: count('high'), medium: count('medium'), low: count('low'), total: findings.length }
}

/** 一条缺失证据的实话（不拿猜测补）。 */
function noEvidence(what) {
  return `- 本次没有算出${what}，这一视角缺证据（不拿猜测补）。`
}

/**
 * 行业视角节：把「该行业要看什么」落到**已经算出来的事实**上。
 * 没算到的部分如实说缺证据，不编行业结论。
 */
function industrySection(brief, facts) {
  if (!brief || brief.industry === '通用') return null
  const agg = facts.insight_get_group_aggregate
  const trend = facts.insight_get_group_trend
  const anomaly = facts.insight_scan_anomalies
  const cross = facts.insight_get_cross_tab
  const profile = facts.insight_get_column_profile
  const lines = [`- 分析视角：${INDUSTRIES[brief.industry].perspective}`]

  if (brief.industry === '金融') {
    const deviations = trend
      ? trend.items.filter((i) => typeof i.deviation === 'number' && i.lastValue !== null && i.lastValue !== undefined)
      : []
    if (deviations.length) {
      const top = [...deviations]
        .sort((a, b) => Math.abs(b.deviation) - Math.abs(a.deviation))
        .slice(0, 3)
      for (const item of top) {
        lines.push(
          `- 走势偏离：${item.label} 最近一期 ${fmtNumber(item.lastValue)}（${item.lastMonth || '—'}），` +
            `较基线偏离 ${fmtPercent(item.deviation)}。`,
        )
      }
    } else {
      lines.push(noEvidence('走势偏离'))
    }
    if (anomaly) {
      const counts = severityCounts(anomaly)
      lines.push(`- 风险扫描：${counts.total} 条发现（高 ${counts.high} / 中 ${counts.medium} / 低 ${counts.low}）。`)
    } else {
      lines.push(noEvidence('异常扫描'))
    }
  } else if (brief.industry === '医疗') {
    if (profile) {
      const withMissing = profile.items.filter((c) => (c.missing || 0) > 0)
      const most = [...profile.items].sort((a, b) => (b.missing || 0) - (a.missing || 0))[0]
      lines.push(
        `- 数据质量：${profile.items.length} 列中 ${withMissing.length} 列存在缺失` +
          (most && most.missing ? `，缺失最多的是 ${most.name}（${most.missing} 个）。` : '。'),
      )
      const lowCardinality = profile.items
        .filter((c) => typeof c.distinct === 'number' && c.distinct > 0)
        .sort((a, b) => a.distinct - b.distinct)
        .slice(0, 3)
      if (lowCardinality.length) {
        lines.push(`- 取值基数：${lowCardinality.map((c) => `${c.name}=${c.distinct}`).join('、')}（基数越低越要先确认口径）。`)
      }
    } else {
      lines.push(noEvidence('列画像与缺失情况'))
    }
    if (anomaly) {
      const counts = severityCounts(anomaly)
      lines.push(`- 异常值：${counts.total} 条发现（高 ${counts.high} / 中 ${counts.medium} / 低 ${counts.low}）。`)
    } else {
      lines.push(noEvidence('异常扫描'))
    }
  } else if (brief.industry === '零售') {
    if (agg && agg.items.length) {
      const byShare = [...agg.items].sort((a, b) => (b.share ?? -1) - (a.share ?? -1))
      const top = byShare[0]
      lines.push(
        `- 结构贡献：${top.label} 合计 ${fmtNumber(top.value)}` +
          (typeof top.share === 'number' ? `（占 ${fmtPercent(top.share)}）` : '（占比不可用）') +
          `，${top.count} 行。`,
      )
      const rest = byShare.slice(1, 4)
      if (rest.length) {
        lines.push(
          `- 其余分组：${rest
            .map((x) => `${x.label} ${typeof x.share === 'number' ? fmtPercent(x.share) : fmtNumber(x.value)}`)
            .join('、')}。`,
        )
      }
    } else {
      lines.push(noEvidence('分组结构'))
    }
    if (cross && cross.bestYield) {
      lines.push(
        `- 交叉差异：行均最高的格子是 ${cross.bestYield.dimensionValue} × ${cross.bestYield.secondDimensionValue}` +
          `（${fmtNumber(cross.bestYield.yield)}，${cross.bestYield.count} 行）。`,
      )
    } else {
      lines.push(noEvidence('交叉分析'))
    }
  } else if (brief.industry === '制造') {
    if (anomaly) {
      const counts = severityCounts(anomaly)
      lines.push(`- 异常波动：${counts.total} 条发现（高 ${counts.high} / 中 ${counts.medium} / 低 ${counts.low}）。`)
      for (const f of anomaly.findings.slice(0, 2)) {
        lines.push(`- 需要先核查：${f.kindLabel || f.kind}（${f.period || '无期间'}）${clip(f.detail || '', 72)}`)
      }
    } else {
      lines.push(noEvidence('异常扫描'))
    }
    const runs = trend ? trend.items.filter((i) => i.run) : []
    if (runs.length) {
      lines.push(`- 连续走弱：${runs.slice(0, 3).map((i) => `${i.label}（${i.run.months} 期）`).join('、')}。`)
    } else {
      lines.push(noEvidence('连续走弱段'))
    }
  } else if (brief.industry === '教育') {
    if (agg && agg.items.length) {
      lines.push(
        `- 结构分布：${agg.items
          .slice(0, 5)
          .map((x) => `${x.label} ${fmtNumber(x.value)}`)
          .join('、')}。`,
      )
    } else {
      lines.push(noEvidence('分组结构'))
    }
    if (profile) {
      const lowCardinality = profile.items
        .filter((c) => typeof c.distinct === 'number' && c.distinct > 0)
        .sort((a, b) => a.distinct - b.distinct)
        .slice(0, 4)
      if (lowCardinality.length) {
        lines.push(`- 分布检查：${lowCardinality.map((c) => `${c.name}=${c.distinct} 类`).join('、')}。`)
      }
    } else {
      lines.push(noEvidence('列画像'))
    }
  }
  return { title: `行业视角（${brief.industry}）`, lines }
}

/**
 * 报告种类的要点节：同一批事实按不同报告的结构重新组织。
 * 每一句都引用已算出的事实；缺哪块证据就直说缺，不拿"正常"顶替。
 */
function reportFocusSection(brief, facts, goal, steps) {
  const type = REPORT_TYPES[brief.reportType]
  const ds = facts.insight_summarize_dataset
  const agg = facts.insight_get_group_aggregate
  const trend = facts.insight_get_group_trend
  const anomaly = facts.insight_scan_anomalies
  const profile = facts.insight_get_column_profile
  const top = agg && agg.items.length
    ? [...agg.items].sort((a, b) => (b.share ?? -1) - (a.share ?? -1))[0]
    : null
  const lines = []
  const overviewLine = ds
    ? `- 数据规模：${ds.rows} 行 × ${ds.columns} 列，有效行 ${ds.validRows}，单元格密度 ${fmtPercent(ds.density)}。`
    : null

  if (brief.reportType === '总结报告') {
    if (overviewLine) lines.push(overviewLine)
    if (top) {
      lines.push(
        `- 主要结构：${top.label} 合计 ${fmtNumber(top.value)}` +
          (typeof top.share === 'number' ? `（占 ${fmtPercent(top.share)}）` : '') +
          `，${top.count} 行。`,
      )
    }
    if (profile) {
      const numeric = profile.items.filter((c) => c.type === 'number').length
      lines.push(`- 列构成：${profile.items.length} 列（数值 ${numeric} 列、文本 ${profile.items.length - numeric} 列）。`)
    }
    if (anomaly) {
      const counts = severityCounts(anomaly)
      lines.push(`- 异常扫描：${counts.total} 条发现（高 ${counts.high} / 中 ${counts.medium} / 低 ${counts.low}）。`)
    } else {
      lines.push('- 本次流程没有包含异常扫描：异常面没有证据，不当作「没有问题」。')
    }
  } else if (brief.reportType === '会议报告') {
    if (overviewLine) lines.push(overviewLine)
    if (top) {
      lines.push(
        `- 关键指标：${top.label} 合计 ${fmtNumber(top.value)}` +
          (typeof top.share === 'number' ? `（占 ${fmtPercent(top.share)}）` : '') +
          '。',
      )
    }
    const trendItems = trend
      ? trend.items.filter((i) => i.lastValue !== null && i.lastValue !== undefined)
      : []
    if (trendItems.length) {
      lines.push(
        `- 走势：${trendItems
          .slice(0, 3)
          .map((i) => `${i.label} 最近一期 ${fmtNumber(i.lastValue)}（${i.lastMonth || '—'}）`)
          .join('；')}。`,
      )
    } else {
      lines.push('- 走势：没有可用的时间列或基线月份不足，会上不能给走势结论。')
    }
    if (anomaly) {
      lines.push(`- 风险：扫描到 ${anomaly.findings.length} 条发现，开会前建议先看「异常扫描」一节。`)
    } else {
      lines.push('- 风险：本次没有扫描异常，会上不宜给出「无风险」的结论。')
    }
  } else if (brief.reportType === '周报') {
    if (overviewLine) lines.push(overviewLine)
    const trendItems = trend
      ? trend.items.filter((i) => i.lastValue !== null && i.lastValue !== undefined)
      : []
    if (trendItems.length) {
      for (const item of trendItems.slice(0, 3)) {
        const dev = typeof item.deviation === 'number' ? `，较基线偏离 ${fmtPercent(item.deviation)}` : ''
        const run = item.run ? `，连续 ${item.run.months} 期走弱（偏离 ${fmtPercent(item.run.deviation)}）` : ''
        lines.push(`- ${item.label}：最近一期 ${fmtNumber(item.lastValue)}（${item.lastMonth || '—'}）${dev}${run}。`)
      }
    } else if (trend) {
      lines.push('- 时间列存在但基线月份不足：本期给不出走势（能力口径：基线至少覆盖 6 个月）。')
    } else {
      lines.push('- 本次流程没有包含趋势分析：周报口径缺口径数据，不当作「没有变化」。')
    }
    if (anomaly) {
      const counts = severityCounts(anomaly)
      lines.push(`- 风险与异常：${counts.total} 条发现（高 ${counts.high} / 中 ${counts.medium} / 低 ${counts.low}）。`)
    } else {
      lines.push('- 风险与异常：本次没有扫描，无法判断。')
    }
  } else if (brief.reportType === '专项分析报告') {
    lines.push(`- 分析目标：${goal && String(goal).trim() ? String(goal).trim() : '未指定（按常规流程）'}。`)
    lines.push(
      `- 本次实际调用：${steps.length} 步，失败 ${steps.filter((s) => !s.ok).length} 步（方法与耗时见调用轨迹）。`,
    )
    if (anomaly && anomaly.findings.length) {
      for (const f of anomaly.findings.slice(0, 3)) {
        lines.push(
          `- 待核查：${f.kindLabel || f.kind}（${f.period || '无期间'}）${clip(f.detail || '', 80)}`,
        )
      }
    } else if (anomaly) {
      lines.push('- 异常扫描没有发现需要核查的条目（扫描覆盖见「异常扫描」一节的口径）。')
    } else {
      lines.push('- 本次没有扫描异常；专项结论只覆盖已调用的能力，未覆盖部分不当作合格。')
    }
  }

  if (!lines.length) lines.push('- 没有足够的事实生成要点。')
  return { title: type.focusTitle, lines }
}

/** 按报告种类给数据小节排序；未登记的小节排在最后（不丢）。 */
function arrangeSections(sections, reportType) {
  const order = REPORT_TYPES[reportType].order
  const rank = (title) => {
    const index = order.indexOf(title)
    return index === -1 ? order.length + 1 : index
  }
  return sections
    .map((section, index) => ({ section, index }))
    .sort((a, b) => rank(a.section.title) - rank(b.section.title) || a.index - b.index)
    .map((entry) => entry.section)
}

/** 篇幅裁剪：先裁小节数，再裁每节条数；被裁掉的如实说一句。 */
function capSections(sections, detailName) {
  const detail = DETAIL_LEVELS[detailName]
  const kept = sections.slice(0, detail.sectionCap)
  const dropped = sections.length - kept.length
  const capped = kept.map((section) => {
    if (section.lines.length <= detail.lineCap) return section
    return {
      title: section.title,
      lines: section.lines
        .slice(0, detail.lineCap)
        .concat(`- （按「${detailName}」只列前 ${detail.lineCap} 条，共 ${section.lines.length} 条）`),
    }
  })
  return { sections: capped, dropped }
}

/* ---------------------------------------------------------------------------
 * 智能体档案与上一次分析的缓存
 * ------------------------------------------------------------------------- */

/**
 * 按档案 id 从插件清单声明的档案里挑一个（宿主不写死智能体清单）。
 * @param {Array<{id:string,name:string}>} agents 插件清单 agents 段
 * @param {string} [agentId] 想要的档案 id；缺省取清单里的第一个
 */
function pickAgentProfile(agents, agentId) {
  const list = Array.isArray(agents) ? agents : []
  if (!list.length) {
    throw new Error('插件清单没有声明任何智能体档案（agents 段）：宿主不知道该用哪个智能体')
  }
  const wanted = agentId && String(agentId).trim() ? String(agentId).trim() : list[0].id
  const matches = list.filter((a) => a && a.id === wanted)
  if (matches.length === 0) {
    throw new Error(`未知的智能体档案：${wanted}（当前插件声明的档案：${list.map((a) => a.id).join('、')}）`)
  }
  /* 同名档案不该走到这里：出口（registry.listAgents）已按通道择优去重（D3-D-048）。
   * 真出现了就是有人绕过出口自己拼了一份列表——此时静默取第一个 = 谁赢取决于列表顺序，
   * 而调用方看不见这个决定。宁可报错说清是哪两个插件在抢，也不要"看起来能用"。 */
  if (matches.length > 1) {
    throw new Error(
      `智能体档案 id「${wanted}」在传入的列表里出现 ${matches.length} 次` +
        `（来自：${matches.map((a) => `${a.pluginId || '?'}/${a.transport || '?'}`).join('、')}）：` +
        '宿主不知道该用哪一份。请走 registry.listAgents()（它按真身优先去重），不要自己拼档案列表',
    )
  }
  return matches[0]
}

/* 上一次分析的缓存：追问要在「刚才算出来的数」上作答，而不是重算一遍。
 * 键 = 数据集 + 档案；进程内内存缓存（引擎重启即丢，重启后追问会退回重算路径）——
 * 这一条口径来自 D3-D-035，EX-07 不改它，只补两件它原来没有的东西：
 *   ① 每轮除了展示用的 sections，还留一份**内部快照**（完整证据 + 配置 + 覆盖面），
 *      这样"报告按篇幅裁掉的小节"在追问时仍然答得出，而不是改口说"没算过"；
 *   ② 有条可测的上限。快照比原来的 sections 大（多了一份 facts 与各步证据参数），
 *      进程内无界增长是负债；到顶就丢最旧的一轮，被丢的那轮下一次追问走重跑、
 *      如实标 reused=false——与引擎重启同一口径，不假装还能复用。
 * 只增不改：不落地成持久化报告库（D3-D-035 明写"进程内"，D12 EX-07 第 8 步同样禁止）。 */
const ANALYSIS_CACHE = new Map()

/** 进程内保留的轮数上限（超出后驱逐最旧的一轮）。 */
const ANALYSIS_CACHE_LIMIT = 8

function analysisKey(datasetId, agentId) {
  return `${datasetId || ''}::${agentId || ''}`
}

/**
 * 记下一次分析的产出，供后续追问直接取用。
 *
 * @param {string} datasetId 数据集编号
 * @param {string} agentId 智能体档案编号
 * @param {object} analysis 交给界面/归档的那份结果（原样，不夹带快照）
 * @param {object} [snapshot] 内部分析快照（buildSnapshot() 产出）：只留在进程内，
 *   不进结果 JSON、不进日志、不进报告归档——它是"宿主知道自己算过什么"的那一份。
 */
function rememberAnalysis(datasetId, agentId, analysis, snapshot) {
  ANALYSIS_CACHE.set(analysisKey(datasetId, agentId), {
    analysis,
    snapshot: snapshot || null,
    storedAt: new Date().toISOString(),
  })
  while (ANALYSIS_CACHE.size > ANALYSIS_CACHE_LIMIT) {
    // Map 保持插入序 ⇒ 第一个就是最旧的一轮（同一轮被重跑会 set 到队尾，符合"最近一次"）。
    const oldest = ANALYSIS_CACHE.keys().next().value
    ANALYSIS_CACHE.delete(oldest)
  }
  return analysis
}

/**
 * 取上一次分析的产出；没有则返回 null。
 * 返回的是结果 + 内部快照的**浅合并视图**（`snapshot` 只在追问里用，不回流到能力出口）。
 */
function recallAnalysis(datasetId, agentId) {
  const entry = ANALYSIS_CACHE.get(analysisKey(datasetId, agentId))
  if (!entry) return null
  if (!entry.snapshot) return entry.analysis
  return { ...entry.analysis, snapshot: entry.snapshot }
}

/** 清空进程内快照（门禁与单测用；线上没有调用方，也不暴露成能力参数）。 */
function clearAnalysisCache() {
  ANALYSIS_CACHE.clear()
  return ANALYSIS_CACHE.size
}

/** 当前缓存的轮数（诊断与测试用，不返回内容）。 */
function analysisCacheSize() {
  return ANALYSIS_CACHE.size
}

/**
 * 一条能力返回 → **证据行**（追问用的"完整可问信息"）。
 *
 * 与报告小节的区别只在篇幅：小节按详尽程度裁（简要一节三条），证据按最宽档取全量。
 * 同一把 SUMMARIZERS、同一份格式化函数 ⇒ 追问里的数字与报告里的数字同源，不会各算一遍。
 */
function evidenceLines(method, result, params) {
  const summarizer = SUMMARIZERS[method]
  if (!summarizer || !result || typeof result !== 'object') return []
  try {
    // 详尽档 = 最宽的条目上限；证据面不该被展示篇幅截断（展示裁剪仍按用户选的档位）。
    return summarizer(result, { params: params || {}, limits: DETAIL_LEVELS['详尽'] }) || []
  } catch {
    return []
  }
}

/**
 * 内部分析快照（D12 EX-07 第 2 步）。
 *
 * 形状：分析身份（analysisId/配置快照）+ 成功步骤的 method+params+证据 + 覆盖面 + 展示小节。
 * **不从模型正文反向抽事实**——证据来自宿主自己收到的能力返回（evidenceLines 派生），
 * 正文那一支只留在 sections 里给展示用。两者同源不同工，与 P2-3 的口径一致。
 */
function buildSnapshot(input) {
  const evidence = (Array.isArray(input.evidence) ? input.evidence : []).map((e) => ({
    method: e.method || '',
    label: e.label || '',
    title: e.title || '',
    params: e.params || null,
    lines: Array.isArray(e.lines) ? e.lines : [],
  }))
  const facts = input.facts && typeof input.facts === 'object' ? input.facts : {}
  const coverage = profileCoverage(facts.insight_get_column_profile)
  const generatedAt = input.generatedAt || new Date().toISOString()
  const snapshot = {
    snapshotVersion: 1,
    analysisId: `${input.agentId || ''}::${input.datasetId || ''}::${generatedAt}`,
    generatedAt,
    config: {
      datasetId: input.datasetId || '',
      datasetName: input.datasetName || '',
      agentId: input.agentId || '',
      agentName: input.agentName || '',
      goal: input.goal || '',
      brief: input.brief || null,
      roles: input.roles || null,
      rolesSource: input.rolesSource || '',
      engine: input.engine && input.engine.transport
        ? { transport: input.engine.transport, model: input.engine.model || '', backend: input.engine.backend || '' }
        : null,
    },
    /** 每一步成功的调用：方法名 + 实际参数 + 由返回派生的证据行（追问就问这些）。 */
    evidence,
    facts,
    /** 覆盖面分母（列画像查了几列 / 表共有几列）：质量与追问的范围说明都读它。 */
    coverage: {
      columnsChecked: coverage.covered,
      columnsTotal: coverage.total,
      fullTableProfiled: coverage.fullTable,
      complete: coverage.complete,
    },
    /** 展示用小节（按详尽程度裁剪后的那一份）。 */
    sections: Array.isArray(input.sections) ? input.sections : [],
    calls: input.calls || 0,
    failed: input.failed || 0,
    /** 体量自证：快照只在进程内，长度写出来给交接与容量判断用（不写正文内容）。 */
    sizeChars: 0,
  }
  /* 上界要说得出，不能靠感觉：一轮快照 ≈ 证据行 + facts，都不含原表数据（原表在数据集里）。
   * 这个数随结果留在进程内，D6 用它核对"缓存 × 上限"是否还在可接受范围。 */
  snapshot.sizeChars = JSON.stringify(snapshot).length
  return snapshot
}

/* ---------------------------------------------------------------------------
 * 报告组装
 * ------------------------------------------------------------------------- */

/** 中文序号（一、二、三…）：超过十位就退回阿拉伯数字，不硬凑。 */
const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
function cnNum(n) {
  if (n >= 1 && n <= 10) return CN_NUM[n - 1]
  if (n > 10 && n < 20) return `十${CN_NUM[n - 11]}`
  return String(n)
}

const SECTION_TITLES = {
  insight_get_column_profile: '列画像',
  insight_summarize_dataset: '数据概览',
  insight_get_group_aggregate: '分组聚合',
  insight_get_group_trend: '趋势分析',
  insight_get_cross_tab: '交叉分析',
  insight_scan_anomalies: '异常扫描',
  insight_list_rows: '数据行浏览',
  insight_filter_rows: '数据行筛选',
};

/** 报告抬头里的列角色回显（短标签；只写有值的角色）。 */
const ROLE_SHORT = { metric: '指标', dimension: '维度', secondDimension: '第二维度', dateColumn: '时间' };

function describeRoles(roles, source) {
  const values = roles || {};
  const parts = [];
  for (const role of Object.keys(ROLE_SHORT)) {
    if (values[role]) parts.push(`${ROLE_SHORT[role]}=${values[role]}`);
  }
  if (!parts.length) return '';
  return `列角色：${parts.join('｜')}（${source === 'user' ? '用户确认' : '自动挑选'}）`;
}

/**
 * 把一次分析的产出组装成中文报告（纯文本，行首用【】标小节，便于客户端逐行渲染）。
 *
 * **抬头与正文分开返回**（D3-D-049）：抬头是执行口径（数据集/设定/执行体/提示词指纹），
 * 正文才是结论与证据。界面把要点摆最前、抬头收进「口径与依据」，用户先看到"发现了什么"，
 * 想核对时再展开。`text` 仍是两者原样拼接，老调用方拿到的一字不差。
 *
 * @param {object} input
 * @returns {{header: string, body: string, text: string}}
 */
/**
 * 本轮模型用量的一行小结（批 M-1，D7-T-MIKA-3）。
 *
 * 三条实话分开说：**没调模型**（规则路径 / 未经模型）、**调了但服务商没报 token**、
 * **调了也报了**。缺读数的格子留空而不是写 0——把"没测到"印成"没花钱"是本批最忌的那格（**M3-C-079**）。
 * 不传 `modelUsage`（旧调用方、直接调 `buildReportParts` 的判据）就不写这一行，不猜。
 *
 * **这一行的"本轮"必须自带范围**（批 BA / D7 `T-MODEL-HEADER-SCOPE-1`，立案 **D5-T-283**）：
 * 批 AX 的对账判据拿"抬头说的次数"与"台账某窗口内的行数"比，可那两个窗口从来不是一回事——
 * 抬头的次数是**这一次分析**的窗口（引擎里 `runStartedAt → 交报告那一刻`），而判据当时数的是
 * **驱动那一段观察窗**（第十六轮读到 `差额 +7` 就是这个：那 7 行是整段走查的账，抬头那份报告只是其中一次分析）。
 * 于是"两句各自绿"其实可能只是两个"本轮"不同范围，而产物里没有任何地方能把它分开。
 * 修法不是放宽判据、也不是把差额豁免掉，是**让界面把口径说出来**：跟着这一行印出窗口边界
 * （UTC ISO，秒级以下也留着——台账每行的 `at` 就是同一把钟上的毫秒，能直接比）。
 * 引擎没交窗口时不猜一个"今天"或"这一轮"，明写"未声明"，让读的人和判据都看得见这一格缺什么。
 */
function modelUsageLine(modelUsage) {
  if (!modelUsage || typeof modelUsage !== 'object') return ''
  const win = modelUsage.window && typeof modelUsage.window === 'object' ? modelUsage.window : {}
  const iso = (ms) => (Number.isFinite(Number(ms)) ? new Date(Number(ms)).toISOString() : '')
  const fromIso = iso(win.fromMs)
  const toIso = iso(win.toMs)
  /* 分隔符由拼接处给（` · `），这一句自己**不带**前导点：模型那一支把它塞进 `parts` 走 join，
   * 另两支直接附在整句后面——带前导点的那一版会印出「…败 0） ·  · 本轮口径=…」（批 BA 冒烟当场读到）。 */
  const scopeClause = fromIso && toIso
    ? `本轮口径=这一次分析 ${fromIso} → ${toIso}（台账每行的时刻与这两端是同一把钟）`
    : '本轮口径=未声明（引擎没交出这一次分析的窗口边界 ⇒ 这一行的"本轮"范围无法与任何台账窗对上）'
  /* 台账整块关着（`DATAINSIGHT_MODEL_USAGE=0`）时，"几次"是**没记到**而不是零次。规则替身那一支
   * 本来就一次都没跑，说「这一轮没有模型调用」是实话；模型那一支照说就成了假话——跑了十二次
   * 而抬头说没跑（M3-C-079 忌的那格）。所以调用方在关着时把 `calls` 交回 null，这里分开说。 */
  if (modelUsage.calls === null) {
    return `本轮模型：这一轮走的是模型，但用量台账没开（DATAINSIGHT_MODEL_USAGE=0）——次数、token、耗时都没记到，不等于零次 · ${scopeClause}`
  }
  if (!Number.isFinite(Number(modelUsage.calls))) return ''
  /* 与引擎侧 `model-usage.js:observed()` 同一条挡法：`Number(null) === 0`，
   * 直接判 isFinite 会把"没报"当成"报了 0"，报告里就印出一个字面量 null（本批判据当场逮到）。 */
  const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v))
  const calls = num(modelUsage.calls) || 0
  if (calls === 0) return `本轮模型：这一轮没有模型调用（走的是规则替身路径，或分析未经模型） · ${scopeClause}`
  const parts = [`本轮模型：${calls} 次（成 ${num(modelUsage.ok) || 0} / 败 ${num(modelUsage.failed) || 0}）`, scopeClause]
  const tokens = num(modelUsage.tokens)
  const unknown = num(modelUsage.tokensUnknown) || 0
  parts.push(tokens === null ? `token 未报（${unknown || calls} 笔）`
    : `token ${tokens}${unknown ? `（另有 ${unknown} 笔未报）` : ''}`)
  const ttft = num(modelUsage.ttftAvg)
  const ms = num(modelUsage.msAvg)
  parts.push(ttft === null ? '首次反馈 未观测' : `首次反馈 ${ttft}ms`)
  parts.push(ms === null ? '平均整次 未观测' : `平均整次 ${ms}ms`)
  return parts.join(' · ')
}

function buildReportParts(input) {
  const { profile, datasetId, goal, datasetName, sections, steps, degraded, engine, brief, prompt, promptSpec, dropped, body, roles, rolesSource, modelUsage } = input
  const header = []
  header.push(`【${profile.name} · ${brief.reportType} · ${datasetName || datasetId}】`)
  header.push(`分析目标：${goal && goal.trim() ? goal.trim() : '（未指定，按该智能体的常规流程分析）'}`)
  header.push(`数据集：${datasetId}${datasetName ? `（${datasetName}）` : ''}`)
  const roleLine = describeRoles(roles, rolesSource)
  if (roleLine) header.push(roleLine)
  header.push(
    `分析设定：行业=${brief.industry}｜报告种类=${brief.reportType}｜详尽程度=${brief.detail}`,
  )
  header.push(`行业视角：${INDUSTRIES[brief.industry].perspective}`)
  header.push(`报告结构：${REPORT_TYPES[brief.reportType].structure}`)
  /* 用了哪几份领域知识包写在抬头（批 L-3）：读者要能看出这一轮的行业口径来自哪份随包/自补文本，
   * 而不是以为模型天生会讲这一行。命中为零也照实说一句——"没参考"同样是事实；
   * 但 promptSpec 整个不在（旧快照、直接调用）时不猜，这一行干脆不写。 */
  if (promptSpec) {
    const picked = Array.isArray(promptSpec.knowledge) ? promptSpec.knowledge : []
    header.push(picked.length
      ? `参考知识：${picked.map((k) => `《${k.title || k.id}》（${k.id}@${k.sha8}）`).join('、')}`
      : '参考知识：本轮没有命中任何领域知识包（不预设行业经验，按数据本身说话）')
  }
  /* 本轮模型的一行小结（批 M-1）：用时、来回次数、token、首次反馈都要在正文看得见，
   * 不能只躺在 JSON 里等人展开。 */
  const usageLine = modelUsageLine(modelUsage)
  if (usageLine) header.push(usageLine)
  if (engine && engine.transport) {
    header.push(`执行体：${engineLabel(engine)}`)
    /* 回落要说在报告里，不能只藏在 JSON：用户显式开了模型后端却拿到规则报告，
     * 报告抬头必须自己讲清楚为什么（界面悄悄换一副样子是这套口径最忌的形状）。 */
    if (engine.note) header.push(`执行说明：${String(engine.note)}`)
  }
  if (prompt) {
    const version = promptSpec ? `v${promptSpec.version} · sha256 ${promptSpec.sha256.slice(0, 12)}…` : '版本未记录'
    header.push(
      `交给智能体的提示词：${prompt.length} 字（${version}，随结果 prompt 字段返回，界面可展开核对）`,
    )
  }

  const lines = []
  let index = 1
  if (body && String(body).trim()) {
    /* 模型执行体直接产出报告正文：不再由宿主按小节拼装（拼装会覆盖模型自己的结构），
     * 但抬头、调用轨迹与结尾口径仍由宿主统一写——执行体换的那一半必须与原口径同形。 */
    lines.push(String(body).trim())
    lines.push('')
  } else {
    for (const section of sections) {
      lines.push(`${cnNum(index)}、${section.title}`)
      for (const line of section.lines) lines.push(line)
      lines.push('')
      index += 1
    }
    if (dropped > 0) {
      lines.push(`（按「${brief.detail}」省略了 ${dropped} 个数据小节；切换详尽程度可看全。）`)
      lines.push('')
    }
  }

  if (degraded) {
    lines.push(`${cnNum(index)}、没能完成的部分`)
    lines.push('- 有能力调用失败（见调用轨迹）。报告里只写已经算出来的部分，失败原因如实列出，没有拿猜测补。')
    lines.push('')
    index += 1
  }

  /* 轨迹的定语按执行体如实写：模型路径才是"自己挑"；规则替身是按预设顺序调，
   * 写成"自己挑"就是把替身装扮成模型智能体（T-AGENT-4 口径二）。
   * 模型路径有**两条**通道（批 E-1 之后）：Studio 与真跑那条 `openai_compatible` 都是模型在挑工具，
   * 只认 studio 的话，真跑那一份报告会被说成"按预设顺序调用"——把模型的选择写成宿主的安排，
   * 方向与上面那条错正好相反，同样是假话。 */
  const traceBy =
    engine && (engine.transport === 'studio' || engine.transport === 'openai_compatible')
      ? '智能体自己挑的'
      : '按预设顺序调用的'
  lines.push(`${cnNum(index)}、调用轨迹（${traceBy}，你没有手动触发）`)
  for (const step of steps) {
    const mark = step.ok ? '成功' : '失败'
    lines.push(`${step.index}. ${step.label}（${step.method}）· ${mark} · ${step.ms}ms${step.detail ? ` · ${step.detail}` : ''}`)
    if (!step.ok && step.error) lines.push(`   失败原因：${clip(step.error, 160)}`)
    if (DETAIL_LEVELS[brief.detail].includeStepParams && step.params && Object.keys(step.params).length) {
      lines.push(`   参数：${JSON.stringify(step.params)}`)
    }
  }
  lines.push('')
  lines.push(`（本报告由${engineName(engine)}生成：数字全部来自上面这些能力调用，结论只做事实陈述。）`)
  const headerText = header.join('\n')
  const bodyText = lines.join('\n')
  return { header: headerText, body: bodyText, text: `${headerText}\n\n${bodyText}` }
}

/** 老调用方拿全文。 */
function buildReport(input) {
  return buildReportParts(input).text
}

/**
 * 结论要点：只从**已经算出来的事实**里挑，不新增一次能力调用，也不编结论。
 *
 * 这是"先给结论、再给证据"的那一半：报告正文仍然逐条摆事实，但用户打开报告时
 * 先看到四张卡——规模多大、结构偏向谁、有没有异常、走势如何。每一句都能在正文的
 * 对应小节里找到出处；哪块没算到就不摆哪张卡，不拿"看起来正常"顶替（口径同 §4）。
 */
function deriveHighlights(facts) {
  const list = []
  const ds = facts.insight_summarize_dataset
  if (ds) {
    list.push({
      title: '数据规模',
      detail: `${fmtNumber(ds.rows)} 行 × ${fmtNumber(ds.columns)} 列，有效行 ${fmtNumber(ds.validRows)}（密度 ${fmtPercent(ds.density)}）`,
      tone: 'info',
    })
  }
  const anomaly = facts.insight_scan_anomalies
  if (anomaly) {
    const counts = severityCounts(anomaly)
    list.push({
      title: '异常扫描',
      detail: counts.total
        ? `${counts.total} 条发现（高 ${counts.high} / 中 ${counts.medium} / 低 ${counts.low}）`
        : '扫描覆盖内没有发现异常',
      tone: counts.total ? (counts.high > 0 ? 'warn' : 'info') : 'good',
    })
  }
  const agg = facts.insight_get_group_aggregate
  if (agg && agg.items.length) {
    const top = [...agg.items].sort((a, b) => (b.share ?? -1) - (a.share ?? -1))[0]
    list.push({
      title: '主要结构',
      detail: `${top.label} 合计 ${fmtNumber(top.value)}` +
        (typeof top.share === 'number' ? `（占 ${fmtPercent(top.share)}）` : '') +
        `，${top.count} 行`,
      tone: 'info',
    })
  }
  const trend = facts.insight_get_group_trend
  if (trend && trend.items.length) {
    const usable = trend.items.filter((i) => i.lastValue !== null && i.lastValue !== undefined)
    const run = usable.find((i) => i.run)
    if (run) {
      list.push({
        title: '走势',
        detail: `${run.label} 连续 ${run.run.months} 期${run.run.direction || '走弱'}（偏离 ${fmtPercent(run.run.deviation)}）`,
        tone: 'warn',
      })
    } else if (usable.length) {
      const first = usable[0]
      const dev = typeof first.deviation === 'number' ? `，较基线偏离 ${fmtPercent(first.deviation)}` : ''
      list.push({
        title: '走势',
        detail: `${first.label} 最近一期 ${fmtNumber(first.lastValue)}（${first.lastMonth || '—'}）${dev}`,
        tone: 'info',
      })
    } else {
      list.push({ title: '走势', detail: '基线月份不足，走势不成立（能力口径：至少覆盖 6 个月）', tone: 'neutral' })
    }
  }
  const profile = facts.insight_get_column_profile
  if (profile && profile.items.length) {
    const missing = profile.items.filter((c) => (c.missing || 0) > 0)
    if (missing.length) {
      const worst = [...missing].sort((a, b) => (b.missing || 0) - (a.missing || 0))[0]
      list.push({
        title: '数据质量',
        detail: `${missing.length} 列有缺失，最多的是 ${worst.name}（${worst.missing} 个）`,
        tone: 'warn',
      })
    } else {
      /* 要点卡与质量维度共用同一套覆盖口径（EX-07 第 4 步）：
       * "50 列均无缺失"是对整张表的断言，而全表画像最多只返回 50 列——没覆盖到的列
       * 不能说成没问题。覆盖不全时这句改成带分母的"已检 N / 共 M"，语气也从 good 收成 neutral。 */
      const coverage = profileCoverage(profile)
      list.push({
        title: '数据质量',
        detail: coverage.positive(`${profile.items.length} 列均无缺失`),
        tone: coverage.complete ? 'good' : 'neutral',
      })
    }
  }
  return list.slice(0, 4)
}

/**
 * 报告内嵌图的数据（P1-7）：只从**已算出的事实**取点，最多两张（结构 + 最近一期）。
 *
 * 图的形状由数据决定：分组聚合 → 条形；各分组最近一期 → 条形。
 * 折线要的是「同一组逐期序列」，而趋势能力返回的只有最近一期与偏离（没有月度序列），
 * 硬画一条线就是编数据——这条缺口如实留在 D9 的后续项里，不在这里补。
 * 客户端只按 points 画，不再自己解析报告文本（数字与正文同源）。
 */
function deriveCharts(facts) {
  const charts = []
  /* 标签必须是真业务标签（D12 EX-11 第 8 步）：`String(item.label)` 在 label 缺省时得到字面量
   * "undefined"，它非空、能通过"有标签就画"的旧闸 ⇒ 图上会多出一根叫 undefined 的柱子，
   * 读图的人会把"这里没有名字"当成一个组。空值转成的字符串不是名字：不画，也不换个说法冒充。
   * 名单与客户端 ChartShapes.PlaceholderLabels 同一份口径（形状层与引擎不各立一套）。 */
  const PlaceholderLabels = new Set(['', 'undefined', 'null', 'nan', 'n/a', 'na', '—', '-', '–'])
  const isRealLabel = (label) => {
    if (label === null || label === undefined) return false
    return !PlaceholderLabels.has(String(label).trim().toLowerCase())
  }
  const toPoint = (label, value, share) => {
    const point = { label: String(label).trim(), value, display: fmtNumber(value) }
    if (typeof share === 'number') point.share = share
    return point
  }
  /* 列名缺省时不编一个"看起来像列名"的词（EX-13 收尾挂账，2026-10-29 改）：
   * `dimension` / `metric` 是能力**原样回显的真实列名**（`insight_get_group_aggregate` 返回
   * 里的 `dimension: params.dimension`，`insight_get_group_trend` 返回 `dataset.columns[dimIndex]`），
   * 缺了就是"这一轮没说清按哪列分的"。原来写 `|| '分组'` / `|| '合计'` / `|| '指标'` /
   * `|| '最近一期'`，界面（`Charts.kt` 的「结构对比 · <valueColumn>」与读屏等价物）会把一个
   * **数据集里不存在的列名**当成轴名念出来——比空着更坏，因为读的人无从分辨。
   * 与 `engineLabel` 的第三种说法「未标注执行体」同一口径：不知道就说不知道。 */
  const UNLABELED_DIMENSION = '未标注分组列'
  const UNLABELED_METRIC = '未标注指标列'
  const agg = facts.insight_get_group_aggregate
  if (agg && Array.isArray(agg.items)) {
    const points = agg.items
      .filter((item) => item && isRealLabel(item.label) && typeof item.value === 'number' && Number.isFinite(item.value) && item.value >= 0)
      .slice(0, 12)
      .map((item) => toPoint(item.label, item.value, item.share))
    if (points.length >= 2) {
      charts.push({
        id: 'structure',
        title: `结构分布 · ${agg.dimension || UNLABELED_DIMENSION}`,
        kind: 'bar',
        labelColumn: agg.dimension || UNLABELED_DIMENSION,
        valueColumn: agg.metric || UNLABELED_METRIC,
        points,
      })
    }
  }
  const trend = facts.insight_get_group_trend
  if (trend && Array.isArray(trend.items)) {
    const points = trend.items
      .filter((item) => item && isRealLabel(item.label) && typeof item.lastValue === 'number' && Number.isFinite(item.lastValue) && item.lastValue >= 0)
      .slice(0, 12)
      .map((item) => toPoint(item.label, item.lastValue))
    if (points.length >= 2) {
      charts.push({
        id: 'trend-latest',
        title: `各分组最近一期 · ${trend.metric || UNLABELED_METRIC}`,
        kind: 'bar',
        labelColumn: trend.dimension || UNLABELED_DIMENSION,
        valueColumn: trend.metric || UNLABELED_METRIC,
        points,
      })
    }
  }
  return charts.slice(0, 2)
}

/** 执行体的中文名（报告抬头）：三种执行体各一个说法，不把模型装扮成插件、也不反过来。 */
function engineLabel(engine) {
  if (!engine || !engine.transport) return '未标注执行体'
  if (engine.transport === 'local') return '本地规则替身（无模型推理）'
  if (engine.transport === 'studio') {
    /* `engine.model` 为空 = 那一轮没带模型名（`resolveModelPreference` 在档案没声明、
     * 通道也没给值时返回空串）。原来写 `|| 'auto'`，抬头就变成「Step Studio 模型（auto…）」——
     * 把一个**没说的**名字说成具体某个模型（EX-13 收尾挂账）。`auto` 确实是通道里的缺省 id，
     * 但那是"通道会怎么选"，不是"这一轮标了什么"，两者不许在纸面上混成一个（D3-D-047：
     * model 是偏好，不是实况）。同一句里的协议版本用 `?` 占位，本来就是"没说"的形状，不改。 */
    const modelNote = engine.model || '模型名未标注'
    return `Step Studio 模型（${modelNote}，执行协议 v${engine.loopProtocolVersion || '?'}）`
  }
  /* 真跑那条通道（批 E-1 把它接进了产品能力面）：以前它落到下面那支 catch-all，
   * 抬头于是写「真实插件（openai_compatible）」——把"模型在执行"说成"插件在执行"。
   * 那时它只被门禁消费，这句措辞缺口作为偏差留在门禁里留痕；现在能力面真的走这条路，
   * 说法就必须有自己的那一支（D3-D-052 的诚实标注口径：执行体是谁，抬头就写谁）。
   * `model` 为空同样不许编一个名字——与上面 studio 那一支同一个规则。 */
  if (engine.transport === 'openai_compatible') {
    const realModelNote = engine.model || '模型名未标注'
    return `真实模型（${realModelNote}，执行协议 v${engine.loopProtocolVersion || '?'}）`
  }
  return `真实插件（${engine.transport}）`
}

function engineName(engine) {
  if (!engine || !engine.transport) return '未标注的执行体'
  if (engine.transport === 'local') return '宿主内置的规则替身'
  if (engine.transport === 'studio') return 'Step Studio 模型（经本地能力循环）'
  /* 与 engineLabel 同一支：真跑通道的名字要说得出"模型"与"协议"，不能借插件那一格。 */
  if (engine.transport === 'openai_compatible') return '真实模型（OpenAI 兼容，经本地能力循环）'
  return '智能体插件'
}

/* ---------------------------------------------------------------------------
 * 主流程
 * ------------------------------------------------------------------------- */

/**
 * 跑一次自主分析。
 *
 * @param {object} options
 * @param {object} options.profile 智能体档案（id/name/focus/…）
 * @param {string} options.datasetId 要分析的数据集
 * @param {string} [options.goal] 分析目标（自然语言）
 * @param {Function} options.call 注入的能力调用：async (method, params) => {ok, result|error}
 * @param {Function} [options.describe] 注入的能力声明查询：(method) => decl|null
 * @param {object} [options.engine] 执行体信息（{transport}），用于报告里标明真身/替身
 * @param {object} options.promptAsset 已载入的提示词资产（prompt-spec.js），
 *   必需：缺资产就报错，不退回内嵌字符串
 * @returns {Promise<object>} {agentId, agentName, datasetId, goal, brief, prompt, promptSpec, report, steps, calls, failed, degraded, generatedAt}
 */
async function runAgent(options) {
  const { profile, datasetId, goal, call, describe, engine, promptAsset } = options
  const brief = normalizeBrief(options.brief || {})
  const roleOverride = normalizeRoleOverride(options.roles)
  const limits = DETAIL_LEVELS[brief.detail]
  /* 本轮模型用量的小结起点（批 M-1）：取**这一次分析**的窗口，不按天、不按进程——
   * 报告抬头要说的是"这次跑成什么样"，与设置页那行"今天跑了多少"是两个问题。 */
  const runStartedAt = Date.now()
  const steps = []
  const sections = []
  const evidence = []
  const facts = {}
  let failed = 0
  let datasetName = null

  const invoke = async (method, params) => {
    const startedAt = Date.now()
    const decl = typeof describe === 'function' ? describe(method) : null
    const label = (decl && decl.displayName) || method
    let outcome
    try {
      outcome = await call(method, params)
    } catch (e) {
      outcome = { ok: false, error: e && e.message ? e.message : String(e) }
    }
    const ms = Date.now() - startedAt
    const step = {
      index: steps.length + 1,
      method,
      label,
      ok: Boolean(outcome && outcome.ok),
      ms,
      detail: '',
      error: outcome && outcome.ok ? '' : (outcome && outcome.error) || '未知失败',
      params,
    }
    if (step.ok) {
      step.detail = summarizeResult(method, outcome.result)
      /* 传 previous：同一个方法的第二次调用（更窄的参数）不再抹掉第一次的宽查（D5-T-118）。 */
      facts[method] = collectFacts(method, outcome.result, facts[method])
      const summarizer = SUMMARIZERS[method]
      const body = summarizer ? summarizer(outcome.result || {}, { params, limits }) : []
      if (body.length) sections.push({ title: SECTION_TITLES[method] || label, lines: body })
      /* 快照的证据位：与报告小节同一把 summarizer、同一份格式化，只是不按详尽程度裁
       * （EX-07 第 2 步）——"报告没显示"与"没算过"是两件事，追问要分得开。 */
      evidence.push({
        method,
        label,
        title: SECTION_TITLES[method] || label,
        params,
        lines: evidenceLines(method, outcome.result, params),
      })
    } else {
      failed += 1
    }
    steps.push(step)
    return outcome
  }

  // ① 摸底：列画像（智能体得先知道表长什么样，才谈得上选维度/指标）
  const profileOutcome = await invoke('insight_get_column_profile', { datasetId })
  let roles = { metric: null, dimension: null, secondDimension: null, dateColumn: null }
  /* 列名是知识包相关性的判据（声明了 keywords 的包要求列里真出现相关字段）；
   * 列画像没成时留空数组——不相干的包就不进提示词，而不是"全塞进去赌一把"。 */
  let columnNames = []
  if (profileOutcome && profileOutcome.ok) {
    const items = (profileOutcome.result && profileOutcome.result.items) || []
    columnNames = items.map((item) => String((item && item.name) || '')).filter(Boolean)
    /* 用户确认的角色优先，但必须落在真实列上（列存在、类型对得上）；
     * 校验不过就抛错，不静默退回自动挑选——"我选的没生效"比"报错"更难查。 */
    validateRoleOverride(roleOverride, items)
    roles = { ...chooseRoles(items), ...roleOverride }
  } else if (Object.keys(roleOverride).length) {
    /* 列画像失败时没有可校验的权威；用户确认过的角色照用，让后续能力自己把关。 */
    roles = { ...roles, ...roleOverride }
  }
  const rolesSource = Object.keys(roleOverride).length ? 'user' : 'auto'

  // ①b 摸底：数据集概览（顺带把数据集名取回来——报告抬头要写名字，不是编号）
  const summaryOutcome = await invoke('insight_summarize_dataset', { datasetId })
  if (summaryOutcome && summaryOutcome.ok && summaryOutcome.result) {
    datasetName = summaryOutcome.result.name || datasetName
  }

  // ①c 生成提示词：三轴选择 + 数据事实 + 可用能力，交给智能体执行
  /* 工具面的权威只有一处：runtime-shared.agentTools()（D3-D-047）。档案声明了 tools 就按
   * tools 走，没声明才退回 focus（老清单兼容位）。规则替身不像模型那样自己挑工具，
   * 所以"执行序列 = 白名单的声明顺序"；两者都缺时保持既有行为（只调概览），不新增缺省。 */
  const declaredTools = agentTools(profile)
  const focus = declaredTools.length ? declaredTools : ['insight_summarize_dataset']
  const capabilityMethods = [...new Set(['insight_get_column_profile', 'insight_summarize_dataset', ...focus])]
  const capabilities = capabilityMethods.map((method) => {
    const decl = typeof describe === 'function' ? describe(method) : null
    return { method, displayName: (decl && decl.displayName) || '' }
  })
  /* 领域知识包（批 L-3）：按行业/报告种类（必要时再看列名）挑出这一轮真用得上的纯文本口径。
   * 挑中的每一份都随结果交出（id + sha 前 8 位）——"报告参考了哪些行业口径"要能被核对，
   * 而不是让读者以为模型天生就知道。 */
  const knowledge = selectPacks(loadPacks().packs, brief, columnNames, {
    industries: Object.keys(INDUSTRIES),
    reportTypes: Object.keys(REPORT_TYPES),
  }, goal)
  const prompt = composePrompt({ profile, datasetId, datasetName, goal, brief, roles, roleOverride, capabilities, promptAsset, knowledge })
  const promptSpec = {
    ...promptAsset.spec,
    renderedSha256: sha256Text(prompt),
    knowledge: knowledge.chosen.map((pack) => ({
      id: pack.id,
      title: escapeInline(pack.title, 60),
      sha8: pack.sha256.slice(0, 8),
      chars: pack.chars,
      origin: pack.origin,
    })),
    knowledgeUnmatched: knowledge.unmatched,
  }

  // ② 按档案的 focus 逐条调用（参数自动填；缺列就如实失败）
  const called = new Set(['insight_get_column_profile', 'insight_summarize_dataset'])
  for (const method of focus) {
    if (called.has(method)) continue // 已经在①里调过，不重复调
    called.add(method)
    const decl = typeof describe === 'function' ? describe(method) : null
    const filled = fillParams(decl, roles, datasetId)
    if (filled.missing.length) {
      // 缺列就不调（调了也是白调）——如实记一条失败
      const startedAt = Date.now()
      steps.push({
        index: steps.length + 1,
        method,
        label: (decl && decl.displayName) || method,
        ok: false,
        ms: Date.now() - startedAt,
        detail: '',
        error: `数据集中没有可用的${filled.missing.join('、')}列（列画像里找不到合适的列）`,
        params: {},
      })
      failed += 1
      continue
    }
    await invoke(method, filled.params)
  }

  // ③ 数据集名（概览能力顺带交出来）
  for (const section of sections) {
    if (section.title === '数据概览') {
      const line = section.lines.find((l) => l.startsWith('- 数据集「'))
      if (line) {
        const match = line.match(/「(.+?)」/)
        if (match) datasetName = match[1]
      }
    }
  }

  /* ④ 按报告种类排序 + 按详尽程度裁剪，再插入行业视角与要点节。
   * 顺序：数据概览 → 行业视角 → 数据小节（报告种类序）→ 报告要点 → 轨迹。 */
  const arranged = arrangeSections(sections, brief.reportType)
  const capped = capSections(arranged, brief.detail)
  const reportSections = capped.sections.slice()
  const industry = industrySection(brief, facts)
  if (industry) {
    const overviewIndex = reportSections.findIndex((section) => section.title === '数据概览')
    reportSections.splice(overviewIndex >= 0 ? overviewIndex + 1 : 0, 0, industry)
  }
  /* 质量维度紧跟数据概览（P1-6）：三态逐条写进正文，未检查的维度也写——
   * "没查"与"查了没问题"在纸面上必须长得不一样。 */
  const quality = qualitySection(facts)
  if (quality) {
    const overviewIndex = reportSections.findIndex((section) => section.title === '数据概览')
    reportSections.splice(overviewIndex >= 0 ? overviewIndex + 1 : 0, 0, quality)
  }
  reportSections.push(reportFocusSection(brief, facts, goal, steps))

  /* 本轮模型用量的小结（批 M-1）：窗口起点是这次分析的开始，不是进程启动、不是今天零点。 */
  const modelUsage = windowSummary({ fromMs: runStartedAt, toMs: Date.now() })
  const reportParts = buildReportParts({
    profile,
    datasetId,
    goal,
    datasetName,
    sections: reportSections,
    steps,
    degraded: failed > 0,
    engine,
    brief,
    prompt,
    promptSpec,
    dropped: capped.dropped,
    roles,
    rolesSource,
    /* 本轮模型用量（批 M-1）：从台账按窗口算——报告抬头要说的是"这次跑成什么样"，
     * 与设置页那行"今天跑了多少"是两个问题，所以不复用日汇总。 */
    modelUsage,
  })

  /* 内部快照（EX-07 第 2 步）：追问读它，不读裁剪后的展示小节。
   * 只在进程内流转——ability 交给客户端前会抹掉（见 stragent_generate_report 的 stripSnapshot）。 */
  const generatedAt = new Date().toISOString()
  const snapshot = buildSnapshot({
    agentId: profile.id,
    agentName: profile.name,
    datasetId,
    datasetName: datasetName || '',
    goal,
    brief,
    roles,
    rolesSource,
    engine,
    facts,
    evidence,
    sections: reportSections,
    calls: steps.length,
    failed,
    generatedAt,
  })

  return {
    agentId: profile.id,
    agentName: profile.name,
    datasetId,
    datasetName: datasetName || '',
    goal: goal || '',
    brief,
    prompt,
    promptSpec,
    /* 本轮模型用量（批 M-1）：与报告抬头那一行同源，客户端要显就显、不显也不丢事实。 */
    modelUsage,
    report: reportParts.text,
    /* 抬头与正文分开给（D3-D-049）：界面先摆要点与正文，抬头收进可展开的「口径与依据」，
     * 老客户端只读 report 也一字不差。 */
    reportHeader: reportParts.header,
    reportBody: reportParts.body,
    highlights: deriveHighlights(facts),
    /* 列角色、质量三态与内嵌图数据（P1-2 / P1-6 / P1-7）：都由本轮已算出的返回派生，
     * 客户端只负责排版；老客户端不读这些字段也一字不差（增量字段）。 */
    roles,
    rolesSource,
    quality: qualityDimensions(facts),
    charts: deriveCharts(facts),
    steps,
    sections: reportSections,
    calls: steps.length,
    failed,
    degraded: failed > 0,
    snapshot,
    generatedAt,
  }
}

/**
 * 追问：把一次自动分析的结果，按问题里的关键词挑出相关小节作答。
 * 追问**不调模型**——它给的是「从刚才那份分析里挑出与问题相关的部分」。
 * 但那份分析是谁写的得跟着实况说（缺陷 G）：模型驱动的报告不能在追问卡里自称规则替身。
 */
/**
 * 追问的三个"问题主题" → 该问哪条能力、报告里对应哪一节、没算过时怎么说。
 *
 * 匹配顺序沿用历史行为（走势 → 异常 → 列画像），改顺序等于改判据。
 * `method` 是快照证据的键，`title` 是老口径（按节名找）的键——两条都在，
 * 前者管"这一轮到底算过没有"，后者管"没带快照的老调用方还能答"。
 */
const FOLLOWUP_TOPICS = [
  {
    re: /趋势|走势|涨跌|拐点|环比/,
    method: 'insight_get_group_trend',
    title: '趋势分析',
    label: '走势',
    none: '- 这一问要看走势，但刚才没有算出走势（可能数据集里没有可解析的时间列）。',
  },
  {
    re: /异常|突变|波动|塌陷|缺口/,
    method: 'insight_scan_anomalies',
    title: '异常扫描',
    label: '异常',
    none: '- 这一问要看异常，但刚才没有扫描出异常（或没做这项检测）。',
  },
  {
    re: /列|字段|画像|类型|缺失/,
    method: 'insight_get_column_profile',
    title: '列画像',
    label: '列画像',
    none: '- 这一问要看列画像，但刚才没有拿到列画像。',
  },
]

/**
 * 快照里这一项的已算出证据。
 * 返回 null = 这一轮没有这项调用的证据（该说"没算过"）；
 * 返回数组（可能为空）= 这一轮调过（那就不许说"没拿到"，即便返回里没可复述的条目）。
 */
function followupEvidence(snapshot, method) {
  if (!snapshot || !Array.isArray(snapshot.evidence)) return null
  const hits = snapshot.evidence.filter((e) => e && e.method === method)
  if (!hits.length) return null
  const lines = []
  for (const hit of hits) {
    for (const line of Array.isArray(hit.lines) ? hit.lines : []) lines.push(line)
  }
  return lines
}

function buildFollowup(input) {
  const { profile, question, analysis, answerSections } = input
  const q = String(question || '').trim()
  /* 快照优先（EX-07 第 5 步）：报告小节是按详尽程度裁过的展示品，追问不能拿展示品当"算过没有"的证据。
   * 模型那一轮的 sections 只有「模型智能体报告」一节（正文不分节），按节名去找「列画像」必然找不到——
   * 于是把真调出来的结果说成"没拿到"，这是假阴性（D5-T-090 那张截图就是它）。 */
  const snapshot = analysis && analysis.snapshot && Array.isArray(analysis.snapshot.evidence)
    ? analysis.snapshot
    : null
  const ownSections = Array.isArray(analysis.sections) ? analysis.sections : []
  const sections = Array.isArray(answerSections) && answerSections.length ? answerSections : ownSections
  const lines = []
  lines.push(`【${profile.name} · 追问】`)
  lines.push('')
  lines.push(`问题：${q || '（未填问题）'}`)
  if (analysis.brief) {
    lines.push(
      `沿用设定：${analysis.brief.industry} · ${analysis.brief.reportType} · ${analysis.brief.detail}`,
    )
  }
  const topic = q ? FOLLOWUP_TOPICS.find((t) => t.re.test(q)) : null
  if (topic) {
    const evidence = followupEvidence(snapshot, topic.method)
    /* 「算过但没显示」与「没算过」是两件事：前者从证据里补，后者如实说没算。
     * 证据与报告小节同一把 summarizer、同一份格式化 ⇒ 两边数字必然同源。 */
    const scopeTail = `答案取自那一轮已经算出的结果，${FOLLOWUP_NO_MODEL}`
    if (evidence && evidence.length) {
      lines.push(...evidence)
      if (!sections.some((s) => s && s.title === topic.title)) {
        /* 「报告里没显示」有两个原因，措辞不能混：规则那一轮是**篇幅裁掉**的，
         * 模型那一轮是**正文根本不分节**的——对模型报告说"被简要裁掉"是编出来的解释。 */
        const detail = (analysis.brief && analysis.brief.detail) || '所选'
        lines.push(
          analysis.engine && analysis.engine.transport && analysis.engine.transport !== 'local'
            ? `- （模型那一轮写的正文不分节，所以报告里没有单独的「${topic.title}」一节；上面这些是那一轮真实调用返回里算出的证据，追问没有重算。）`
            : `- （上面这些在刚才那份报告里被「${detail}」的篇幅裁掉了，所以正文没显示；这里把那一轮算出的补给你，没有重算。）`,
        )
      }
      lines.push('')
      lines.push(`（${followupScopeNote(analysis.engine, scopeTail)}）`)
    } else if (evidence) {
      lines.push(`- 这一问要看${topic.label}：那一轮调过，但那次返回里没有可复述的条目（不是没算，是没算出条目）。`)
    } else {
      const s = sections.find((x) => x && x.title === topic.title)
      if (s) {
        lines.push(...(Array.isArray(s.lines) ? s.lines : []))
        lines.push('')
        lines.push(`（${followupScopeNote(analysis.engine, scopeTail)}）`)
      } else {
        lines.push(topic.none)
      }
    }
  } else {
    lines.push(`- 下面是刚才那份分析的全部内容（${followupScopeNote(analysis.engine)}）：`)
    for (const s of sections) {
      lines.push(`· ${s.title}`)
      lines.push(...(Array.isArray(s.lines) ? s.lines : []))
    }
  }
  lines.push('')
  lines.push(`（调用轨迹共 ${analysis.calls} 步，其中失败 ${analysis.failed} 步；追问本身没有额外调用能力。）`)
  return lines.join('\n')
}


/**
 * 追问兜底行里那句"这份内容是怎么来的"。
 *
 * 原来这里硬写「规则替身不做模型推理」，而模型驱动的那一轮，同一张追问卡上的标签是
 * 「Step Studio 模型 · auto」——一句话自己跟自己打架（真机 2026-10-27 截图铁证）。
 * 执行体是谁就怎么说；不管是谁，追问都不再叫模型这一条不变。
 * `tail` 只改后半句的口径（按主题作答时说"取自已算出的结果"，全量兜底时说"没点名的也一并给"），
 * 前半句按执行体走的那段永远不变。
 */
const FOLLOWUP_NO_MODEL = '追问这一问没有再调用模型'

function followupScopeNote(engine, tail) {
  const note = tail || `${FOLLOWUP_NO_MODEL}，问题里没点名的部分也一并给出来`
  /* 没带 engine 段 ≠ 规则替身。那是"这一轮的执行体没说"（旧引擎留下的结果、或引擎重启前
   * 存进缓存的那一份）。`engineLabel` / `engineName` 早就各有第三种说法「未标注…」，
   * 这句必须跟它们同一个口径，否则 unknown 就被说成"知道、而且是替身"（EX-13 第 4 步）。
   * 后半句那条不变量（追问这一问不再调用模型）与执行体是谁无关，三支都保留。 */
  if (!engine || !engine.transport) {
    return `执行体未标注（那次分析的结果里没有 engine 段）；${note}`
  }
  if (engine.transport === 'local') {
    return `执行体是规则替身，不做模型推理；${note}`
  }
  return `这份报告由${engineName(engine)}写出；${note}`
}

/**
 * 模型路径实际用的模型名（D3-D-047：`model` 是**偏好**，不是实况）。
 * 档案声明了就用它，没声明沿用通道缺省；返回什么都不代表"这一轮真跑了模型"——
 * 执行体标注仍由 `engine.backend` 决定。
 */
function resolveModelPreference(profile, channelModel) {
  const wanted = profile && typeof profile.model === 'string' ? profile.model.trim() : ''
  return wanted || channelModel || ''
}

/**
 * 模型循环的**宿主预算**按详尽程度分档（D3-D-052）：简要 8 / 标准 10 / 详尽 12。
 *
 * 口径：步数是成本也是噪声——"详尽"要多算几项，给满 12；"简要"只需要看规模与结构，
 * 8 步足够。档案自己声明的 `maxSteps` 仍只能在这条线**之下**再收窄（resolveStepBudget
 * 的唯一裁决），从不放宽。分档表只有这一份，能力与门禁都从这里取，不各抄一套。
 */
const DETAIL_STEP_BUDGETS = Object.freeze({ 简要: 8, 标准: 10, 详尽: 12 })

function detailStepBudget(detailName) {
  return DETAIL_STEP_BUDGETS[detailName] || DETAIL_STEP_BUDGETS['标准']
}

/**
 * 模型循环的步数预算（D3-D-047 / D3-D-052）：档案声明只能**收窄**宿主上限，不能放宽。
 * 缺省、非整数、非正数都退回宿主上限——宿主上限是硬顶，越界在注册时已由 schema 判非法，
 * 这里再兜一次是让"绕过注册直接喂档案"的调用方也拿不到超预算的循环。
 */
function resolveStepBudget(profile, hostCap) {
  const cap = Number.isInteger(hostCap) && hostCap > 0 ? hostCap : 1
  const declared = profile && Number.isInteger(profile.maxSteps) && profile.maxSteps > 0 ? profile.maxSteps : 0
  return declared ? Math.min(declared, cap) : cap
}

module.exports = {
  runAgent,
  buildFollowup,
  chooseRoles,
  fillParams,
  normalizeRoleOverride,
  validateRoleOverride,
  roleConstraintsFor,
  checkRoleConstraints,
  observedRoles,
  buildReport,
  buildReportParts,
  modelUsageLine,
  engineLabel,
  deriveHighlights,
  deriveCharts,
  collectFacts,
  qualityDimensions,
  qualitySection,
  pickAgentProfile,
  rememberAnalysis,
  recallAnalysis,
  clearAnalysisCache,
  analysisCacheSize,
  ANALYSIS_CACHE_LIMIT,
  evidenceLines,
  buildSnapshot,
  normalizeBrief,
  composePrompt,
  resolveModelPreference,
  resolveStepBudget,
  DETAIL_STEP_BUDGETS,
  detailStepBudget,
  fmtNumber,
  fmtPercent,
  PARAM_ROLE,
  ROLE_SHORT,
  INDUSTRIES,
  REPORT_TYPES,
  DETAIL_LEVELS,
  DEFAULT_BRIEF,
};
