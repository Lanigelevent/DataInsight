/* =============================================================================
 * stepx/test/capability-audit.js —— 能力面体检（防「能力搜不到 / 描述不守约」复发）
 *
 * 起因：应用级模拟跑出过一个真缺陷——调用方搜「溯源」「概要」搜不到对应能力
 * （/search 只在 method + description 里匹配，描述缺调用方会用的词 = 能力不存在）。
 * 那次只补了两条能力的描述；本脚本把这条教训**系统化到全部能力**：
 *
 *   体检 1 · 检索可达（声明侧）：能力自己声明的每个 keyword 都必须实测搜得到自己
 *           ——「怎么被找到」是显式声明，不许靠描述措辞偶然命中。
 *   体检 2 · 中文名对账（D3-D-034 起新增）：README 能力表的「中文名」列必须与能力
 *           声明的 `displayName` 逐字一致，且这个词搜得到自己——界面显示给用户看的
 *           名字如果搜不到，那名字就是假的（用户照着界面打字却搜不出东西）。
 *   体检 3 · 检索可达（文档侧）：用 README 能力表「功能」列的词汇（产品自己的第二种
 *           说法，与 description 独立措辞）逐词检索，每个能力至少要被一个词命中。
 *           —— README 写得出的词，调用方就搜得到；描述与 README 措辞漂移会被抓出来。
 *   体检 4 · 描述守约：description 必须含「参数」与「返回」两段（§3.6 四要素），
 *           且长度足够（太短说明没写清用法与口径）。
 *   体检 5 · 两份清单的界面声明对账（D3-D-036 起新增）：同一 pluginId 有真身（MCP）与
 *           替身（local）两份清单——真身那份的中文名/落位/发现词只能由清单声明（MCP 的
 *           tools/list 带不出来），替身那份由 `abilities[].ref` 指向的能力文件声明。
 *           两处各写一套 ⇒ 真身可达时界面会悄悄换一副样子（不报错，只有用户发现）。
 *   体检 5b · 两份清单的**档案面**对账（D3-D-048 起新增）：5 只对账了「能力」那张脸，
 *           界面「智能体」模块的内容由 `agents[]` 决定，原来不在任何判据里——而真身那份
 *           一条档案都没声明、替身声明了 4 条。按 D3-D-011 真身优先，真身可达时档案清零，
 *           整个模块空掉。这条腿按「会被消费的那份」为基准逐字段对账，分叉一律走**登记制**
 *           闭合（新增未登记 ⇒ 红，登记已过时 ⇒ 也红），并配六种合成形状自证判据有牙。
 *
 * 用法：node stepx/test/capability-audit.js
 * 退出码：全部通过 0；有不符 1。
 * ========================================================================== */
'use strict'

// 数据集存储自 D3-D-021 起默认写盘：测试必须先把目录隔离到临时目录，
// 否则门禁每跑一次就往仓库留几份明文表格，且下次跑会读到上次的残留（假绿灯）。
require('./tmp-store');
const fs = require('node:fs')
const path = require('node:path')
const { ensureServer: startOwnedServer } = require('./harness-server')
/* 落位的契约默认值只有一份权威：出口落地的 publicShape（体检不自己再抄一次 `|| 'catalog'`）。
 * 档案的工具面同理：agentTools/agentToolsDeclared 是出口那一份，体检读它，不另抄「tools 优先」这条规则。
 * 择优顺序同理：agentTransportRank 就是 registry 装载候选用的那一份，体检读它而不抄第二张
 * rank 表——抄了就会出现「能力按一套顺序择优、档案按另一套」，而那正是这条体检要抓的缺陷
 * （M3-C-025 那一族，D3-D-048）。 */
const { publicShape, agentTools, agentToolsDeclared, agentTransportRank } = require('../lib/runtime-shared')

// 服务地址由 harness-server 现场分配（验收只测自己起的进程，D5-T-013）
let BASE = null
const README = path.join(__dirname, '..', 'README.md')

