/* =============================================================================
 * 模型驱动的 AgentLoop（D3-D-040 硬标准 2 · 纯模块 · 零依赖 · 零 I/O）
 *
 * 与既有 `lib/agent-runtime.js` 的分工：
 *   · `agent-runtime.js` 是**规则替身**——固定先摸底、再按 focus 顺序调、按模板拼报告，
 *     它不读提示词、不做推理（D3-D-035 的边界，D2 §7 L-14）；
 *   · 本文件是**模型执行体**——每轮只向模型要一个 JSON，按它的选择调工具、把结果
 *     回填、直到它 `finish`。D-040 说没有模型就不许叫模型智能体，所以两者在报告里
 *     的执行体标注必须不同（由调用方带 `engine`）。
 *
 * 协议（逐条照 D-040 只读勘察的插件仓口径移植）：
 *   1. **一轮一个 JSON**：`{"thought":"…","tool":"…","args":{}}` 或 `{"tool":"finish","args":{"report":"…"}}`；
 *   2. **工具白名单**：可调用范围来自清单声明的 `tools`，白名单外的一律拒并回错误说明；
 *   3. **结果回填**：工具结果以 `<tool_result name="…">…</tool_result>` 作为下一轮的输入；
 *   4. **解析失败修复 ≤2**：不合规就纠正一轮，两次仍不合规如实降级；
 *   5. **步数预算** `maxSteps`：耗尽即停，不无限要答案；
 *   6. **每步检查取消**：调用方给 `isCancelled`，被取消就停并如实标 cancelled；
 *   7. **工具结果超 6000 字符截断**（截断必须留痕，不假装拿到全文）；
 *   8. **可观测**：`plan / findings / trace / qualityNotes` 全部交回调用方。
 *
 * 依赖注入（T-AGENT-2 ① 的原话）：`chat` / `call` / `describe` 全部由调用方注入，
 * 本模块不发起任何网络或文件读写——于是门禁能用**脚本化假模型**把八条语义逐条验完，
 * CI 里不需要网络、不需要 Key、也不需要真插件。
 * ============================================================================= */
'use strict';

const MAX_TOOL_RESULT_CHARS = 6000;
const REPAIR_LIMIT = 2;
const MAX_STEPS_DEFAULT = 12;
const FINISH = 'finish';

/** 把模型那一轮的文字收成 JSON：容忍整段被 ``` 围栏包住（模型的习惯动作），其余严格。
 *
 *  T-FLOW-2 真跑时抓到的错位：执行协议（`prompt-template.js:241`）要求调用块写成
 *  `<fn:invoke>{"name":…,"arguments":…}</fn:invoke>`，而这里原先只认裸
 *  `{"tool":…,"args":…}`。模型照提示写就被判"不是一个 JSON 对象"，修复轮耗尽后整轮
 *  回落规则替身——提示词与解析器各说一套，不能靠模型猜哪边算数。现在两种形状都收：
 *  外层的 `<fn:invoke>` 由提示词要求，`name/arguments` 是它示例里的键名；`tool/args`
 *  是循环内部沿用的名字。归一化后交回同一种结构，调用方不需要知道模型用了哪套拼写。 */
function parseTurn(text) {
  let raw = String(text == null ? '' : text).trim();
  if (!raw) return { ok: false, error: '空回复' };
  /* 外层 `<fn:invoke>` 有两种尖括号形状：模型（实测 DeepSeek）有时把 `<` 写成排版引号
   * `‹`（U+2039/U+203A）。这仍是同一个调用块的意图，按形状收下；不为此放宽 JSON 本体。 */
  const wrapped = /^[<‹]\s*fn:invoke\s*[>›]\s*([\s\S]*?)\s*[<‹]\s*\/\s*fn:invoke\s*[>›]$/i.exec(raw);
  if (wrapped) raw = wrapped[1].trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  const body = fenced ? fenced[1].trim() : raw;
  if (!body.startsWith('{') || !body.endsWith('}')) return { ok: false, error: '这一轮不是一个 JSON 对象' };
  let value;
  try {
    value = JSON.parse(body);
  } catch (e) {
    return { ok: false, error: `JSON 解析失败：${e.message}` };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: '解析出来不是对象' };
  /* 键名归一：协议示例用 name/arguments，循环内部用 tool/args。只在缺失时补，
   * 两套都写且冲突时保持原样交给下面的校验（不替模型选一个）。 */
  if (typeof value.tool !== 'string' && typeof value.name === 'string') value.tool = value.name;
  if (value.args === undefined && value.arguments !== undefined) value.args = value.arguments;
  if (typeof value.tool !== 'string' || !value.tool) return { ok: false, error: '缺 tool 字段（字符串）' };
  if (value.args !== undefined && (typeof value.args !== 'object' || value.args === null || Array.isArray(value.args))) {
    return { ok: false, error: 'args 若存在必须是对象' };
  }
  return { ok: true, value };
}

