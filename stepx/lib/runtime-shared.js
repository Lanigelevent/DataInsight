/* STEPX 运行时共享工具（零依赖）
 *
 * server.js（mock 能力服务器）与 host/registry.js（宿主运行时）共用的轻量工具，
 * 抽出以避免两处重复维护同一份契约口径——这是「单一事实源」：任何一方改了校验
 * 规则，另一方立即一致。
 */
function typeOf(v) {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  return typeof v
}

/* 轻量参数校验：只认 type / enum / required，多余参数一律忽略（契约 §8.4：忽略而非报错）。
 * 返回 null 表示通过；否则返回中文错误串（可直接作为 {ok:false,error} 的 error 字段）。
 *
 * 「值为 undefined 的键 = 未传」：JSON 里根本没有 undefined，走 HTTP / MCP 的调用
 * 天然不会出现它；但进程内的 ctx.call 是直接传对象，调用方把可选参数写成
 * `goal: params.goal` 时就会带出一个 undefined 键。两种通道必须同语义——
 * 否则同一次调用走 HTTP 成功、走进程内桥失败，传输方式决定成败（D5-T-051）。 */
function validateParams(params, schema) {
  const p = params === undefined || params === null ? {} : params
  if (typeOf(p) !== 'object') return 'params 必须是对象'
  const props = (schema && schema.properties) || {}
  for (const key of Object.keys(props)) {
    if (p[key] === undefined) continue
    const def = props[key]
    const t = typeOf(p[key])
    if (def.type && t !== def.type) {
      return `参数 ${key} 类型错误：要求 ${def.type}，实际传入 ${t}`
    }
    if (Array.isArray(def.enum) && !def.enum.includes(p[key])) {
      return `参数 ${key} 的取值 "${p[key]}" 不在允许范围内（${def.enum.join(' / ')}）`
    }
  }
  const missing = ((schema && schema.required) || []).filter((k) => p[k] === undefined)
  if (missing.length) return `缺少必填参数：${missing.join('、')}`
  return null
}

/* 危险操作的确认闸门（契约 §3 规则 5）。
 *
 * 三级风险体系（D5-T-197，从 dsh-go 引进）：
 *   · riskLevel = "low" 或缺失：不需要确认，直接放行
 *   · riskLevel = "medium"：需要 params.confirm === true（显式布尔，字符串不算）
 *   · riskLevel = "high"：需要 params.confirm === true 且 params.confirmId 与该能力的
 *     资源标识参数（idKey，缺省取第一个 string 类型参数）完全一致——调用方必须把
 *     "我要删的是谁"亲手再写一遍，防止复制粘贴 confirm 误删
 *
 * 向后兼容：旧能力只声明 confirmRequired: true 但没写 riskLevel ⇒ 当作 "medium"。
 * confirmRequired: false 或缺失 ⇒ 当作没声明 riskLevel。riskLevel 优先于 confirmRequired。
 *
 * 为什么由运行时执行而不是只写在能力的 exec 里：「这条能力会改动不可逆的东西」是**声明**
 * 出来的事实，判据就该由声明的持有者来执行——新能力忘了自保也仍然会被拦住。两处都保留：
 * 能力自己再查一遍，是为了换传输通道（HTTP / MCP / 直接 require）时同一道闸门仍在。
 * 只认布尔 true：字符串 "true" 不算确认（否则任意真值都能放行，确认就失去意义）。 */
const RISK_LEVELS = ['low', 'medium', 'high']

function riskLevelOf(ability) {
  if (!ability || typeof ability !== 'object') return 'low'
  if (typeof ability.riskLevel === 'string' && RISK_LEVELS.includes(ability.riskLevel)) return ability.riskLevel
  if (ability.confirmRequired === true) return 'medium'
  return 'low'
}

