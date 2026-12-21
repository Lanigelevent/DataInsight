/* =============================================================================
 * 口径记忆：把用户在追问里说的修正存下来，下次生成时**必须遵守**
 *
 * 为什么需要：本工程此前每次生成报告都从零开始——用户在追问里说过
 * "华东不含上海"、"销售额要扣退货"，下一轮重新生成时模型**不知道**，
 * 于是同一个错误再犯一遍，用户要反复纠正。行业里 FineBI Next 的
 * 「记忆能力自动记住指标口径、业务规则、使用偏好，越用越懂企业」
 * 正是这个能力；它是三个洞察主动性缺口里唯一能产生**复利**的——
 * 每用一次，下次的报告就更准。
 *
 * 三条纪律（这条能力最容易越界的地方）：
 *
 *   a) **只做候选抽取，绝不静默入库**。`extractCaliberHint` 只返回候选，
 *      是否入库由用户点确认决定。用户在对话里说"这个数据不含上海"可能只是
 *      在描述现象，不是在定口径——替他存了，下次报告就按一个他没认可的
 *      前提写，比不记更糟。
 *
 *   b) **口径不是数据，不进白名单**。口径备注里的词与数字是用户的指令，
 *      不是统计事实。若它们进了 `<allowed_numbers>`，模型就能把"上海"
 *      当成一个可引用的数据值——那会把用户的话变成"数据里有的东西"。
 *      brief 注入时用独立的 `<user_caliber>` 块，并明说与统计冲突时以它为准、
 *      但里面的数字不许当数据引用。
 *
 *   c) **可审计**。每条备注带来源（哪一轮追问 / 手动添加）与时间，
 *      报告里能注明"本条口径来自用户此前的修正"——用户看得见自己的话
 *      被用在了哪里，也看得见它是什么时候说的。
 * ========================================================================== */

import { storage } from './storage'

/** 一条口径备注 */
export interface CaliberNote {
  id: string
  /** 修正内容（用户原话，不改写——改写就可能改掉他的意思） */
  text: string
  /** 来源：追问里确认的，还是用户在口径管理里手动加的 */
  source: 'followup' | 'manual'
  /** 入库时间 */
  savedAt: number
}

/** 存储键前缀：按项目 id 单独存，与 project.reports.<id> 同一分层。
 *  为什么拆出去：projects 原本整个数组存一个 key，备注虽小，
 *  但"给一个项目加备注把另一个项目的列表顶爆"这种事故已经出过一次
 *  （见 project.ts 的 REPORTS_PREFIX 注释）。 */
const PREFIX = 'project.caliber.'

/** 单项目的备注条数上限。口径是"规则"，不是"笔记"——十几条以上
 *  用户自己都记不清哪条还有效，模型也更难全部遵守。 */
const MAX_NOTES = 20
/** 单条备注的长度上限（字）。超长的"备注"其实是段话，
 *  该去改 prompt 而不是塞进口径。 */
const MAX_NOTE_CHARS = 200

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function load(projectId: string): CaliberNote[] {
  const notes = storage.get<CaliberNote[] | undefined>(PREFIX + projectId, undefined)
  return Array.isArray(notes) ? notes : []
}

function save(projectId: string, notes: CaliberNote[]): boolean {
  return storage.set(PREFIX + projectId, notes)
}

/** 读一个项目的全部口径备注（按入库时间降序，新的在前） */
export function listCaliberNotes(projectId: string): CaliberNote[] {
  return [...load(projectId)].sort((a, b) => b.savedAt - a.savedAt)
}

/**
 * 加一条口径备注。返回是否真的加上了。
 *
 * 加上去的三条硬规则：
 *   - 空文本不加（ trim 后为空）
 *   - 超过长度上限不加（返回 false，让调用方提示用户）
 *   - **完全重复的不加**（同一条话说两遍没有意义，还会让模型
 *     以为这是两条独立规则而在报告里强调两次）
 */
export function addCaliberNote(
  projectId: string,
  text: string,
  source: CaliberNote['source'] = 'manual',
): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  if (trimmed.length > MAX_NOTE_CHARS) return false
  const notes = load(projectId)
  if (notes.some((note) => note.text.trim() === trimmed)) return false
  const next = [...notes, { id: newId(), text: trimmed, source, savedAt: Date.now() }]
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, MAX_NOTES)
  return save(projectId, next)
}

/** 删一条。返回是否真的删掉了（id 不存在时返回 false，UI 不能再提示"已删除"） */
export function removeCaliberNote(projectId: string, id: string): boolean {
  const notes = load(projectId)
  const next = notes.filter((note) => note.id !== id)
  if (next.length === notes.length) return false
  return save(projectId, next)
}