/** 工具结果/工具名进 `<tool_result>` 前转义尖括号与行分隔符：数据里的标签不能闭合外层标签或伪造新标签。 */
function escapeToolData(text) {
  return String(text == null ? '' : text)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/** name 属性只留标识符安全字符：模型自报的工具名是不可信输入。 */
function safeToolName(name) {
  return String(name == null ? '' : name).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80) || 'unknown'
}

/** 工具结果进对话前的截断（截断必须看得见，不能假装拿到全文）。 */
function clipToolResult(value, limit = MAX_TOOL_RESULT_CHARS) {
  const cap = Number.isFinite(limit) && limit > 0 ? limit : MAX_TOOL_RESULT_CHARS;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text.length <= cap) return { text, truncated: false, total: text.length };
  return { text: `${text.slice(0, cap)}…（已截断，原长 ${text.length}）`, truncated: true, total: text.length };
}

/** 修正提示：把"为什么不合格"与"该长什么样"一起给回去（只讲形状，不讲内容）。 */
function repairNudge(error, whitelist) {
  const names = whitelist.length ? whitelist.join('、') : '（本智能体没有可用工具，请直接 finish）';
  return `上一轮不符合协议：${error}。`
    + '只回**一个 JSON 对象**，不要解释、不要多个对象：{"thought":"为什么这么调","tool":"能力名","args":{…}}，'
    + `或完成时 {"tool":"finish","args":{"report":"报告正文"}}。可用工具白名单：${names}。`;
}

/* =============================================================================
 * 确定性数字审计（D-040 硬标准 3 · D11 **F04** · D12 EX-05）
 *
 * 旧口径为什么不算数（基线三条假绿的实况见 D5-T-108）：`JSON.stringify(result).includes(数字)`
 * 是**子串**判断，`12` 命中 `1200` 就叫"有证据"；没带引用的数字按**值**全局排除，同一个数
 * 引用过一次之后，后面再凭空冒出来多少次都不查；`增长1.23。` 这种"一位小数"根本不在旧正则
 * 射程内，于是一句都没审的正文照样拿到 `ok:true, checked:0` 的"通过"。三条同一个根子：
 * **拿字符串包含冒充事实核对**。
 *
 * 新口径（写死在这里，提示词资产与界面都照这句解释）：
 *   ① 正文先切成数字 token，每个都带**原文、起止位置、符号、小数位、分组分隔符、百分号**；
 *   ② 引用按**位置**认——只有紧跟在该 token 后面（至多隔几个空格）的 `〔步骤 n〕` 才算它的
 *      引用，别处的同值数字不能替它背书；
 *   ③ 证据从那一轮的**结构化结果**里按类型取（number 类型、整串就是数的字符串、文本里的成串
 *      数字），各带字段路径；比对是**数值相等**（去千分位、展开指数、去首尾多余的零），
 *      不是子串，不做舍入、不做换算——`0.125` 与 `12.5%` 是两个数，谁也别想互相冒充；
 *   ④ 日期、时间、版本号、`第 n`/`步骤 n` 这类序号、一位整数、与字母粘连的编号**不在溯源
 *      口径内**，一律如实记成"未检查"（带原文与原因），不冒充查过；一处都没查时
 *      `auditStatus` 是 `skipped` 而不是 `passed`；
 *   ⑤ 引用的步骤必须真实存在、那一轮调用必须成功、且结果里真的有可查数值；被截断的那一格
 *      没找到就判不过，并写明"结果被截断"，不把它当成已证实。
 *
 * 仍然只到"数字可追溯"这一层：对得上号不等于语义对——单位、聚合口径、指标含义与结论是否
 * 成立归 EX-21（字段级证据定位）。本模块不冒称证明了后者。
 * ========================================================================== */