/* ─────────────────────────────────────────────────────────────────────────────
 * 档案面（agents[]）分叉登记表 · D3-D-048
 * ─────────────────────────────────────────────────────────────────────────────
 * 体检 5 的界面声明对账只比**能力**的中文名/落位/发现词；智能体档案是另一张脸，
 * 原来没人对账：真身清单（MCP）一条 `agents[]` 都没声明，替身清单声明了 4 条。
 * 按 D3-D-011 真身优先 ⇒ 真身可达时 registry 里注册的是真身那份 ⇒ 档案清零 ⇒
 * 界面「智能体」模块整块空掉。这类分叉不报错、不掉声明，只有对账才看得见。
 *
 * 为什么不直接把 4 条档案抄进真身清单：档案的自述（名字/口径/systemPrompt/工具序列）
 * 是插件仓的产品内容，本仓替插件仓声明 = 又一处权威（M3-C-025 那一族）。改动登记在
 * D7-T-XREPO-1，属插件仓侧；本仓先把「看不见」变成「有账」。
 *
 * 口径与 console-check 的 `INK_GAPS` 一致：新增未登记 ⇒ 红；登记已过时 ⇒ 也红。
 * `key` 是**逐字实况**（含两边的条数），所以真身一旦声明第一条档案，这条登记就自动
 * 失配 ⇒ 判红，逼着来把账更新或抹掉——不会有一条永远绿着的"已知问题"。
 */
const KNOWN_AGENT_DIVERGENCES = [
  {
    key: 'str_agent|one-sided|str-agent.mcp.json:0|str-agent.json:4',
    why: '真身（MCP）清单没有 agents[]，替身声明 4 条 ⇒ 真身可达时智能体模块清空',
    expiresWhen: '插件仓在真身清单里逐字声明这 4 条档案（D7-T-XREPO-1）；或本仓改成档案面不随通道择优',
    owner: 'D7-T-XREPO-1',
  },
]

/* 能力表的列位置（D3-D-034 起）：method | 中文名 | 落位 | 功能 | 关键契约点。
 * 下面按**列位置**取词，所以表头要逐字对账（见 readCapabilityVocabulary）。 */
const EXPECTED_HEADER = '| method | 中文名 | 落位 | 功能 | 关键契约点 |'

