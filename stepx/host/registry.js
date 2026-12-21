/* =============================================================================
 * STEPX · 宿主侧插件注册 / 分发运行时（零依赖 · DataInsight 预留接口的运行时实现）
 *
 * 这是「万物皆插件」架构在宿主侧的运行时落地：宿主不再把能力写死，而是
 *   - 按插件清单（plugin-manifest）动态注册插件，清单里的每条 ability 必须能在 abilities/ 找到真实实现；
 *   - 提供 search(query) 跨插件发现能力、exec(method, params) 跨插件分发执行，
 *     信封与 stepx/server.js 完全一致（{ok,result} / {ok:false,error}，HTTP 无关）。
 *
 * 生产态插件登记权威源（按 registerAll() 优先级）：
 *   1) web/capability.json.includes.plugins —— Web 参考实现的权威槽位（冻结 web/ 内，当前为空）；
 *   2) 仓库根 DataInsight.capability.json —— 宿主工程自带的生产态声明（与 capability 槽位同形状）；
 *   3) 开发期 —— 自动发现 host/manifests/ 下所有插件（等价于生产态，便于本地演示）。
 *
 * 设计约束（与 stepx 全栈铁律一致）：零第三方依赖；不修改冻结的 web/。
 * 本模块只读 capability.json / DataInsight.capability.json / manifests/，不写。
 *
 * 插件通道（manifest.transport.type）：
 *   - local（默认）：进程内按 abilities[].ref 载入实现（宿主实现 / DEV 替身）；
 *   - mcp：经 MCP Streamable HTTP（JSON-RPC 2.0）对接**真实插件**——
 *     端点 {baseUrl}{mcpPath}（插件默认 http://127.0.0.1:7787/mcp），Bearer 鉴权
 *     （token 只从环境变量 transport.tokenEnv 读，不入库）；能力实现由插件的
 *     tools/list 映射而来，上层 search/exec/超时/参数校验语义与 local 完全一致。
 * ============================================================================= */
const fs = require('node:fs')
const path = require('node:path')
const {
  typeOf,
  validateParams,
  confirmGate,
  publicShape,
  agentTools,
  agentToolsDeclared,
  agentTransportRank,
  dedupeAgentProfiles,
} = require('../lib/runtime-shared')
const { mcpToolsList, mcpToolsCall, createStdioMcpClient } = require('../lib/mcp-client')
const { withCode, codeOf, missingEnvMessage, missingEnvFailure } = require('../lib/error-code')
const { normalizeLiveness } = require('../lib/liveness')

const CONTRACT_DIR = path.join(__dirname, '..', 'contract')
const ABILITY_SCHEMA = JSON.parse(fs.readFileSync(path.join(CONTRACT_DIR, 'ability.schema.json'), 'utf8'))
const PLUGIN_SCHEMA = JSON.parse(fs.readFileSync(path.join(CONTRACT_DIR, 'plugin-manifest.schema.json'), 'utf8'))
const CAPABILITY_PATH = path.join(__dirname, '..', '..', 'web', 'capability.json')
/* 仓库根的生产态插件声明槽位（宿主工程自带，与 web/capability.json 的
 * includes.plugins 同形状）：正式宿主包读自己的同形状槽位即可完成生产态登记，
 * 无需解冻 web/。原先放在 stepx/host/plugins.json，已提升至此（见 D3-D-007）。 */
const PROJECT_CAPABILITY_PATH = path.join(__dirname, '..', '..', 'DataInsight.capability.json')
const ABILITIES_DIR = path.join(__dirname, '..', 'abilities')
/* 宿主侧插件注册目录：把一份 plugin-manifest JSON 丢进这里，宿主即自动发现并
 * 注册（等价于生产态「宿主读 capability.json.includes.plugins 列出的插件并注册」，
 * 但本目录可写、不触碰冻结的 web/，用于开发期演示同一机制）。 */
const MANIFESTS_DIR = path.join(__dirname, 'manifests')

/* ---------------------------------------------------------------------------
 * 极简 JSON Schema 子集校验（零依赖）。仅覆盖契约用到的关键字：
 * type（含 integer）/ const / pattern / enum / minLength / minItems /
 * exclusiveMinimum / minimum / maximum / uniqueItems /
 * required / properties / additionalProperties:false / items
 *
 * minimum / maximum / uniqueItems 与 type:"integer" 是为 agents 段补的（D3-D-047）：
 * `maxSteps` 声明 1–12（上限即宿主硬上限，由 agent-check 与本仓 MODEL_MAX_STEPS 对齐）、
 * `temperature` 声明 0–2、`tools` 声明不重复——**写进 schema 却没人执行的边界，正是
 * D3-D-036 抓过的那类「界面声明静默失效」**。三条都只在被声明时生效；本仓既有清单与
 * 两份 schema 里此前没有任何一处用到它们（实测全绿）。
 * ------------------------------------------------------------------------- */