/** 数字 token 的字面形状：可带符号、千分位（三位一组）、小数、指数、百分号。 */
const TOKEN_SOURCE = '[-+]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\\.[0-9]+)?(?:[eE][-+]?[0-9]+)?%?'

/** 引用形状：`〔步骤 n〕`，n 从 1 起；数字与它之间至多隔几个空格。 */
const CITATION_SOURCE = '〔\\s*步骤\\s*([0-9]+)\\s*〕'
const CITATION_GAP = /^[ \t　]{0,4}/

/**
 * 不作为数字断言的写法（引用本身 / 日期 / 时间 / 斜杠日期 / 版本号 / 季度 / 序号）。
 * 认出来是为了**如实说"这一处没查"**，不是当它过了；顺序有意义——先匹配的区间吃掉后面的重叠。
 */
const EXEMPT_PATTERNS = [
  ['citation', CITATION_SOURCE],
  ['date', '[0-9]{4}-[0-9]{1,2}(?:-[0-9]{1,2})?(?:[ T][0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?)?'],
  ['date', '[0-9]{4}年(?:[0-9]{1,2}月)?(?:[0-9]{1,2}日)?|[0-9]{1,2}月(?:[0-9]{1,2}日)?'],
  ['date', '[0-9]{1,2}/[0-9]{1,2}(?:/[0-9]{2,4})?'],
  ['time', '[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?'],
  ['version', 'v?[0-9]+(?:\\.[0-9]+){2,}'],
  ['period', '[0-9]{4}\\s*[Qq][1-4]'],
  ['ordinal', '第\\s*[0-9]+|步骤\\s*[0-9]+'],
]

/** 未检查清单上的人话原因（认出来是为了如实说"这一处没查"，不是为了省一次判红）。 */
const EXEMPT_LABELS = {
  date: '日期或年月日写法，不参与溯源',
  time: '时刻写法，不参与溯源',
  version: '版本号写法，按标签处理',
  period: '季度写法，按标签处理',
  ordinal: '序号或对步骤本身的回指，不是数量断言',
}

/** 把正文里"不是数量断言"的写法先框出来。
 */function exemptSpans(text) {
  const spans = []
  const overlap = (start, end) => spans.some((s) => start < s.end && s.start < end)
  for (const [kind, source] of EXEMPT_PATTERNS) {
    const re = new RegExp(source, 'g')
    let m
    while ((m = re.exec(text)) !== null) {
      if (!m[0]) { re.lastIndex += 1; continue }
      const end = m.index + m[0].length
      if (!overlap(m.index, end)) spans.push({ kind, start: m.index, end, text: m[0] })
    }
  }
  return spans.sort((a, b) => a.start - b.start)
}

/**
 * 把正文切成数字 token（EX-05 第 2 步的"位置"在这里落地）。
 * 每项 `{ raw, start, end, glued, citation }`：`glued` 表示与字母或连字符粘连（编号一类），
 * `citation` 是紧跟其后的步骤号（没有就是 null）。**同一个值出现两次就是两个 token**，
 * 各自判自己的引用——旧口径那个"按值全局抵消"就是这么消失的。
 */