function confirmGate(ability, params) {
  const level = riskLevelOf(ability)
  if (level === 'low') return null
  const p = params === undefined || params === null ? {} : params
  const flag = p.confirm
  if (level === 'medium') {
    if (flag === true) return null
    return (
      `能力 ${ability.method} 是危险操作（riskLevel=medium）：必须把参数 confirm 传布尔 true 明确确认才会执行` +
      `（本次收到的是 ${JSON.stringify(flag)}）。已拒绝执行，未做任何改动`
    )
  }
  /* high：confirm 必须 true，且 confirmId 必须匹配资源标识参数 */
  if (flag !== true) {
    return (
      `能力 ${ability.method} 是高危操作（riskLevel=high）：必须把参数 confirm 传布尔 true 明确确认才会执行` +
      `（本次收到的是 ${JSON.stringify(flag)}）。已拒绝执行，未做任何改动`
    )
  }
  const idKey = ability.idKey || _firstStringParam(ability)
  const resourceId = idKey ? p[idKey] : undefined
  const confirmId = p.confirmId
  if (typeof confirmId !== 'string' || typeof resourceId !== 'string' || confirmId !== resourceId) {
    return (
      `能力 ${ability.method} 是高危操作（riskLevel=high）：除了 confirm=true，还必须把参数 confirmId` +
      `传为要操作的资源编号（${idKey || '资源标识参数'}=${JSON.stringify(resourceId)}），` +
      `本次收到的是 ${JSON.stringify(confirmId)}。高危操作要调用方亲手写出目标编号，` +
      '防止复制粘贴 confirm 误操作。已拒绝执行，未做任何改动'
    )
  }
  return null
}

function _firstStringParam(ability) {
  const props = (ability && ability.inputSchema && ability.inputSchema.properties) || {}
  for (const [k, v] of Object.entries(props)) {
    if (k === 'confirm' || k === 'confirmId') continue
    if (v && v.type === 'string') return k
  }
  return null
}

/* 能力声明的**公开形状**：去掉实现（exec）与来源文件（file），只留「调用方看得见」的字段，
 * 并把契约里写了默认值的字段**在出口落地成显式值**。
 *
 * 为什么默认值要在这里落地、而不是留给调用方各自兜底：`surface` 在契约里是可选的
 * （default: catalog），出口不给值时，安卓端 `optString("surface", CATALOG)`、体检脚本
 * `ability.surface || 'catalog'`、Kotlin 数据类的构造默认值……每个消费方都得自己抄一份
 * 「缺省即 catalog」——同一事实四处权威，早晚分叉（M3-C-025 那一族）。
 * 出口给一次显式值，消费方就只需要**读**，不需要**猜**。
 *
 * 两处 publicAbility（server.js 的宿主能力面 / host/registry.js 的插件能力面）都走这一份，
 * 于是「宿主能力与插件能力在 /search 里同构」这句话对界面声明也成立。 */
function publicShape(ability) {
  const { exec, file, ...rest } = ability || {}
  const out = { ...rest, surface: rest.surface || 'catalog' }
  /* riskLevel 是出口面：声明了就原样交出（"low" 也交——消费方不用自己推缺省），
   * 没声明但 confirmRequired=true 时补一句 riskLevel="medium"（向后兼容，消费方只看 riskLevel 就够）。 */
  if (!out.riskLevel && out.confirmRequired === true) out.riskLevel = 'medium'
  return out
}

/**
 * 智能体档案的**工具面**——唯一权威（D3-D-047）。
 *
 * 为什么要有这一份：同一件事（这个智能体能调哪些能力）原先在四处各读各的——
 * 规则替身的执行序列读 `profile.focus`、模型路径的工具目录读 `profile.focus`、
 * 界面「自带 N 个工具」读 `focus`、出口的 `focus` 直接抄清单。`tools` 出现之后，
 * 「谁优先」必须由一处回答，否则清单里同时写 tools 与 focus 时四处会读出两个不同的答案
 * （M3-C-025 那一族：同一事实多处权威，早晚分叉）。
 *
 * 规则只有一条：**`tools` 声明了就以 `tools` 为准**；没声明才退回 `focus`（老清单兼容位）。
 * 两者都没有 ⇒ 返回空数组，由调用方决定自己的缺省行为（本函数不替档案编工具面）。
 * 顺手做两件清洗：丢掉非字符串项、去重（保持声明顺序，执行序列就是它）。
 */
function agentTools(profile) {
  if (!profile || typeof profile !== 'object') return []
  const declared = Array.isArray(profile.tools) && profile.tools.length > 0 ? profile.tools : profile.focus
  if (!Array.isArray(declared)) return []
  return [...new Set(declared.filter((method) => typeof method === 'string' && method.length > 0))]
}

/** `tools` 是否被档案显式声明（决定出口的 focus 是派生值还是清单原值，D3-D-047）。 */
function agentToolsDeclared(profile) {
  return Boolean(profile && typeof profile === 'object' && Array.isArray(profile.tools) && profile.tools.length > 0)
}