function checkSchema(value, schema, at = '') {
  const errors = []
  const t = typeOf(value)
  if (schema.type === 'integer') {
    if (t !== 'number' || !Number.isInteger(value)) {
      errors.push(`${at || '<root>'}: 应为整数，实际 ${JSON.stringify(value)}`)
    }
  } else if (schema.type && t !== schema.type) errors.push(`${at || '<root>'}: 类型应为 ${schema.type}，实际 ${t}`)
  if (schema.const !== undefined && value !== schema.const)
    errors.push(`${at || '<root>'}: 必须严格等于 ${JSON.stringify(schema.const)}，实际 ${JSON.stringify(value)}`)
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value))
    errors.push(`${at || '<root>'}: 不满足 pattern ${schema.pattern}`)
  if (schema.enum && !schema.enum.includes(value))
    errors.push(`${at || '<root>'}: 不在允许枚举 ${schema.enum.join(' / ')}`)
  if (schema.minLength !== undefined && typeof value === 'string' && value.length < schema.minLength)
    errors.push(`${at || '<root>'}: 长度须 ≥ ${schema.minLength}`)
  if (schema.minItems !== undefined && Array.isArray(value) && value.length < schema.minItems)
    errors.push(`${at || '<root>'}: 条目数须 ≥ ${schema.minItems}，实际 ${value.length}`)
  if (schema.exclusiveMinimum !== undefined && typeof value === 'number' && !(value > schema.exclusiveMinimum))
    errors.push(`${at || '<root>'}: 须 > ${schema.exclusiveMinimum}`)
  if (schema.minimum !== undefined && typeof value === 'number' && !(value >= schema.minimum))
    errors.push(`${at || '<root>'}: 须 ≥ ${schema.minimum}，实际 ${value}`)
  if (schema.maximum !== undefined && typeof value === 'number' && !(value <= schema.maximum))
    errors.push(`${at || '<root>'}: 须 ≤ ${schema.maximum}，实际 ${value}`)
  if (schema.uniqueItems === true && Array.isArray(value)) {
    const seenItems = new Set()
    for (const item of value) {
      if (seenItems.has(item)) errors.push(`${at || '<root>'}: 不允许重复项，重复了 ${JSON.stringify(item)}`)
      seenItems.add(item)
    }
  }
  if (schema.required && t === 'object')
    for (const k of schema.required) if (!(k in value)) errors.push(`${at || '<root>'}: 缺少必填字段 ${k}`)
  if (schema.properties && t === 'object') {
    if (schema.additionalProperties === false)
      for (const k of Object.keys(value))
        if (!(k in schema.properties)) errors.push(`${at || '<root>'}: 不允许额外字段 ${k}`)
    for (const k of Object.keys(schema.properties))
      if (k in value) errors.push(...checkSchema(value[k], schema.properties[k], `${at}.${k}`))
  }
  /* 数组逐项校验：agents 段这类「列表里的每个对象」的形状约束就靠这条生效。
   * 不校验 items 的话，清单里写错一个档案 id（大小写/连字符）会静默通过，
   * 运行时才以「未知智能体」的形式炸——声明与实现对不上，闸门该在这里拦。 */
  if (schema.items && Array.isArray(value))
    for (let i = 0; i < value.length; i++) errors.push(...checkSchema(value[i], schema.items, `${at}[${i}]`))
  return errors
}

/* typeOf / validateParams 已抽到 lib/runtime-shared.js（server 与 host/registry 共用，单一事实源） */

/** 清单的通道标签（诊断用）：mcp 分 stdio/http 两级 */
function transportLabel(manifest) {
  const t = manifest.transport || {}
  if (t.type === 'mcp') return `mcp/${t.mode || 'http'}`
  return t.type || 'local'
}

/**
 * 结果规范化：按能力声明的 resultPolicy 截断超长文本。
 * 理由：宿主契约偏好「扁平 JSON」（宿主 README 明确不导出 5–15k 文本 blob），
 * 而插件的 agent 工具（报告/追问）天然会返回长文本——宿主侧截断并说明原文长度，
 * 既不破坏调用方的解析，也不把长 blob 塞进能力返回值。
 */
function applyResultPolicy(value, policy, method) {
  const max = typeof policy.maxChars === 'number' && policy.maxChars > 0 ? policy.maxChars : 0
  if (!max) return value
  const hint = policy.overflowHint || ''
  const walk = (v) => {
    if (typeof v === 'string') {
      if (v.length <= max) return v
      const suffix = `…（已按宿主策略截断：原文 ${v.length} 字，上限 ${max} 字${hint ? `；${hint}` : ''}）`
      return v.slice(0, max) + suffix
    }
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      const out = {}
      for (const [k, val] of Object.entries(v)) out[k] = walk(val)
      return out
    }
    return v
  }
  return walk(value)
}