function scanNumbers(text) {
  const spans = exemptSpans(text)
  const re = new RegExp(TOKEN_SOURCE, 'g')
  const tokens = []
  let m
  while ((m = re.exec(text)) !== null) {
    const raw = m[0]
    if (!raw) { re.lastIndex += 1; continue }
    const start = m.index
    const end = start + raw.length
    if (spans.some((s) => start < s.end && s.start < end)) continue
    const prev = text[start - 1] === undefined ? '' : text[start - 1]
    const next = text[end] === undefined ? '' : text[end]
    /* 前一位是数字或小数点：这是同一个数的一段，不是独立 token（1200 的中段、.5 的尾巴）。
     * 前一位是字母/下划线/连字符、或后一位是字母：这是 `ds_12`、`T-083`、`103204b` 一类
     * 粘连写法——不静默丢掉，标成 glued 交给未检查清单点名。 */
    if (/[0-9.]/.test(prev) || /[0-9]/.test(next)) continue
    const tail = text.slice(end, end + 12)
    const gap = CITATION_GAP.exec(tail)
    const cited = gap ? new RegExp('^' + gap[0] + CITATION_SOURCE).exec(tail) : null
    tokens.push({
      raw,
      start,
      end,
      glued: /[A-Za-z_-]/.test(prev) || /[A-Za-z]/.test(next),
      citation: cited ? Number.parseInt(cited[1], 10) : null,
    })
  }
  return tokens
}

/**
 * 字面 → 规范十进制（EX-05 第 3 步的比对单位）：去千分位、展开指数、去首尾多余的零。
 * 返回 `{ negative, int, frac, percent, grouped }`；不是数就回 null。
 * 刻意**不做**的事：不舍入、不换算单位、不把百分号当成 ÷100、不把 `12` 看成 `1200` 的前缀。
 */
function toDecimal(raw) {
  const percent = raw.endsWith('%')
  let body = (percent ? raw.slice(0, -1) : raw).replace(/,/g, '').replace(/^\+/, '')
  const negative = body.startsWith('-')
  if (negative) body = body.slice(1)
  const m = /^([0-9]+)(?:\.([0-9]*))?(?:[eE](-)?([0-9]+))?$/.exec(body)
  if (!m) return null
  let int = m[1]
  let frac = m[2] || ''
  const shift = m[4] ? (m[3] ? -Number.parseInt(m[4], 10) : Number.parseInt(m[4], 10)) : 0
  if (shift !== 0) {
    const digits = int + frac
    const point = int.length + shift
    if (point <= 0) { int = '0'; frac = '0'.repeat(-point) + digits }
    else if (point >= digits.length) { int = digits + '0'.repeat(point - digits.length); frac = '' }
    else { int = digits.slice(0, point); frac = digits.slice(point) }
  }
  int = int.replace(/^0+/, '') || '0'
  frac = frac.replace(/0+$/, '')
  return { negative: negative && !(int === '0' && frac === ''), int, frac, percent, grouped: raw.includes(',') }
}

/** 两个规范十进制是不是**同一个数**（逐位比，不做近似比较，也不比前缀）。 */
function sameNumber(a, b) {
  return !!a && !!b && a.negative === b.negative && a.int === b.int && a.frac === b.frac
}

/**
 * 这个数在不在审计口径内（EX-05 第 4 步的边界，与提示词资产那句一致）：
 * 带小数、带千分位、或整数部分两位以上——都算断言。
 * 一位整数（`共 3 行`）与 `5%` 这种一位百分数不在射程内：如实记未检查，不冒充过了。
 */
function isClaim(dec) {
  if (!dec) return false
  return dec.frac !== '' || dec.grouped || dec.int.length >= 2
}

/** 整串就是一个数（`"1200"`、`" 1,200.50 "`）：字符串里的数只按整 token 参与比对。 */
const WHOLE_NUMBER = /^[-+]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?%?$/

/**
 * 从一步结果里取**类型化**数值证据（EX-05 第 3 步）：number 类型、整串是数的字符串、
 * 长文本里的成串数字，各带字段路径。禁止 `JSON.stringify(...).includes(数字)` 那种整段
 * 包含，也禁止拿一个数字串的一段去配另一个数字。
 */