/**
 * 通道的择优顺序：真身（mcp）> 远程服务（http）> 进程内实现 / DEV 替身（local）。
 *
 * 这份顺序原先只在 `registry._sortCandidates` 里有一份局部常量（**能力**注册时择优）。
 * 档案面也要回答同一个问题（同一个档案 id 出现在两份清单里时该用谁的，D3-D-048），
 * 于是「真身优先」这句话就有了两处权威——一处改 rank 一处没改，能力和档案会按两套
 * 顺序择优：界面上看到的是真身的档案、点下去调的是替身的能力（M3-C-025 那一族）。
 * 所以现在两处读同一份；认不出的通道一律排末位（宁可当它最不可信，也不给未知通道开优先）。
 */
const AGENT_TRANSPORT_RANK = { mcp: 0, http: 1, local: 2 }

/** 一份档案（或一份清单）的通道优先级；未知 / 缺省 ⇒ 末位。
 *  档案是 `transport: 'mcp'`（出口摊平过的字符串），清单是 `transport: { type: 'mcp' }`，
 *  两种写法都要认——否则同一句「真身优先」在两条路径上读出两个 rank。 */
function agentTransportRank(profileOrManifest) {
  const t = (profileOrManifest || {}).transport
  const type = typeof t === 'string' ? t : t && typeof t === 'object' && typeof t.type === 'string' ? t.type : ''
  return AGENT_TRANSPORT_RANK[type] ?? 9
}

/**
 * 同 id 档案的**确定性去重**（D3-D-048）。
 *
 * 要解决的这件事在运行时是真会发生的：注册目录时同一 pluginId 只留一份清单（真身优先），
 * 但**不同** pluginId 声明同名档案 id、或目录里混进多份带档案的清单时，
 * `agent-runtime.pickAgentProfile()` 走的是 `list.find((a) => a.id === wanted)`——
 * 谁赢取决于列表顺序，而顺序取决于注册顺序。用户的后果是「默认智能体换了」这种
 * 说不清原因的界面变化（不报错，只有对账看得见）。
 *
 * 规则三条，全部 deterministic：
 *   1. 每个 id 只留一份：按 `agentTransportRank` 择优（真身优先），**与入参顺序无关**；
 *   2. 胜者占该 id **第一次出现的位置**（不改列表次序 ⇒ 「默认档案 = 清单第一个」这条既有语义不变）；
 *   3. 同 rank 的平手保留先出现的那份，但**必须落进 `shadowed`**——平手不是「没问题」，
 *      是「两个插件在抢同一个档案名」，得让门禁与诊断看得见，不静默丢弃。
 *
 * 只做去重，不改档案内容、不补默认值（`focus` 的派生仍由 `agentTools()` 那一份说话）。
 */
function dedupeAgentProfiles(agents) {
  const list = Array.isArray(agents) ? agents : []
  const best = new Map() // id -> { profile, rank, index }（index = 该 id 首次出现的位置）
  const shadowed = []
  list.forEach((profile, index) => {
    const id = profile && typeof profile === 'object' ? profile.id : null
    if (typeof id !== 'string' || id.length === 0) {
      shadowed.push({ id: String(id ?? ''), pluginId: (profile || {}).pluginId || '', reason: '档案没有 id，无法寻址', index })
      return
    }
    const rank = agentTransportRank(profile)
    const held = best.get(id)
    if (!held) {
      best.set(id, { profile, rank, index })
      return
    }
    if (rank < held.rank) {
      best.set(id, { profile, rank, index: held.index })
      shadowed.push({
        id,
        pluginId: held.profile.pluginId || '',
        transport: held.profile.transport || '',
        reason: `被更高优先级的通道盖住（${held.profile.transport || '?'} → ${profile.transport || '?'}）`,
      })
      return
    }
    shadowed.push({
      id,
      pluginId: profile.pluginId || '',
      transport: profile.transport || '',
      reason: rank === held.rank ? '同通道等级平手，保留先注册的那份（两个插件在抢同一个档案 id）' : '已有更高优先级的同名档案',
    })
  })
  const ordered = [...best.values()].sort((a, b) => a.index - b.index)
  return { agents: ordered.map((x) => x.profile), shadowed }
}

module.exports = {
  typeOf,
  validateParams,
  confirmGate,
  riskLevelOf,
  RISK_LEVELS,
  publicShape,
  agentTools,
  agentToolsDeclared,
  AGENT_TRANSPORT_RANK,
  agentTransportRank,
  dedupeAgentProfiles,
}