/** 从 README 能力表里取出「方法名 → 中文名 / 落位 / 功能列中文词」 */
function readCapabilityVocabulary() {
  const text = fs.readFileSync(README, 'utf8')
  const lines = text.split(/\r?\n/)
  /* 列位置写死就有「表头改了、抓错列还全绿」的风险，所以先拿表头对一次账：
   * 对不上直接判红并说清怎么改，不静默继续（静默抓错列比抓不到更坏）。 */
  if (!lines.some((l) => l.trim() === EXPECTED_HEADER)) {
    console.error(`✗ README 能力表的表头对不上（期望逐字等于「${EXPECTED_HEADER}」）`)
    console.error('  列位置一变，按列取词就会抓错列却仍然全绿；改表头请同步本脚本的 EXPECTED_HEADER。')
    process.exit(1)
  }
  const rows = []
  for (const line of lines) {
    const m = line.match(/^\|\s*`(insight_[a-z0-9_]+)`\s*\|([^|]*)\|([^|]*)\|([^|]*)\|/)
    if (!m) continue
    const method = m[1]
    const displayName = m[2].trim()
    const surface = m[3].trim().replace(/`/g, '')
    const feature = m[4]
    /* 取中文词：先按标点/空格切成短语，再在短语里取 2–8 字的中文词。
     * （直接正则切会把「返回数据集编号」砍成「返回数据集编」，切碎了反而查不准。） */
    const chunks = feature.split(/[、，,；;：:／/（）()【】\[\]｜|]+|\s+/)
    const terms = [...new Set(chunks.flatMap((c) => c.match(/[\u4e00-\u9fa5]{2,8}/g) || []))]
    rows.push({ method, displayName, surface, feature: feature.trim(), terms })
  }
  return rows
}

async function ensureServer() {
  const srv = await startOwnedServer()
  BASE = srv.base
  return srv.child
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 档案面对账（D3-D-048）——纯函数，真实清单与合成夹具走同一条判据
 * ─────────────────────────────────────────────────────────────────────────────
 * 「谁是真身」按运行时的择优顺序判（agentTransportRank：mcp > http > local，与 registry 装载候选同一份），
 * 不靠文件名字典序；界面声明那条腿比的是逐字对称的三轴，取谁当基准都不影响结论，
 * 而档案面要回答的是「用户实际看到的是哪一份」⇒ 必须以会被消费的那份为基准。
 *
 * 工具面走 `agentTools()`、`focusSource` 走 `agentToolsDeclared()`——与出口同一份派生，
 * 体检不另抄第三套「档案能调哪些能力」的口径（D3-D-047）。 */

/** 一份清单的档案面快照：id → 自述字段（字段口径 = registry.listAgents 的出口口径）。 */
function agentFace(manifest) {
  const list = Array.isArray((manifest || {}).agents) ? manifest.agents : []
  const face = new Map()
  for (const a of list) {
    if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !a.id) continue
    face.set(a.id, {
      name: a.name || '',
      kind: a.kind || '',
      summary: a.summary || '',
      systemPrompt: a.systemPrompt || '',
      tools: agentTools(a).join('|'),
      focusSource: agentToolsDeclared(a) ? 'derived-from-tools' : 'declared-focus',
      model: a.model || '',
      temperature: Number.isFinite(a.temperature) ? a.temperature : null,
      maxSteps: Number.isInteger(a.maxSteps) ? a.maxSteps : null,
      reportMethod: a.reportMethod || '',
      followupMethod: a.followupMethod || '',
    })
  }
  return face
}

/**
 * 对账一个 pluginId 的档案面：以「会被消费的那份」（排序后第一份）为基准，
 * 与其余每一份逐条比。返回分叉清单（含机器可判的 key 与给人看的 detail）与配对条数。
 */
function auditAgentFace(pluginId, entries) {
  const ranked = [...entries].sort((a, b) => agentTransportRank(a.manifest) - agentTransportRank(b.manifest))
  const primary = ranked[0]
  const primaryFace = agentFace(primary.manifest)
  const divergences = []
  let paired = 0
  for (const other of ranked.slice(1)) {
    const face = agentFace(other.manifest)
    const label = `${pluginId}：档案面（agents[]）分叉`
    if (primaryFace.size === 0 && face.size > 0) {
      divergences.push({
        key: `${pluginId}|one-sided|${primary.file}:0|${other.file}:${face.size}`,
        detail:
          `${label}——${primary.file}（transport=${(primary.manifest.transport || {}).type}，按真身优先会被消费的那份）` +
          `一条档案都没有，而 ${other.file} 声明了 ${face.size} 条 ⇒ 真身可达时界面「智能体」模块清空，` +
          `退到替身才又长出 ${face.size} 个（不报错、不掉声明，只有用户发现）`,
      })
      continue
    }
    if (primaryFace.size > 0 && face.size === 0) {
      divergences.push({
        key: `${pluginId}|one-sided|${primary.file}:${primaryFace.size}|${other.file}:0`,
        detail: `${label}——会被消费的 ${primary.file} 有 ${primaryFace.size} 条，兜底的 ${other.file} 一条没有 ⇒ 降级时模块清空`,
      })
      continue
    }
    for (const [id, ui] of face) {
      const base = primaryFace.get(id)
      if (!base) {
        divergences.push({
          key: `${pluginId}|id-missing|${primary.file}|${other.file}|${id}`,
          detail: `${label}——档案 ${id} 只在 ${other.file} 里有，${primary.file} 没有 ⇒ 真身可达时这张卡片消失`,
        })
        continue
      }
      paired++
      for (const field of ['name', 'kind', 'summary', 'systemPrompt', 'tools', 'focusSource', 'model', 'temperature', 'maxSteps', 'reportMethod', 'followupMethod']) {
        if (base[field] === ui[field]) continue
        divergences.push({
          key: `${pluginId}|field|${primary.file}|${other.file}|${id}|${field}`,
          detail:
            `${label}——${id} 的 ${field} 两份清单不一致（${primary.file}=「${base[field]}」 vs ` +
            `${other.file}=「${ui[field]}」）⇒ 界面上的档案内容会随通道可用性换一副样子`,
        })
      }
    }
  }
  return { divergences, paired }
}

/**
 * 登记制闭合：实况与账本必须**逐条相等**（多一条未登记 ⇒ 红，少一条/登记过时 ⇒ 也红）。
 * 返回待写入 findings 的字符串数组，空数组 = 账实相符。
 */
function reconcileAgentRegistry(divergences, registered = KNOWN_AGENT_DIVERGENCES) {
  const got = divergences.map((d) => d.key).sort()
  const booked = registered.map((r) => r.key).sort()
  const out = []
  const notes = new Map(registered.map((r) => [r.key, r]))
  for (const d of divergences) {
    if (!booked.includes(d.key)) {
      out.push(`${d.detail}【未登记】新增档案面分叉必须先登记（写进 KNOWN_AGENT_DIVERGENCES，说明归属与失效条件），不能让它挂在体检的绿里`)
    }
  }
  for (const key of booked) {
    if (!got.includes(key)) {
      const note = notes.get(key)
      out.push(
        `档案面登记已过时：登记表里还挂着「${note.key}」（${note.why}），但实况里这条分叉已经不存在了 —— ` +
          `要么分叉真被修掉了（请把登记一并抹掉并同步 ${note.owner}），要么 key 被改动得对不上实况（判据就此失去意义）`,
      )
    }
  }
  return out
}

/* 判据自证（M3-C-023）：合成夹具跑出来的失败单独攒着，最后并进 findings——
 * 「体检没牙」和「清单有分叉」是两类问题，报出来要能一眼分开。 */
const selfProofFailures = []
function assertAgent(cond, message) {
  if (cond) return
  selfProofFailures.push(`体检 5b（档案面）判据自证失败：${message} —— 这条腿没牙了，见 D3-D-048`)
}

async function search(query) {
  const res = await fetch(`${BASE}/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  const body = await res.json()
  return (body.results || []).map((r) => r.method)
}

function loadDescriptions() {
  const dir = path.join(__dirname, '..', 'abilities')
  const out = new Map()
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && x.startsWith('insight_'))) {
    const mod = require(path.join(dir, f))
    const ability = Array.isArray(mod) ? mod[0] : mod
    if (ability && ability.method) out.set(ability.method, ability)
  }
  return out
}