function collectEvidence(value, path = '', out = []) {
  if (typeof value === 'number') {
    if (Number.isFinite(value)) out.push({ raw: String(value), dec: toDecimal(String(value)), path: path || '结果' })
    return out
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (WHOLE_NUMBER.test(trimmed)) {
      const dec = toDecimal(trimmed)
      if (dec) out.push({ raw: trimmed, dec, path: path || '结果' })
      return out
    }
    for (const t of scanNumbers(value)) {
      const dec = toDecimal(t.raw)
      if (dec) out.push({ raw: t.raw, dec, path: `${path || '结果'}…` })
    }
    return out
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => collectEvidence(item, `${path}[${i}]`, out))
    return out
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) collectEvidence(item, path ? `${path}.${key}` : key, out)
  }
  return out
}

/** 截断标记本身（"原长 N"里的那个 N）不是这一步的业务数值，取证据前先剥掉。 */
const TRUNCATION_MARK = /…（已截断，原长 [0-9]+）$/

/**
 * 一步可以用哪些数当证据（EX-05 第 5 步）：没截断就按结构化结果取（带字段路径）；
 * 被截断过就只认**真正喂回给模型的那一段**——整份结果里存在但模型没看见的数，
 * 不能反过来替那句结论背书（那正是"截断结果提供假来源"）。
 */
function stepEvidence(f) {
  if (f && f.truncated) return collectEvidence(String(f.shown === undefined ? '' : f.shown).replace(TRUNCATION_MARK, ''))
  return collectEvidence(f && f.result !== undefined ? f.result : f)
}

/**
 * 逐数溯源：返回 `{ ok, cited, uncited, unchecked, checked }`。
 * `cited` / `uncited` / `checked` 保留旧键名与旧职责（带引用的裁决 / 没引用的断言 / 查了几处），
 * 新增 `unchecked` 交出"看见了但不在口径内"的每一处原文与原因。`ok` 为真只说明
 * **查过的那些**都过了；没查的从不冒充查过。
 */
function verifyReport(report, findings) {
  const text = String(report || '')
  const list = Array.isArray(findings) ? findings : []
  const sources = list.map((f, i) => ({
    step: i + 1,
    ok: !(f && f.ok === false),
    truncated: !!(f && f.truncated),
    evidence: stepEvidence(f),
  }))
  const cited = []
  const uncited = []
  const unchecked = []
  /* 日期 / 时刻 / 版本 / 季度 / 序号：不参与溯源，但要在未检查清单上留名——
   * 悄悄丢掉与"冒充查过"是同一类错误，只是方向相反。 */
  for (const s of exemptSpans(text)) {
    if (s.kind !== 'citation') unchecked.push({ text: s.text, start: s.start, reason: EXEMPT_LABELS[s.kind] || s.kind })
  }
  for (const t of scanNumbers(text)) {
    const dec = toDecimal(t.raw)
    if (t.citation === null) {
      if (t.glued) { unchecked.push({ text: t.raw, start: t.start, reason: '与字母或编号粘连，按标签处理' }); continue }
      if (!isClaim(dec)) { unchecked.push({ text: t.raw, start: t.start, reason: '一位整数或一位百分数，不在溯源口径内' }); continue }
      uncited.push({ text: t.raw, number: t.raw, start: t.start, end: t.end, issue: 'no-citation' })
      continue
    }
    const source = sources[t.citation - 1]
    const base = { text: t.raw, number: t.raw, start: t.start, end: t.end, step: t.citation }
    if (!source) { cited.push({ ...base, issue: 'step-missing' }); continue }
    if (!source.ok) { cited.push({ ...base, issue: 'step-failed', truncatedSource: source.truncated }); continue }
    if (!dec) { cited.push({ ...base, issue: 'not-a-number', truncatedSource: source.truncated }); continue }
    const hit = source.evidence.find((e) => sameNumber(dec, e.dec))
    if (hit) { cited.push({ ...base, issue: '', field: hit.path, truncatedSource: source.truncated }); continue }
    cited.push({
      ...base,
      issue: source.evidence.length === 0 ? 'step-without-number' : 'not-in-step-result',
      truncatedSource: source.truncated,
    })
  }
  return {
    ok: uncited.length === 0 && cited.every((c) => !c.issue),
    cited,
    uncited,
    unchecked: unchecked.sort((a, b) => a.start - b.start),
    checked: cited.length + uncited.length,
  }
}