function loadAbilityFile(ref) {
  const p = path.join(ABILITIES_DIR, ref)
  delete require.cache[require.resolve(p)]
  const mod = require(p)
  return Array.isArray(mod) ? mod : [mod]
}

/**
 * 能力声明的公开形状：去掉实现（exec）与来源文件，只留「调用方看得见」的字段，
 * 并把契约默认值（surface 缺省即 catalog）在出口落地成显式值。
 * displayName / surface / keywords / confirmRequired 都属于公开面——
 * 界面靠它们把能力讲成人话、并决定这条能力摆在目录里还是被收进内置功能。
 * 与 server.js 的宿主能力面共用 lib/runtime-shared.publicShape（单一事实源）。
 */
function publicAbility(a) {
  return publicShape(a)
}

/**
 * 宿主插件注册表。插件（如 str-agent）经 plugin-manifest 注册，宿主据此
 * 跨插件 search / exec。transport 仅作声明记录，真实分发在宿主进程内完成
 * （local 经 bridge 调本机插件；http 调 baseUrl；此处统一为进程内分发以证明模型）。
 */
class HostRegistry {
  constructor(options = {}) {
    /** @type {Map<string, {manifest:object, abilities:Map<string,object>}>} */
    this.plugins = new Map()
    /** @type {Set<{close:() => Promise<void>}>} stdio 传输的插件进程客户端（宿主退出时统一收尾） */
    this.stdioClients = new Set()
    /** 诊断输出（插件降级、候选择优等）：宿主启动时把「哪些能力从哪来」说清楚 */
    this.logger = typeof options.logger === 'function' ? options.logger : (msg) => console.warn(msg)
    /** 上一次 listAgents() 里被同名更高优先级盖住的档案（D3-D-048；空 = 没有撞名） */
    this.agentShadows = []
  }

  /** 只读：宿主在 capability.json.includes.plugins 中声明的插件 id 列表（权威来源 / 生产态） */
  declaredPluginIds() {
    try {
      const cap = JSON.parse(fs.readFileSync(CAPABILITY_PATH, 'utf8'))
      return (cap.includes && Array.isArray(cap.includes.plugins) && cap.includes.plugins) || []
    } catch (e) {
      return []
    }
  }