async function main() {
  console.log('== 能力面体检 ==')
  const rows = readCapabilityVocabulary()
  const descriptions = loadDescriptions()
  if (rows.length === 0) {
    console.error('✗ 从 stepx/README.md 读不到能力表（格式变了？）')
    process.exit(1)
  }
  console.log(`· 能力表条目：${rows.length} 条（来源：stepx/README.md 的「中文名 / 落位 / 功能」三列）`)

  const child = await ensureServer()
  const findings = []
  try {
    for (const row of rows) {
      const ability = descriptions.get(row.method)
      const desc = ability ? ability.description || '' : ''

      /* 体检 1 · 显式声明发现词，且每个词都实测命中（严格） */
      const keywords = (ability && ability.keywords) || []
      if (keywords.length === 0) {
        findings.push(
          `${row.method}：没有声明 keywords ——「怎么被找到」必须是显式声明，否则只能靠描述措辞偶然命中（不可测）`,
        )
      } else {
        const broken = []
        for (const kw of keywords) {
          const methods = await search(kw)
          if (!methods.includes(row.method)) broken.push(kw)
        }
        if (broken.length) {
          findings.push(
            `${row.method}：声明的发现词 ${broken.join('、')} 实测搜不到它 —— ` +
              `（这些词是调用方会用的，搜不到等于能力不存在）`,
          )
        } else {
          console.log(`  ✔ ${row.method}：声明的 ${keywords.length} 个发现词全部实测命中（${keywords.join('、')}）`)
        }
      }

      /* 体检 2 · 中文名与落位对账（D3-D-034）：README 表里写给人看的「中文名 / 落位」
       * 必须与能力自己声明的 displayName / surface 逐字一致，且这个名字搜得到自己。
       * 界面显示的名字搜不到 = 用户照着界面打字却搜不出东西，那名字就是假的。 */
      const declaredName = ability ? ability.displayName || '' : ''
      if (!declaredName) {
        findings.push(
          `${row.method}：能力没声明 displayName —— 界面只能退回显示英文 method 名（D3-D-034 要求能力自报中文名）`,
        )
      } else if (declaredName !== row.displayName) {
        findings.push(
          `${row.method}：README 的中文名「${row.displayName}」与能力声明的 displayName「${declaredName}」不一致 —— ` +
            `界面显示的是声明值，文档写的是另一套`,
        )
      } else if (!(await search(declaredName)).includes(row.method)) {
        findings.push(
          `${row.method}：中文名「${declaredName}」搜不到自己 —— 请把它写进 keywords` +
            `（用户照着界面上的名字检索，搜不到等于这条能力不存在）`,
        )
      }
      /* 落位（catalog / builtin / agent）决定这条能力在界面上出现在哪：文档与声明分叉，
       * 就等于「文档说它在目录里、实际它被折进内置功能」这类只有用户会发现的错位。
       * 缺省值走出口那一份（publicShape），体检不另抄一份默认。 */
      const declaredSurface = publicShape(ability || {}).surface
      if (row.surface !== declaredSurface) {
        findings.push(
          `${row.method}：README 的落位「${row.surface}」与能力声明的 surface「${declaredSurface}」不一致 —— ` +
            `落位决定它进不进能力目录，两处各说一套界面就对不上文档`,
        )
      }

      /* 体检 3 · README「功能」列的说法至少有一个词能命中（能力与产品文档一致） */
      const readmeHits = []
      for (const term of row.terms) {
        const methods = await search(term)
        if (methods.includes(row.method)) readmeHits.push(term)
      }
      if (readmeHits.length === 0) {
        findings.push(
          `${row.method}：README「${row.feature}」里的说法（${row.terms.join('/')}）一个都搜不到它 —— ` +
            `产品文档与能力面不一致`,
        )
      }

      /* 体检 4 · 描述守约（§3.6 四要素） */
      if (!desc) {
        findings.push(`${row.method}：找不到能力声明（描述缺失）`)
      } else if (!desc.includes('参数') || !desc.includes('返回')) {
        findings.push(`${row.method}：description 缺「参数」或「返回」段（§3.6 四要素不齐）`)
      } else if (desc.length < 80) {
        findings.push(`${row.method}：description 过短（${desc.length} 字 < 80），用法/口径多半没写清`)
      }
    }

    /* ——————————————————————————————————————————
     * 体检 5 · 真身/替身两份清单的界面声明逐字对账（D3-D-036）
     * ——————————————————————————————————————————
     * 界面声明有两条来路：替身清单走 `abilities[].ref` → 能力文件自己声明；真身（MCP）
     * 清单只能内联声明（tools/list 交不出中文名/落位/发现词）。同一 method 两边写得不一样，
     * 就意味着「真身可达时界面换一副样子」——而按 D3-D-011 真身优先，用户平时看到的
     * 恰恰是真身那一副。这类分叉不报错、不掉声明，只有对账才看得见。 */
    const manifestsDir = path.join(__dirname, '..', 'host', 'manifests')
    const abilitiesDir = path.join(__dirname, '..', 'abilities')
    /* 取一条清单项的界面声明：有 ref 就以能力文件为准（与运行时 local 通道的装载一致），
     * 内联就以清单为准；两者都过 publicShape，于是「缺省即 catalog」只由出口那一份说话。 */
    const uiOf = (item) => {
      let decl = item
      if (typeof item.ref === 'string' && item.ref) {
        const mod = require(path.join(abilitiesDir, item.ref))
        decl = Array.isArray(mod) ? mod[0] : mod
      }
      const shape = publicShape(decl || {})
      return { displayName: shape.displayName || '', surface: shape.surface, keywords: (shape.keywords || []).join('|') }
    }
    const groups = new Map()
    for (const f of fs.readdirSync(manifestsDir).filter((x) => x.endsWith('.json'))) {
      const manifest = JSON.parse(fs.readFileSync(path.join(manifestsDir, f), 'utf8'))
      if (!manifest.pluginId) continue
      if (!groups.has(manifest.pluginId)) groups.set(manifest.pluginId, [])
      groups.get(manifest.pluginId).push({ file: f, manifest })
    }
    let compared = 0
    let agentPaired = 0
    const agentDivergences = []
    for (const [pluginId, entries] of groups) {
      if (entries.length < 2) continue
      const views = entries.map((e) => ({
        file: e.file,
        map: new Map((e.manifest.abilities || []).map((item) => [item.method, uiOf(item)])),
      }))
      for (let i = 1; i < views.length; i++) {
        for (const [method, ui] of views[i].map) {
          const base = views[0].map.get(method)
          if (!base) continue // 能力集合本身的差异归 contract-drift / validate 管，这里只对界面声明
          compared++
          for (const key of ['displayName', 'surface', 'keywords']) {
            if (base[key] !== ui[key]) {
              findings.push(
                `${pluginId}/${method}：${views[0].file} 与 ${views[i].file} 的 ${key} 不一致` +
                  `（「${base[key]}」 vs 「${ui[key]}」）—— 真身优先，用户在界面上看到的会随通道可用性换一副样子`,
              )
            }
          }
        }
      }
      /* 档案面（agents[]）：上面那条腿只对账**能力**的三轴，界面「智能体」模块的内容
       * 由 agents[] 决定，原来不在任何判据里（D3-D-048）。这里逐条比自述字段，分叉一律
       * 进登记表闭合，不在这里直接判红——已知缺口今天还在（真身无档案），判红会把
       * 一条"插件仓侧待办"变成"本仓的红灯"；改成有账：新增未登记红、登记过时也红。 */
      const agentLeg = auditAgentFace(pluginId, entries)
      agentPaired += agentLeg.paired
      agentDivergences.push(...agentLeg.divergences)
    }
    findings.push(...reconcileAgentRegistry(agentDivergences))
    /* 防空转：一条都没比就等于交出一张永远绿的证书（M3-C-023）。 */
    if (compared === 0) {
      findings.push('体检 5 空转：host/manifests 下没有同一 pluginId 的两份清单可对账（判据没牙）')
    } else {
      console.log(
        `· 体检 5：真身/替身两份清单的界面声明逐字对账 ${compared} 条能力 ✓` +
          `（档案面：同 id 配对 ${agentPaired} 条、已知分叉登记 ${KNOWN_AGENT_DIVERGENCES.length} 条）`,
      )
    }

    /* 档案面这条腿有牙吗？今天两份清单一条档案都配不上对（真身 0 条），所以「实况对账」
     * 这条腿只能是登记闭合——光这样就是张可能恒绿的证书。把判据搬到内存里的合成清单上跑
     * 四种形状：分叉必须被抓出来、一致必须不报（否则登记表可以是空数组而没人发现）。
     * 与 persist-check 的变异体自证同法（M3-C-023）。 */
    const fake = (file, type, agents) => ({ file, manifest: { pluginId: 'synth', transport: { type }, agents } })
    const profile = (id, over = {}) => ({
      id, name: '数据分析师', kind: 'report', summary: '口径', systemPrompt: '提示词',
      tools: ['stragent_get_column_profile'], maxSteps: 8, reportMethod: 'stragent_generate_report',
      followupMethod: 'stragent_ask_followup', ...over,
    })
    const keysOf = (entries) => auditAgentFace('synth', entries).divergences.map((d) => d.key)
    const mcp = (agents) => fake('a.mcp.json', 'mcp', agents)
    const local = (agents) => fake('b.json', 'local', agents)

    /* ① 真身 0 条 / 替身 1 条 ⇒ 必须报 one-sided（今天的形状，换个马甲也要能报） */
    const shapeOneSided = keysOf([mcp([]), local([profile('data_analyst')])])
    assertAgent(
      shapeOneSided.length === 1 && shapeOneSided[0] === 'synth|one-sided|a.mcp.json:0|b.json:1',
      `档案面自证①：真身无档案、替身有 ⇒ 必须报 one-sided，实际 ${JSON.stringify(shapeOneSided)}`,
    )
    /* ② 两份逐字一致 ⇒ 必须零分叉（否则这条腿可以是"恒红"，靠登记糊过去） */
    const shapeSame = keysOf([mcp([profile('data_analyst')]), local([profile('data_analyst')])])
    assertAgent(
      shapeSame.length === 0,
      `档案面自证②：两份清单逐字一致却报了分叉（误报）：${JSON.stringify(shapeSame)}`,
    )
    /* ③ 同 id 但自述字段不同 ⇒ 必须逐个字段报出来（这里改 name 与 tools 两处，都要被抓到） */
    const shapeField = keysOf([
      mcp([profile('data_analyst')]),
      local([profile('data_analyst', { name: '数据分析师（替身措辞）', tools: ['insight_summarize_dataset'] })]),
    ])
    assertAgent(
      shapeField.length === 2 &&
        shapeField.includes('synth|field|a.mcp.json|b.json|data_analyst|name') &&
        shapeField.includes('synth|field|a.mcp.json|b.json|data_analyst|tools'),
      `档案面自证③：同 id 的 name/tools 分叉必须逐条报出，实际 ${JSON.stringify(shapeField)}`,
    )
    /* ④ 一边少了整个档案 ⇒ 必须报 id-missing（真身升级了但只补一半的场景） */
    const shapeMissing = keysOf([
      mcp([profile('data_analyst')]),
      local([profile('data_analyst'), profile('trend_analyst')]),
    ])
    assertAgent(
      shapeMissing.length === 1 && shapeMissing[0] === 'synth|id-missing|a.mcp.json|b.json|trend_analyst',
      `档案面自证④：替身多出的档案必须报 id-missing，实际 ${JSON.stringify(shapeMissing)}`,
    )
    /* ⑤ 基准是"会被消费的那份"，不是文件名顺序：把 local 排在前面也必须以 mcp 为基准
     *    （真身优先由 registry 的择优顺序决定，体检读的是同一个顺序；抄反了就会把
     *     「降级时清空」误报成「真身可达时清空」） */
    const shapeRank = keysOf([local([profile('data_analyst')]), mcp([])])
    assertAgent(
      shapeRank.length === 1 && shapeRank[0] === 'synth|one-sided|a.mcp.json:0|b.json:1',
      `档案面自证⑤：基准必须按通道择优顺序（与入参顺序无关），实际 ${JSON.stringify(shapeRank)}`,
    )
    /* ⑥ 登记表闭合本身有牙：账实相符必须绿，登记一条不存在的分叉必须红，
     *    实况里有、表里没登记的那条也必须红（否则登记制可以是张空证书） */
    assertAgent(
      reconcileAgentRegistry([{ key: 'x' }], [{ key: 'x', why: '', owner: '' }]).length === 0,
      '档案面自证⑥a：账实相符时闭合判据必须不报（否则这条判据恒红，没人能过）',
    )
    assertAgent(
      reconcileAgentRegistry([], [{ key: 'x', why: '旧的', owner: 'D7-T-X' }]).length === 1,
      '档案面自证⑥b：登记已过时（实况里那条分叉没了）必须判红，实际报了几条',
    )
    assertAgent(
      reconcileAgentRegistry([{ key: 'y', detail: '实况里的新分叉' }], []).length === 1,
      '档案面自证⑥c：新增未登记的分叉必须判红（登记表可以是空数组这件事必须有牙）',
    )
    console.log('· 体检 5b：档案面（agents[]）对账 —— 六种形状合成自证全部命中 ✓（登记制闭合，多一条红、少一条也红）')
  } finally {
    if (child) child.kill()
  }

  findings.push(...selfProofFailures)

  if (findings.length === 0) {
    console.log(`\n== 结果：${rows.length} 条能力全部通过体检 ✓ ==`)
    process.exit(0)
  }
  console.log(`\n== 结果：发现 ${findings.length} 处问题 ✗ ==`)
  for (const f of findings) console.log(`  ✗ ${f}`)
  console.log('\n修复方向：给对应能力的 description 补上调用方会用的自然语言词（检索入口），')
  console.log('并把口径写准（承诺必须与实现一致）——见 M3-C-015「能力描述是产品面」。')
  if (findings.some((f) => f.includes('档案面') || f.includes('体检 5b'))) {
    console.log('\n· 涉及档案面（agents[]）的那几条：分叉要么由插件仓把声明补齐（D7-T-XREPO-1），要么由本仓改')
    console.log('  成「档案面不随通道择优」；在真正修掉之前，新增的分叉必须先写进 KNOWN_AGENT_DIVERGENCES')
    console.log('  登记（带归属与失效条件），修掉的那条要一并抹掉登记——见 D3-D-048。')
  }
  process.exit(1)
}

main().catch((e) => {
  console.error(`\n❌ 体检中断：${e.message}`)
  process.exit(1)
})