/** 一句"为什么没过"（进正文警示块，也进界面；不搬结果原文，不含凭据）。 */
function issueReason(c) {
  if (c.issue === 'step-missing') return '那一步不存在'
  if (c.issue === 'step-failed') return '那一步调用失败，失败结果不能当证据'
  if (c.issue === 'not-a-number') return '这个写法不是一个能核对的数'
  /* 截断优先：那一格真的被截过时，"没找到"的成因是模型没看见，不是结果里没有——
   * 两句对用户的下一步动作完全不同，不能被通用文案盖掉。 */
  if (c.truncatedSource) return '那一步的结果被截断，喂回给模型的那一段里没有这个数'
  if (c.issue === 'step-without-number') return '那一步的结果里没有任何可查的数值'
  return '那一步的结果里没有这个数'
}

/** 把"审计没过"变成正文里看得见的一段（照插件仓的警示块：修不完照发，但警示照显）。 */
function auditWarning(audit) {
  const lines = []
  for (const c of (audit.cited || []).filter((x) => x.issue)) {
    lines.push(`· 数字 ${c.number} 标注的是步骤 ${c.step}，但${issueReason(c)}`)
  }
  for (const n of audit.uncited || []) lines.push(`· 数字 ${n.number} 没有紧跟 〔步骤 n〕 引用，属无证据数字`)
  return lines.length ? `\n\n〔写作审计警示〕以下数字未通过逐数溯源：\n${lines.join('\n')}` : ''
}

/** 审计结论的一句人话：三种状态各自说清查了几处、没查的是什么，零处不写"通过"。 */
function auditNote(audit) {
  const idle = (audit.unchecked || []).length
  if (!audit.ok) {
    return `写作审计未通过：引用 ${audit.cited.length} 处、无证据数字 ${audit.uncited.length} 个`
      + (idle ? `（另有 ${idle} 处日期/序号/单位数不在口径内，未计）` : '')
  }
  if (audit.checked === 0) {
    return idle
      ? `写作审计未跑：正文没有要求溯源的数字（${idle} 处是日期/序号/单位数，不记为已审）`
      : '写作审计未跑：正文没有数字断言可审'
  }
  return `写作审计通过：${audit.checked} 处数字全部可指回步骤结果`
}

/** 最后那一轮是什么形状（只讲形状，不含正文——回合回痕给归因用，不搬内容）。 */
function turnShapeLabel(kind) {
  if (kind === 'tool') return '工具调用'
  if (kind === 'repair') return '协议修复'
  if (kind === 'refused') return '白名单拒绝'
  if (kind === 'finish') return 'finish'
  return '未产生有效回合'
}

/**
 * 跑一轮循环。
 * @param {object} options {chat, call, describe, tools, systemPrompt, prompt, maxSteps,
 *                          repairLimit, truncateChars, isCancelled, model, auditEnabled,
 *                          seedFindings}
 *   seedFindings：宿主在循环前已做调用的证据位（EX-06 列角色预检），占步骤序号头部，
 *   不参与步数预算；不传时与改动前逐字等价。
 * @returns {Promise<object>} {ok, report, trace, findings, steps, calls, failed,
 *                             degraded, stopReason, qualityNotes, repairs, engine}
 */