/** 清空一个项目的全部口径（数据集删了 / 用户手动清） */
export function clearCaliberNotes(projectId: string): void {
  storage.remove(PREFIX + projectId)
}

/* -------------------------------------------------------------------------- */
/* 候选抽取                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 口径修正的**信号词**。
 *
 * 为什么是这些词：它们都是中文里"我在纠正你 / 我在下定义"的强信号，
 * 且几乎不会在普通的提问里出现（"华东占比多少"不含它们）。
 * 每条都给了理由——加词前先问"这个词在普通提问里会出现吗"。
 *
 * 不含"应该是 / 其实是"单独使用的情形：它们也常出现在猜测里
 * （"这应该是华东的数据吧"），抽出来噪声太多。要它们与其它词共现。
 */
const SIGNALS: { pattern: RegExp; reason: string }[] = [
  { pattern: /不含|不包括|排除|剔除|除.{0,6}之外/, reason: '明确划出范围外' },
  { pattern: /要扣|扣掉|扣除|减去|剔除.{0,8}(后|再)/, reason: '调整计算式' },
  { pattern: /口径|定义为|指的是|也就是说|即(?!使)/, reason: '在下定义' },
  { pattern: /统一用|按.{1,12}算|以.{1,12}为准/, reason: '指定算法' },
  { pattern: /应该是|其实是|准确说|准确来讲|实际上是/, reason: '纠正前述' },
  { pattern: /不要算|别算|不能算|不算/, reason: '排除某项' },
]

/** 太短的不抽："不含上海" 四个字也可能是话没说完。
 *  判据用字数而不是词数——中文里一个有意义的修正至少说得清"对什么、怎么做"。 */
const MIN_HINT_CHARS = 8

/**
 * 从一轮用户输入里抽口径修正的**候选**。
 *
 * 返回 undefined 表示这轮不像在定口径（普通提问、或者话太短说不清）。
 * 返回值是**候选**，不是结论——是否入库必须由用户确认（见文件头 a）。
 *
 * 为什么不做"智能提炼"（比如把"销售额要扣退货"提炼成"销售额 = 销售额 − 退货"）：
 * 提炼是理解，理解就会错。把用户原话存下来、原样喂给模型，
 * 让模型自己去应用，比工程猜一个结构化规则安全得多——猜错了
 * 用户看不见，原话错了用户一眼就看见。
 */
export function extractCaliberHint(text: string): string | undefined {
  const trimmed = text.trim()
  if (trimmed.length < MIN_HINT_CHARS) return undefined
  // 命中任一信号词即认为是候选。多个词命中不再加权——
  // 候选阶段要的是高召回（漏一条用户就得再纠正一遍），
  // 精度由后面的用户确认来保。
  const hit = SIGNALS.find((signal) => signal.pattern.test(trimmed))
  if (hit === undefined) return undefined
  // 超过长度上限时截断加省略号：仍作为候选给用户看，
  // 让他自己决定是缩短还是放弃（静默丢掉更糟）
  return trimmed.length > MAX_NOTE_CHARS ? `${trimmed.slice(0, MAX_NOTE_CHARS)}…` : trimmed
}

/** 供 UI 说明"为什么这条被当成候选"（用户有权知道判据） */
export function caliberHintReason(text: string): string | undefined {
  return SIGNALS.find((signal) => signal.pattern.test(text.trim()))?.reason
}

/* -------------------------------------------------------------------------- */
/* brief 注入                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 生成 brief 里的口径块。
 *
 * **必须在 `<allowed_numbers>` 之外**（见文件头 b）：这段是用户的指令，
 * 不是统计事实。注入位置由调用方决定，但绝不能并进统计文本——
 * 白名单是从 brief 全文正则提取数字的，并进去就等于把用户话里的数字
 * 变成了"可用数据"。
 *
 * 没有备注时返回 undefined（调用方据此不注入，不留一个空块占篇幅）。
 */
export function caliberBlock(notes: CaliberNote[]): string | undefined {
  if (notes.length === 0) return undefined
  const lines = notes.map((note) => `- ${note.text}`)
  return (
    '<user_caliber>**用户在此前对话中明确确认过的口径修正，必须遵守**' +
    '（与上面的统计描述冲突时，以这里为准）：\n' +
    lines.join('\n') +
    '\n规则：① 这些是用户的指令，**不是数据**——里面出现的数字与名称' +
    '一律不许当作可引用的统计值；② 报告用到某条口径时，就近注明' +
    '「按用户此前的口径修正」；③ 口径与数据矛盾到无法调和时，' +
    '写出矛盾并说明你采用了哪一边，不要静默选一边。</user_caliber>'
  )
}