  /**
   * 扫描注册目录，返回清单（**不预装载**——MCP 候选可能不可达，要留到按优先级尝试时再装）。
   * 同一 pluginId 允许有多份清单（真身 MCP + 替身 local），按通道偏好择优。
   */
  _scanManifests(dir = MANIFESTS_DIR) {
    if (!fs.existsSync(dir)) return []
    const out = []
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
      out.push({ manifest })
    }
    return out
  }

  /**
   * 同一 pluginId 的候选清单排序：**真身优先、替身兜底**。
   * mcp（真实插件进程/服务）> http（远程服务）> local（进程内实现 / DEV 替身）。
   * 顺序读 `runtime-shared.agentTransportRank`（D3-D-048）——档案面的同 id 择优用的
   * 是同一份，避免出现「能力按这套顺序选真身、档案按那套顺序选」的双权威。
   */
  _sortCandidates(candidates) {
    return [...candidates].sort((a, b) => agentTransportRank(a.manifest) - agentTransportRank(b.manifest))
  }

  /**
   * 按「已声明插件 id 列表」从 manifests/ 解析并注册（生产态路径）。
   *
   * 产品级语义（本次新增）：
   *   - **真身优先、替身兜底**：同一 pluginId 存在多份清单时按通道偏好逐个尝试，
   *     第一个装载成功的即用（真身可用就用真身，真身不可达就退到替身）；
   *   - **插件不可达 ≠ 宿主不可用**：插件是可选组件，装载全部候选都失败时
   *     记一条警告并跳过该插件，宿主其余能力照常可用（不再整体抛错）。
   *     清单笔误由契约校验器提前拦（validate.js），不靠运行时兜。
   *
   * @param {string[]} ids  插件 id 列表（来自 web/capability.json 或仓库根 DataInsight.capability.json）
   * @param {string} src    来源名（仅用于日志/诊断）
   * @returns {Promise<string[]>} 实际注册的插件 id
   */
  async _registerDeclared(ids, src = 'declared') {
    const all = this._scanManifests()
    const registered = []
    for (const id of ids) {
      const candidates = this._sortCandidates(all.filter((x) => x.manifest.pluginId === id))
      if (candidates.length === 0) {
        this.logger(`[${src}] 声明的插件未找到对应清单：${id}（应在 host/manifests/ 提供同名 pluginId 的 manifest）`)
        continue
      }
      const reasons = []
      let done = false
      for (const candidate of candidates) {
        try {
          const impls = await this._loadImpls(candidate.manifest)
          this.registerPlugin(candidate.manifest, impls)
          const transport = (candidate.manifest.transport || {}).type
          registered.push(id)
          this.logger(
            `[${src}] 插件 ${id} 已注册（通道：${transport}${candidates.length > 1 ? `，共 ${candidates.length} 个候选按真身优先择优` : ''}）`,
          )
          done = true
          break
        } catch (e) {
          reasons.push(`${transportLabel(candidate.manifest)}：${e.message}`)
        }
      }
      if (done) {
        if (reasons.length) {
          /* 候选降级也要说清楚：产品上「能力从哪来、为什么少了」必须可见 */
          this.logger(
            `[${src}] 插件 ${id} 已退到下一候选（更高优先级的候选不可用）：\n    - ${reasons.join('\n    - ')}`,
          )
        }
      } else {
        this.logger(
          `[${src}] 插件 ${id} 暂不可用，已跳过（宿主其余能力不受影响）：\n    - ${reasons.join('\n    - ')}`,
        )
      }
    }
    return registered
  }

  /** 按 transport 类型装载能力实现（进程内 ref 或远端 MCP 工具）。 */
  async _loadImpls(manifest) {
    const transport = manifest.transport || {}
    if (transport.type === 'mcp') return this._loadMcpAbilities(manifest)
    const impls = []
    for (const ab of manifest.abilities) impls.push(...loadAbilityFile(ab.ref))
    return impls
  }

  /**
   * MCP 通道：向插件取工具目录，映射成与进程内能力**同构**的能力对象，
   * 于是上层的 search/exec/超时/参数校验逻辑对两种通道完全一致。
   *
   * 纪律（与进程内通道一致）：
   *   - **只暴露清单声明的能力**：插件多暴露的工具（如 agent 报告类 MCP 工具）不自动进宿主能力面，
   *     宿主对插件的接入是显式 opt-in；
   *   - 清单声明了插件没暴露的能力 → 直接抛错（不静默降级），错误文案带上双方的实际清单。
   */
  async _loadMcpAbilities(manifest) {
    const transport = manifest.transport || {}
    /* 两种传输共用同一套能力映射语义：
     *   mode=http  —— 独立长驻服务（127.0.0.1:7787 + Bearer）
     *   mode=stdio —— 宿主一条命令拉起的插件进程（进程随宿主生死，无需 token） */
    const client = transport.mode === 'stdio' ? createStdioMcpClient(transport) : null
    /* 整个**加载事务**都在失败清理路径里：取目录 → 校验清单与目录一致 → 映射成能力，
     * 任一步抛错都先把本轮拉起的插件进程收掉再上抛。
     * 原先只有 `toolsList()` 一步有清理，而"清单声明了插件未暴露的能力"这一支在
     * 目录取回来**之后**才抛错——进程还活着，却既没进 `stdioClients`（registry 不知道
     * 它存在）也没被关掉（没人负责它），于是每次失败注册都留下一个孤儿插件进程。
     * EX-10 第 1/4 步要证的正是这个形状，并且用变异（去 close）自证判据真的会红。 */
    try {
      const tools = client ? await client.toolsList() : await mcpToolsList(transport)
      const byName = new Map(tools.map((t) => [t.name, t]))
      const declared = (manifest.abilities || []).map((a) => a.method)
      const missing = declared.filter((m) => !byName.has(m))
      if (missing.length) {
        throw new Error(
          `[${manifest.pluginId}] 清单声明了插件未暴露的能力：${missing.join(', ')}（插件实际暴露：${
            [...byName.keys()].join(', ') || '（无）'
          }）`,
        )
      }
      const impls = declared.map((method) => {
        const tool = byName.get(method)
        const declaredItem = (manifest.abilities || []).find((a) => a.method === method) || {}
        /* 能力级依赖声明（如 agent 工具需要模型 Key）：宿主在**调用前**先查环境变量，
         * 缺失就短路报错——不去打扰插件，也不假装成功。Key 只来自环境，不入库。 */
        const requiresEnv = Array.isArray(declaredItem.requiresEnv) ? declaredItem.requiresEnv : []
        const resultPolicy = declaredItem.resultPolicy && typeof declaredItem.resultPolicy === 'object'
          ? declaredItem.resultPolicy
          : null
        return {
          method,
          description: tool.description || '',
          inputSchema: { type: 'object', properties: {}, required: [], ...(tool.inputSchema || {}) },
          timeout: declaredItem.timeout || tool.timeout || 15,
          execType: 'LOCAL',
          /* 界面声明（中文名 / 落位 / 发现词）也要跨通道带出来：MCP 的 tools/list 只给
           * name + description + inputSchema，没有这三样，所以由**清单**声明（宿主侧那份
           * str-agent.mcp.json 与替身的能力文件逐字一致）。少了它们，真身可达时安卓端
           * 会把卡片标题退回成英文 method 名、把智能体工具错摆进能力目录——不报错，
           * 只是界面变哑（D3-D-034 的承诺在两条通道上必须同构）。
           * 插件自己的工具若也声明了同名字段，以清单为准（清单是宿主的接入决定）。 */
          ...(declaredItem.displayName || tool.displayName
            ? { displayName: declaredItem.displayName || tool.displayName }
            : {}),
          ...(declaredItem.surface || tool.surface ? { surface: declaredItem.surface || tool.surface } : {}),
          ...(Array.isArray(declaredItem.keywords) && declaredItem.keywords.length
            ? { keywords: declaredItem.keywords }
            : Array.isArray(tool.keywords) && tool.keywords.length
              ? { keywords: tool.keywords }
              : {}),
          ...(declaredItem.confirmRequired === true ? { confirmRequired: true } : {}),
          /* 三级风险体系（D5-T-197）：riskLevel 优先于 confirmRequired，idKey 指定高危操作的资源标识参数 */
          ...(declaredItem.riskLevel ? { riskLevel: declaredItem.riskLevel } : {}),
          ...(declaredItem.idKey ? { idKey: declaredItem.idKey } : {}),
          /** 执行走 MCP tools/call；返回体由客户端解析成对象后交给上层 */
          async exec(params) {
            const missing = requiresEnv.filter((name) => !process.env[name])
            if (missing.length) {
              // 文案与 code 都取自 lib/error-code（唯一一份）；这里再拦一次是纵深防御，
              // 但不得写出第二个措辞——两处措辞不同就是"真身可达时界面悄悄换样子"的同族缺陷。
              throw withCode(new Error(missingEnvMessage(method, missing)), 'needs_login')
            }
            const raw = await (client ? client.toolsCall(method, params) : mcpToolsCall(transport, method, params))
            return resultPolicy ? applyResultPolicy(raw, resultPolicy, method) : raw
          },
        }
      })
      /* 成功才**移交客户端所有权**：只有走到这一行的客户端才进 registry 的收尾集合，
       * 于是"失败不留进程"与"活着的一定有人关"两件事由同一个不变式保证，
       * 不再需要（也不可能）出现"集合里没有但世上还有进程"的中间态。 */
      if (client) this.stdioClients.add(client)
      return impls
    } catch (e) {
      /* 装载失败时不留孤儿进程：只关本轮自己拉起的那一个，再原样上抛原因。
       * 收尾结果要**并进归因**而不是咽下去——"进程没关干净"和"加载失败"是两件事，
       * 只报一件就是把证据丢了。 */
      if (client) {
        let note = ''
        try {
          const outcome = await client.close()
          if (outcome && outcome.status === 'unconfirmed') {
            note = `；且本轮插件进程未确认退出（pid=${outcome.pid}，有界等待内未收到 exit）`
          }
        } catch {
          note = '；且插件进程收尾调用本身失败（见宿主日志）'
        }
        if (note) e.message = `${e.message}${note}`
      }
      throw e
    }
  }

  /** 收尾：关闭所有 stdio 传输拉起的插件进程（宿主退出/重注册时调用）。 */
  async close() {
    for (const client of this.stdioClients) {
      try {
        await client.close()
      } catch {
        /* 进程可能已退出 */
      }
    }
    this.stdioClients.clear()
  }

  /** 宿主工程自带的生产态插件声明（仓库根 DataInsight.capability.json，与
   *  web/capability.json.includes.plugins 同形状：数组或 {includes:{plugins:[]}}）。
   *  冻结 web/ 未写入 plugins 时的合规替代——正式宿主包读自己的同形状槽位。 */
  declaredProjectPluginIds() {
    try {
      const p = JSON.parse(fs.readFileSync(PROJECT_CAPABILITY_PATH, 'utf8'))
      if (Array.isArray(p)) return p
      if (p && p.includes && Array.isArray(p.includes.plugins)) return p.includes.plugins
      return []
    } catch {
      return []
    }
  }

  /**
   * 统一登记入口（推荐）：按优先级解析「应接入的插件」并注册。
   *   1) web/capability.json.includes.plugins —— 宿主 Web 参考实现声明的权威槽位（解冻写入时以其为准）；
   *   2) 仓库根 DataInsight.capability.json —— 宿主工程自带的生产态声明（与 capability 槽位同形状）；
   *   3) 开发期 —— 自动发现 manifests/ 下所有插件（等价于生产态登记，但更宽松，便于本地演示）。
   * 返回本次注册的插件 id 列表（Promise——MCP 通道需网络往返取工具目录）。
   */
  async registerAll() {
    const capIds = this.declaredPluginIds() // web/capability.json（冻结 web/ 内，当前为空）
    if (capIds.length) return this._registerDeclared(capIds, 'web/capability.json')
    const projectIds = this.declaredProjectPluginIds() // 仓库根 DataInsight.capability.json（宿主工程生产态槽位）
    if (projectIds.length) return this._registerDeclared(projectIds, 'DataInsight.capability.json')
    return this.registerFromManifests() // 开发期自动发现
  }

  /**
   * 按一份 manifest 注册插件（装载能力实现 → 校验 → 注册）。
   * 生产/开发两条路径共用此入口；MCP 通道需要网络往返，故为异步。
   * @param {object} manifest  plugin-manifest
   * @returns {Promise<string>} 注册的 pluginId
   */
  async registerPluginFromManifest(manifest) {
    const impls = await this._loadImpls(manifest)
    this.registerPlugin(manifest, impls)
    return manifest.pluginId
  }

  /**
   * 从宿主侧插件注册目录（manifests/）自动发现并注册插件。
   * 这是「万物皆插件」在宿主运行时的落地：把一份 plugin-manifest JSON 丢进
   * manifests/，宿主即按其中 abilities[].ref 载入真实实现并注册，无需改宿主代码。
   * 开发期等价于生产态「宿主按声明的插件 id 从 manifests/ 注册」；此处一次性注册全部。
   * @param {string} [dir] 注册目录，默认 MANIFESTS_DIR
   * @returns {Promise<string[]>} 本次加载并注册的插件 id 列表
   */
  async registerFromManifests(dir = MANIFESTS_DIR) {
    const all = this._scanManifests(dir)
    const byId = new Map()
    for (const x of all) {
      const list = byId.get(x.manifest.pluginId) || []
      list.push(x)
      byId.set(x.manifest.pluginId, list)
    }
    const registered = []
    for (const [id, candidates] of byId) {
      const reasons = []
      let done = false
      for (const candidate of this._sortCandidates(candidates)) {
        try {
          const impls = await this._loadImpls(candidate.manifest)
          this.registerPlugin(candidate.manifest, impls)
          registered.push(id)
          done = true
          break
        } catch (e) {
          reasons.push(`${transportLabel(candidate.manifest)}：${e.message}`)
        }
      }
      if (done) {
        if (reasons.length) {
          this.logger(`[manifests/] 插件 ${id} 已退到下一候选：\n    - ${reasons.join('\n    - ')}`)
        }
      } else {
        this.logger(`[manifests/] 插件 ${id} 装载失败，已跳过：\n    - ${reasons.join('\n    - ')}`)
      }
    }
    return registered
  }

  /** 当前已注册（即宿主此刻可发现、可分发）的插件 id 列表 */
  activePluginIds() {
    return [...this.plugins.keys()]
  }

  /** 校验单个能力对象是否符合 ability.schema（返回错误数组，空即过） */
  validateAbility(a) {
    return checkSchema(a, ABILITY_SCHEMA)
  }

  /**
   * 注册一个插件。
   * @param {object} manifest  plugin-manifest（已含 host/transport/abilities 声明）
   * @param {object[]} abilityImpls  插件实际能力实现（来自 abilities/*.js，按 manifest.abilities[].ref 载入）
   */
  registerPlugin(manifest, abilityImpls) {
    const mErrs = checkSchema(manifest, PLUGIN_SCHEMA)
    if (mErrs.length)
      throw new Error(`插件清单 ${manifest.pluginId || '?'} 不符合 plugin-manifest.schema：${mErrs.join('；')}`)

    const abilityMap = new Map()
    const declaredMethods = (manifest.abilities || []).map((x) => x.method)
    for (const a of abilityImpls) {
      const aErrs = this.validateAbility(a)
      if (aErrs.length) throw new Error(`能力 ${a.method || '?'} 不符合 ability.schema：${aErrs.join('；')}`)
      if (!declaredMethods.includes(a.method))
        throw new Error(`能力 ${a.method} 未在插件清单 manifest.abilities 中声明（契约要求声明与实现一一对应）`)
      if (abilityMap.has(a.method)) throw new Error(`能力名冲突：${a.method}`)
      abilityMap.set(a.method, a)
    }
    for (const m of declaredMethods)
      if (!abilityMap.has(m)) throw new Error(`插件清单声明了 ${m} 但无对应能力实现（ref 缺失或导出为空）`)
    if (this.plugins.has(manifest.pluginId)) throw new Error(`插件 ${manifest.pluginId} 重复注册`)

    /* requiresEnv 的权威在**清单声明**里（不在能力对象上——ability.schema 处处
     * additionalProperties:false，把宿主接线字段塞进对外声明的形状里，注册当场就该挂）。
     * 记在插件记录上，exec() 才能在通道分叉之前对 local 与 mcp 用同一道预检。 */
    const requiresEnvByMethod = new Map()
    for (const d of manifest.abilities || [])
      if (Array.isArray(d.requiresEnv) && d.requiresEnv.length) requiresEnvByMethod.set(d.method, d.requiresEnv)

    this.plugins.set(manifest.pluginId, { manifest, abilities: abilityMap, requiresEnvByMethod })
    return manifest.pluginId
  }

  /** 列表：已注册插件摘要 */
  listPlugins() {
    return [...this.plugins.values()].map((p) => ({
      pluginId: p.manifest.pluginId,
      name: p.manifest.name,
      version: p.manifest.version,
      transport: p.manifest.transport && p.manifest.transport.type,
      abilities: [...p.abilities.keys()],
    }))
  }

  /**
   * agent 侧自报的活性节奏（D3-D-058 / D7 `T-BUDGET-OWNERSHIP-1`）。
   *
   * 只在插件清单里**显式声明**过 `liveness` 时才作数：没声明就交 `declared:false`，
   * 客户端据此不判死活、只显示已用时间——它不许自编一个数来替 agent 决定"多久算死"。
   * 多个插件都声明时取注册顺序里第一个（清单是声明面，不在这里做仲裁）。
   */
  liveness() {
    for (const p of this.plugins.values()) {
      const l = p.manifest && p.manifest.liveness
      if (!l) continue
      return normalizeLiveness(l, p.manifest.pluginId)
    }
    return normalizeLiveness(null)
  }

  /**
   * 跨插件发现能力；query 为空返回全部。
   *
   * 返回的是**能力声明的公开形状**（不含 exec 实现），并带上：
   *   pluginId      —— 这条能力来自哪个插件（宿主自带的能力没有这个字段）；
   *   displayName   —— 能力自己声明的中文名（界面卡片标题）；
   *   surface       —— 能力在界面里的落位（catalog / builtin / agent）；
   *   keywords      —— 显式声明的发现词（检索面 = method + displayName + description + keywords）。
   */
  search(query) {
    const out = []
    const q = String(query || '').toLowerCase()
    for (const p of this.plugins.values()) {
      for (const a of p.abilities.values()) {
        /* D5-T-194：displayName 进检索面，用户照着界面按钮打字搜得到。 */
        const hay = `${a.method} ${a.displayName || ''} ${a.description} ${(a.keywords || []).join(' ')}`.toLowerCase()
        if (!q || hay.includes(q))
          out.push({ ...publicAbility(a), pluginId: p.manifest.pluginId })
      }
    }
    return out
  }

  /** 某条能力是否已注册（宿主据此把「插件能力」与「宿主能力」并到同一个能力面里）。 */
  has(method) {
    for (const p of this.plugins.values()) if (p.abilities.has(method)) return true
    return false
  }

  /**
   * 取一条能力的声明（公开形状）。宿主/插件据此知道「要调的能力叫什么中文名、参数怎么填」。
   * @returns {object|null}
   */
  describe(method) {
    for (const p of this.plugins.values()) {
      const a = p.abilities.get(method)
      if (a) return { ...publicAbility(a), pluginId: p.manifest.pluginId }
    }
    return null
  }

  /**
   * 已注册插件声明的**智能体档案**清单。
   *
   * 宿主不在代码里写死「有哪些智能体」——档案由插件清单的 agents 段声明，
   * 插件换了档案，宿主能力面自动跟着变（换插件不用改宿主）。
   *
   * 出口做三件事（D3-D-047 / D3-D-048）：① **原样交出**声明过的自述字段，没声明的交空值
   * （串 `''` / 数组 `[]` / 数值 `null`）——宿主不替插件把档案补齐，也不编默认值；
   * ② `focus` 由 `agentTools()` 派生（tools 优先），并用 `focusSource` 说清它是
   * 派生的还是老清单里抄来的，界面对账时能看出这一条档案升级了没有；
   * ③ 同 id 的档案按**通道择优顺序**去重（真身优先，与注册顺序无关）——被盖住的那份
   *   记进 `agentShadows`（诊断与门禁读），不静默丢弃。理由：`pickAgentProfile()` 是
   *   `list.find((a) => a.id === wanted)`，不去重时谁赢取决于注册顺序，用户看到的
   *   「默认智能体」会随清单目录变化而说不清原因地换人。
   */
  listAgents() {
    const out = []
    for (const p of this.plugins.values()) {
      const agents = Array.isArray(p.manifest.agents) ? p.manifest.agents : []
      for (const a of agents) {
        const tools = agentTools(a)
        out.push({
          id: a.id,
          name: a.name,
          summary: a.summary || '',
          kind: a.kind || '',
          systemPrompt: a.systemPrompt || '',
          tools,
          model: a.model || '',
          temperature: Number.isFinite(a.temperature) ? a.temperature : null,
          maxSteps: Number.isInteger(a.maxSteps) ? a.maxSteps : null,
          focus: tools,
          focusSource: agentToolsDeclared(a) ? 'derived-from-tools' : 'declared-focus',
          reportMethod: a.reportMethod || '',
          followupMethod: a.followupMethod || '',
          pluginId: p.manifest.pluginId,
          pluginName: p.manifest.name,
          transport: (p.manifest.transport || {}).type || 'local',
        })
      }
    }
    const deduped = dedupeAgentProfiles(out)
    this.agentShadows = deduped.shadowed
    return deduped.agents
  }

  /** 上一次 `/search`（或任意调用方）取档案时，被同名更高优先级档案盖住的条目（D3-D-048）。 */
  agentShadowReport() {
    return this.agentShadows
  }

  /**
   * 跨插件执行能力；返回标准信封 {ok,result} / {ok:false,error}（HTTP 无关）。
   *
   * 第二个参数 ctxOverrides 是宿主注入的**上下文**（可选）：
   *   call    —— 能力自己回调宿主能力的桥（智能体能力靠它自主调用宿主分析能力）；
   *   describe—— 查能力声明（知道中文名与参数）。
   * 宿主注入的 call 优先于注册表默认的「插件↔插件」调用。
   */
  async exec(method, params = {}, ctxOverrides = null) {
    let owner = null
    let ability = null
    let ownerPlugin = null
    for (const p of this.plugins.values()) {
      if (p.abilities.has(method)) {
        owner = p.manifest.pluginId
        ownerPlugin = p
        ability = p.abilities.get(method)
        break
      }
    }
    if (!ability)
      return { ok: false, code: 'unknown_method', error: `未知能力: ${method}（须先经 /search 发现，不得臆造 method 名）` }

    const invalid = validateParams(params, ability.inputSchema)
    if (invalid) return { ok: false, code: 'invalid_params', error: invalid }

    /* 危险操作的确认闸门（契约 §3 规则 5）：宿主在把请求交给任何通道之前先按**声明**拦一次。
     * 插件侧是否自保未知，所以这一道不能省——「要 confirm 才执行」不能只靠对方自觉。 */
    const unconfirmed = confirmGate(ability, params)
    if (unconfirmed) return { ok: false, code: 'invalid_params', error: unconfirmed }

    /* requiresEnv 预检放在**通道分叉之前**：原先只有 MCP 那份 loader 里检查，local
     * 清单即使声明了也没人执行——于是"同一触发条件在两条通道给出不同结论"不是靠
     * 纪律避免，而是结构上没人拦。挪到共同路径并共用 lib/error-code 的唯一文案与
     * code，两条通道才可能被同一句话判读（D3-D-043，checklist 有对应判据）。 */
    const requiresEnv = (ownerPlugin.requiresEnvByMethod.get(method)) || []
    const missingEnv = requiresEnv.filter((name) => !process.env[name])
    if (missingEnv.length) return missingEnvFailure(method, missingEnv)

    const effective = ability.timeout || 15
    const timeoutMs = effective * 1000
    let timer
    const guard = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(withCode(
          new Error(`执行超时（>${effective} 秒）。超时后平台判失败且不重试`),
          'timeout',
        )),
        timeoutMs,
      )
    })
    try {
      const runner = typeof ability.exec === 'function'
        ? ability.exec(params, this.buildContext(owner, ctxOverrides))
        : { status: 'mock', method }
      const result = await Promise.race([Promise.resolve(runner), guard])
      return { ok: true, result, pluginId: owner }
    } catch (e) {
      /* 与宿主通道同一套 code：同一触发条件在两条通道上必须给出同一个值，
       * 否则调用方会因"插件可达与否"看到不同的失败种类，不知该重试还是该问用户
       * （checklist 有一条跨通道一致性判据钉它，D3-D-043）。 */
      return { ok: false, code: codeOf(e), error: e.message }
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * 构造交给插件能力的上下文（ctx）。
   *
   * 插件能力拿到的不是「宿主内部对象」，而是一份窄接口：
   *   call(method, params) —— 调用别的能力（宿主注入的实现优先，否则走本注册表）；
   *   describe(method)    —— 查能力声明；
   *   agents             —— 本插件声明的智能体档案（插件据此挑人，不自己写死）；
   *   transport          —— 当前通道（local / mcp / http），能力据此标明自己是替身还是真身。
   */
  buildContext(pluginId, overrides = null) {
    const manifest = this.plugins.get(pluginId)?.manifest || {}
    const base = {
      pluginId,
      transport: (manifest.transport || {}).type || 'local',
      agents: this.listAgents(),
      describe: (method) => this.describe(method),
      call: (method, params) => this.exec(method, params, overrides),
    }
    return overrides ? { ...base, ...overrides } : base
  }
}

module.exports = { HostRegistry, checkSchema, validateParams, loadAbilityFile }