async function runLoop(options = {}) {
  const chat = options.chat;
  const call = options.call;
  if (typeof chat !== 'function') throw new Error('runLoop 需要注入 chat（模型通道）');
  if (typeof call !== 'function') throw new Error('runLoop 需要注入 call（能力通道）');

  const maxSteps = Number.isInteger(options.maxSteps) && options.maxSteps > 0 ? options.maxSteps : MAX_STEPS_DEFAULT;
  const repairLimit = Number.isInteger(options.repairLimit) ? options.repairLimit : REPAIR_LIMIT;
  const truncateChars = Number.isFinite(options.truncateChars) ? options.truncateChars : MAX_TOOL_RESULT_CHARS;
  const model = String(options.model || '');
  const tools = Array.isArray(options.tools) ? options.tools : [];
  const whitelist = tools.map((t) => (typeof t === 'string' ? t : t.method || t.name)).filter(Boolean);
  const white = new Set(whitelist);
  const describe = typeof options.describe === 'function' ? options.describe : async () => null;

  const transcript = [];
  if (options.systemPrompt) transcript.push({ role: 'system', content: String(options.systemPrompt) });
  transcript.push({ role: 'user', content: String(options.prompt || '请开始分析。') });

  const trace = [];
  const findings = [];
  /* 宿主在进循环**之前**替模型做过的那几次确定性摸底（EX-06 的列角色预检）。
   * 它们必须占住步骤序号的第 1 格：调用轨迹给用户看的是「第 1、2、3 步」，
   * 审计核对的也是这个序号；只把预检记进轨迹而不记进 findings，两套编号就会
   * 错开一格——模型照协议写的〔步骤 2〕会被审计查到别的调用上（假通过/假失败都可能）。
   * 预算（steps/maxSteps）不算它们，它们也不是模型的一轮，纯粹是证据位。 */
  for (const seed of Array.isArray(options.seedFindings) ? options.seedFindings : []) {
    if (!seed || !seed.tool) continue;
    const value = seed.result !== undefined ? seed.result : seed;
    const clipped = clipToolResult(value, truncateChars);
    findings.push({
      tool: seed.tool,
      args: seed.args || {},
      result: value,
      truncated: clipped.truncated,
      ok: seed.ok !== false,
      shown: clipped.text,
    });
  }
  const plan = [];
  const qualityNotes = [];
  let steps = 0;
  let calls = 0;
  let failed = 0;
  let repairs = 0;
  let toolCalls = 0;
  let failedCalls = 0;
  let lastTurn = '';
  let report = null;
  let degraded = false;
  let stopReason = '';
  /* 循环"为什么停"与审计"过没过"是两件事，不能挤在 stopReason 一个值里：
   * 模型正常 finish 但数字溯源不过时，调用方要同时知道这两句（前者决定要不要重试，
   * 后者决定界面上要不要显警示块）。 */
  let auditStatus = 'skipped';

  while (steps < maxSteps) {
    if (typeof options.isCancelled === 'function' && options.isCancelled()) {
      stopReason = 'cancelled';
      degraded = true;
      break;
    }
    steps += 1;
    let answer;
    try {
      answer = await chat(transcript.slice(), {
        model,
        tools: whitelist,
        /* T-FLOW-2：流式正文的 sink 由调用方给（服务器只在 /exec/stream 上给）。
         * 循环本身不解释这些片段——是不是正文、要不要展示，由模型通道与上层决定。 */
        ...(typeof options.onDelta === 'function' ? { onDelta: options.onDelta } : {}),
      });
    } catch (e) {
      // 模型通道本身坏了：如实停下，不拿猜测续命
      stopReason = 'chat-failed';
      qualityNotes.push(`模型通道在第 ${steps} 轮失败：${e.message}`);
      degraded = true;
      break;
    }
    const content = answer && typeof answer.content === 'string' ? answer.content : String((answer && answer.content) ?? '');
    const parsed = parseTurn(content);
    if (!parsed.ok) {
      repairs += 1;
      lastTurn = 'repair';
      trace.push({ step: steps, kind: 'repair', ok: false, detail: parsed.error });
      if (repairs > repairLimit) {
        stopReason = 'unparseable';
        degraded = true;
        break;
      }
      transcript.push({ role: 'assistant', content });
      transcript.push({ role: 'user', content: repairNudge(parsed.error, whitelist) });
      continue;
    }

    const turn = parsed.value;
    if (turn.thought) plan.push({ step: steps, thought: String(turn.thought) });

    if (turn.tool === FINISH) {
      lastTurn = 'finish';
      report = turn.args && typeof turn.args.report === 'string' ? turn.args.report : '';
      if (!report) {
        trace.push({ step: steps, kind: 'finish', ok: false, detail: 'finish 没带 report' });
        stopReason = 'empty-finish';
        degraded = true;
        break;
      }
      stopReason = 'finish';
      break;
    }

    if (!white.has(turn.tool)) {
      failed += 1;
      lastTurn = 'refused';
      trace.push({ step: steps, tool: turn.tool, ok: false, detail: '不在该智能体的工具白名单内' });
      transcript.push({ role: 'assistant', content });
      transcript.push({
        role: 'user',
        content: `<tool_result name="${safeToolName(turn.tool)}">${escapeToolData(`拒绝执行：${turn.tool} 不在本智能体的工具白名单内。可用：${whitelist.join('、') || '（无）'}。请改用其中之一，或 finish。`)}</tool_result>`,
      });
      continue;
    }

    const args = turn.args || {};
    let outcome;
    try {
      outcome = await call(turn.tool, args);
    } catch (e) {
      outcome = { ok: false, error: `调用 ${turn.tool} 抛出异常：${e.message}` };
    }
    calls += 1;
    toolCalls += 1;
    lastTurn = 'tool';
    const bad = !outcome || outcome.ok === false;
    if (bad) failed += 1;
    if (bad) failedCalls += 1;
    const clipped = clipToolResult(outcome && outcome.result !== undefined ? outcome.result : outcome, truncateChars);
    findings.push({ tool: turn.tool, args, result: outcome && outcome.result !== undefined ? outcome.result : outcome, truncated: clipped.truncated, ok: !bad, shown: clipped.text });
    trace.push({
      step: steps,
      tool: turn.tool,
      ok: !bad,
      detail: bad ? String((outcome && outcome.error) || '失败').slice(0, 120) : `结果 ${clipped.total} 字${clipped.truncated ? '（已截断）' : ''}`,
    });
    transcript.push({ role: 'assistant', content });
    transcript.push({ role: 'user', content: `<tool_result name="${safeToolName(turn.tool)}">${escapeToolData(clipped.text)}</tool_result>` });
  }

  if (!report && !stopReason) {
    stopReason = 'steps-exhausted';
    degraded = true;
    /* 归因要写在文案里（T-AGENT-5 ③）：只说"步数耗尽"等于没说——
     * 预算多少、用到第几步、最后一步是什么形状，三样都留下才查得动。 */
    qualityNotes.push(`步数预算用满：预算 ${maxSteps} 步、实际用到第 ${steps} 步仍未收口（最后一轮：${turnShapeLabel(lastTurn)}）`);
  }

  /* 确定性审计：finish 之前过一遍逐数溯源（D11 F04 / D12 EX-05）。审计没过时不静默删正文
   * （删哪句是语义判断，代码无权做），而是**照发 + 警示块照显 + 如实标 degraded**——
   * 与插件仓编辑部的口径一致。第三种状态 `skipped` 是给"正文压根没有可审的数字断言"
   * 留的：以前这种也报 passed（`0 处数字全部可指回步骤结果`），等于拿零判断冒充结论。 */
  if (report && options.auditEnabled !== false) {
    const audit = verifyReport(report, findings);
    qualityNotes.push(auditNote(audit));
    if (!audit.ok) {
      auditStatus = 'failed';
      report += auditWarning(audit);
      degraded = true;
    } else {
      auditStatus = audit.checked > 0 ? 'passed' : 'skipped';
    }
  }

  return {
    ok: !degraded,
    report,
    plan,
    findings,
    trace,
    qualityNotes,
    steps,
    calls,
    failed,
    repairs,
    degraded,
    stopReason,
    auditStatus,
    /* 回合形状回痕（T-AGENT-5 ③）：不带正文，只留数量与最后一轮的类型——
     * `steps-exhausted` 要能归因到"一直在调工具"还是"一直在修协议"。 */
    turnShape: {
      steps,
      maxSteps,
      toolCalls,
      failedCalls,
      repairs,
      lastTurn,
      lastTurnLabel: turnShapeLabel(lastTurn),
    },
    engine: { transport: 'loop', model },
  };
}

module.exports = {
  MAX_TOOL_RESULT_CHARS,
  REPAIR_LIMIT,
  MAX_STEPS_DEFAULT,
  parseTurn,
  escapeToolData,
  safeToolName,
  clipToolResult,
  repairNudge,
  scanNumbers,
  toDecimal,
  collectEvidence,
  verifyReport,
  auditNote,
  runLoop,
};
