#!/usr/bin/env node
/**
 * doc-criteria.mjs —— 《通用说明文档编写手册》§7.1 的十条机器判据 + §7.3 的判别力实证。
 *
 * 为什么必须入库：先前唯一的文档对账驱动器住在 `android/build/`（被 .gitignore 忽略），
 * 清一次目录就没人能复跑 ⇒「已备好」等于复跑路径为零。本件在 `android/` 根，受 git 跟踪。
 *
 * 三条纪律（手册 §7.1 实现约定）：
 * ① **零依赖**：只用 node 内置能力，干净检出里能跑。
 * ② **扫描面要有下限**：断言至少扫到 N 份文档 / N 条链接 / N 个标题，否则空扫描恒绿。
 * ③ **先剥代码围栏与行内代码再判**：否则文档里的反面示例会被自己的判据命中。
 *    本仓已两次踩到：`D4` 里 `[t](u)` 的语法示例被误判死链；专题件的引用块元信息被误判缺失。
 *
 * 🔴 边界声明（手册 §7.1 尾注）：本件只验**文本属性**（链接、结构、字段、期限），
 *    **不验句子是否为真**。一句通顺但描述着已删除内容的话可以全绿。
 *    「门禁全绿」不等于「文档为真」——后者靠 §7.2 的人工复核清单。
 *
 * 用法：
 *   node android/doc-criteria.mjs                 全量十条
 *   node android/doc-criteria.mjs --only=c3,c6    窄口
 *   node android/doc-criteria.mjs --selftest      判别力实证（注入必红 + 还原复绿 + 哈希一致 + 反向对照）
 *   node android/doc-criteria.mjs --json          机读输出
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, unlinkSync, mkdirSync } from 'node:fs'
import { join, dirname, relative, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { normalizeEol } from './eol.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = normalize(join(HERE, '..'))
const DOCS = join(REPO, 'docs')

// ---------------------------------------------------------------- 工具

const sha = (b) => createHash('sha256').update(b).digest('hex')

/** 把代码围栏与行内代码替换成等长空格：保留行号与偏移，便于报错定位，又不让示例自命中。 */
export function maskCode(text) {
  const out = text.split('')
  const blank = (a, b) => { for (let i = a; i < b; i++) if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ' }
  // 围栏
  const fence = /^(```|~~~)/
  let inFence = false, fenceMark = ''
  let pos = 0
  for (const line of text.split('\n')) {
    const t = line.trimStart()
    if (!inFence && fence.test(t)) { inFence = true; fenceMark = t.slice(0, 3); blank(pos, pos + line.length) }
    else if (inFence) { blank(pos, pos + line.length); if (t.startsWith(fenceMark)) inFence = false }
    pos += line.length + 1
  }
  let s = out.join('')
  // 行内代码（跨行的不处理，避免误吞）
  s = s.replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length))
  return s
}

function walkMd(dir, acc = []) {
  if (!existsSync(dir)) return acc
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walkMd(p, acc)
    else if (e.name.endsWith('.md')) acc.push(p)
  }
  return acc
}

const rel = (p) => relative(REPO, p).split(sep).join('/')

/** 全部被扫描面：docs 树 + 仓根门面 + memory 树（它们也带元信息与链接）。 */
export function corpus() {
  const files = [...walkMd(DOCS)]
  for (const extra of [join(REPO, 'README.md'), join(REPO, 'AGENTS.md')]) if (existsSync(extra)) files.push(extra)
  files.push(...walkMd(join(REPO, 'memory')))
  const out = []
  for (const p of files.sort()) {
    /* 工作树是整树 CRLF（core.autocrlf=true）：不归一的话标题/元信息正则整体落空，
     * 而「落空」长得和「通过」一模一样（与 ci-probe 同一口径，见 eol.mjs 头注）。 */
    const raw = normalizeEol(readFileSync(p, 'utf8'))
    out.push({ path: p, rel: rel(p), raw, text: maskCode(raw), frozen: rel(p).includes('docs/archive/') })
  }
  return out
}

/** 元信息：认 YAML 前置块与引用块两种承载形式（手册 §6.1 允许引用块或表格）。 */
export function parseMeta(raw) {
  const s = maskCode(raw)
  const fields = {}
  let form = 'none'
  if (s.startsWith('---')) {
    const end = s.indexOf('\n---', 3)
    const block = end > 0 ? s.slice(3, end) : ''
    form = 'yaml'
    for (const line of block.split('\n')) {
      const i = line.indexOf('：')
      if (i > 0) fields[line.slice(0, i).trim().replace(/\*/g, '')] = line.slice(i + 1).trim()
    }
  } else {
    const lines = []
    for (const line of s.split('\n').slice(0, 60)) {
      if (line.startsWith('>')) lines.push(line.replace(/^>\s?/, '').trim())
      else if (lines.length && line.trim() === '') continue
      else if (lines.length) break
    }
    if (lines.some((l) => l.includes('元信息') || l.includes('创建日期'))) form = 'quote'
    for (const line of lines) {
      const m = /^\*\*(.+?)\*\*[：:]\s*(.*)$/.exec(line)
      if (m) fields[m[1].trim()] = m[2].trim()
      else {
        const i = line.indexOf('：')
        if (i > 0 && !line.startsWith('元信息')) fields[line.slice(0, i).trim().replace(/\*/g, '')] = line.slice(i + 1).trim()
      }
    }
  }
  return { fields, form }
}

const REQUIRED = ['创建日期', '当前状态', '权威范围', '不是权威', '所有者', '复核期限', '主导模式', '上次复核']
const DATE_RE = /^\d{4}-\d{2}-\d{2}/
const EXEMPT_RE = /不适用|豁免/
const GENERIC = ['这里', '点击', '详见', '链接', '此处', '见下', '如下']
const LINK_RE = /\[([^\]]*)\]\(([^)]+)\)/g

/** 中文锚点归一（手册 §6.4）：小写、去标点、空格转连字符、保留汉字与数字。 */
export function anchorOf(heading) {
  return heading.trim().toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim().replace(/\s+/g, '-')
}

function headings(text) {
  const out = []
  text.split('\n').forEach((line, i) => {
    const m = /^(#{1,6})\s+(.*)$/.exec(line)
    if (m) out.push({ level: m[1].length, title: m[2].trim(), line: i + 1 })
  })
  return out
}

/** 表格：按物理行取，列数按未转义竖线切。 */
function tables(text) {
  const out = []
  let cur = null
  text.split('\n').forEach((line, i) => {
    const t = line.trim()
    if (t.startsWith('|') && t.endsWith('|') && t.length > 1) {
      if (!cur) cur = { start: i + 1, rows: [] }
      const cells = t.slice(1, -1).split(/(?<!\\)\|/).length
      cur.rows.push({ line: i + 1, cells, text: t })
    } else if (cur) { out.push(cur); cur = null }
  })
  if (cur) out.push(cur)
  return out
}

// ---------------------------------------------------------------- 十条判据

const C = []
const def = (id, title, run) => C.push({ id, title, run })

/** c1 目录 ⇄ 二级标题双向一致。射程：有「目录」节的文档（现读只有 README.md，如实声明）。 */
def('c1', '目录 ⇄ 二级标题双向一致（标题少列 / 目录死项 / 目录重复）', (docs) => {
  const bad = [], scoped = []
  for (const d of docs) {
    const m = /^##\s+(?:本文)?目录\s*$([\s\S]*?)(?=^##\s|\Z)/m.exec(d.text)
    if (!m) continue
    scoped.push(d.rel)
    const items = [...m[1].matchAll(/^\s*[-*]\s+\[([^\]]+)\]\(#([^)]+)\)/gm)].map((x) => ({ text: x[1], anchor: x[2] }))
    /* 只排除「目录」/「本文目录」这两个章节标题本身——用子串 `/目录/` 会把合法的
     * 「目录结构」这类二级标题一起滤掉（2026-12-04 并行会话给 README 加了目录节后立现：
     * 目录项 `#目录结构` 被判死项）。过滤规则与上面匹配目录节的正则同口径。 */
    const h2 = headings(d.text).filter((h) => h.level === 2 && !/^(?:本文)?目录$/.test(h.title.trim()))
    const seen = new Set()
    for (const it of items) {
      if (seen.has(it.anchor)) bad.push(`${d.rel}: 目录重复项 #${it.anchor}`)
      seen.add(it.anchor)
      if (!h2.some((h) => anchorOf(h.title) === it.anchor)) bad.push(`${d.rel}: 目录死项 #${it.anchor}`)
    }
    for (const h of h2) {
      if (!seen.has(anchorOf(h.title))) bad.push(`${d.rel}: 二级标题「${h.title}」未列进目录`)
    }
  }
  if (!scoped.length) return { ok: false, status: 'NOT_RUN', detail: ['扫描面里没有一份带「目录」节的文档 ⇒ 本条无对象可判，记 NOT_RUN，不折成通过'] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`射程 ${scoped.length} 份（${scoped.join('、')}）；目录项与二级标题双向一致`] }
})

/** c2 锚点与标题一致（按归一规则复算）。 */
def('c2', '目录锚点等于按归一规则复算的结果', (docs) => {
  const bad = []; let n = 0
  for (const d of docs) {
    const hs = headings(d.text)
    for (const m of d.text.matchAll(/\[([^\]]+)\]\(#([^)]+)\)/g)) {
      n++
      const want = m[2]
      if (!hs.some((h) => anchorOf(h.title) === want)) bad.push(`${d.rel}: 锚点 #${want} 对不上任何标题（归一后）`)
    }
  }
  if (!n) return { ok: false, status: 'NOT_RUN', detail: ['扫描面里一个仓内锚点链接都没有 ⇒ 本条无对象可判'] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`${n} 个锚点链接逐个按归一规则复算，全部对得上`] }
})

/** c3 仓内相对链接可达。 */
def('c3', '仓内相对链接的目标文件存在', (docs) => {
  const bad = []; let n = 0
  for (const d of docs) {
    for (const m of d.text.matchAll(LINK_RE)) {
      const t = m[2].trim()
      if (/^(https?:|mailto:|#)/.test(t)) continue
      const p = t.split('#')[0]
      if (!p) continue
      n++
      const abs = normalize(join(dirname(d.path), p))
      if (!existsSync(abs)) bad.push(`${d.rel}: 链接目标不存在 → ${t}`)
    }
  }
  if (n < 20) return { ok: false, status: 'NOT_RUN', detail: [`只扫到 ${n} 条相对链接（下限 20）⇒ 扫描面不足，不判绿`] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`${n} 条相对链接全部可达`] }
})

/** c4 表格形状：列数与表头一致、一行写完一条记录。
 *  冻结层（docs/archive/）按目录级豁免：只增不改，既有形状缺陷登记不回改（手册 §6.1 尾注）。 */
def('c4', '表格每行列数等于表头，且记录不跨行', (docs) => {
  const bad = []; let n = 0, exempt = 0
  for (const d of docs) {
    if (d.frozen) { exempt++; continue }
    for (const t of tables(d.text)) {
      if (t.rows.length < 2) continue
      n++
      const head = t.rows[0].cells
      for (const r of t.rows) {
        if (r.cells !== head) bad.push(`${d.rel}:${r.line} 表格列数 ${r.cells} ≠ 表头 ${head}`)
      }
    }
  }
  if (n < 5) return { ok: false, status: 'NOT_RUN', detail: [`只扫到 ${n} 张表（下限 5）⇒ 扫描面不足`] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`${n} 张表逐行列数与表头一致；${exempt} 份冻结层按目录级豁免（只增不改，既有形状不回改）`] }
})

/**
 * c5 登记齐全（2026-12-04 重指到合并后结构）：日常文档在 `docs/INDEX.md` 登记，
 * records 顶层记录在 `records/INDEX.md` 登记。旧 `NN-` 类目录已随合并消失，
 * 原判据无对象可判；这里换成同一件事在新结构里的两个登记面，缺席仍逐份报红。
 */
def('c5', '日常文档与 records 记录都在各自索引登记', (docs) => {
  const docIndex = docs.find((d) => d.rel === 'docs/INDEX.md')
  if (!docIndex) return { ok: false, status: 'NOT_RUN', detail: ['读不到 docs/INDEX.md ⇒ 登记面对象缺席'] }
  const recordsDir = join(REPO, 'records')
  const recIndexPath = join(recordsDir, 'INDEX.md')
  if (!existsSync(recIndexPath)) return { ok: false, status: 'NOT_RUN', detail: ['读不到 records/INDEX.md ⇒ 登记面对象缺席'] }
  const recIndexText = maskCode(normalizeEol(readFileSync(recIndexPath, 'utf8')))
  const bad = []
  const daily = readdirSync(DOCS, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md') && e.name !== 'INDEX.md')
    .map((e) => e.name)
  for (const f of daily) {
    if (!docIndex.text.includes(f)) bad.push(`docs/${f}: 不在 docs/INDEX.md 登记`)
  }
  const records = readdirSync(recordsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md') && e.name !== 'INDEX.md')
    .map((e) => e.name)
  for (const f of records) {
    if (!recIndexText.includes(f)) bad.push(`records/${f}: 不在 records/INDEX.md 登记`)
  }
  if (daily.length < 8) return { ok: false, status: 'NOT_RUN', detail: [`只扫到 ${daily.length} 份日常文档（下限 8）`] }
  if (records.length < 12) return { ok: false, status: 'NOT_RUN', detail: [`只扫到 ${records.length} 份 records 记录（下限 12）`] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`日常 ${daily.length} 份 + records ${records.length} 份逐份登记齐全`] }
})

/** c6 元信息八字段（冻结层按目录级豁免；豁免声明必须在场）。 */
def('c6', '正文文档元信息八字段齐全（两种承载形式都认）', (docs) => {
  const bad = []; let n = 0, exempt = 0
  const archiveReadme = join(DOCS, 'archive', '2026-11-13-restructure', 'README.md')
  const hasExemption = existsSync(archiveReadme) && /目录级豁免/.test(normalizeEol(readFileSync(archiveReadme, 'utf8')))
  for (const d of docs) {
    if (d.frozen) {
      exempt++
      if (!hasExemption) bad.push('docs/archive/ 属冻结层但读不到目录级豁免声明 ⇒ 豁免不成立')
      continue
    }
    n++
    const { fields, form } = parseMeta(d.raw)
    if (form === 'none') { bad.push(`${d.rel}: 读不到元信息块（YAML 前置块或引用块都不在场）`); continue }
    const miss = REQUIRED.filter((k) => !(k in fields))
    if (miss.length) bad.push(`${d.rel}: 缺字段 ${miss.join('、')}`)
  }
  if (n < 10) return { ok: false, status: 'NOT_RUN', detail: [`只扫到 ${n} 份非冻结文档（下限 10）`] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`${n} 份正文八字段齐全；${exempt} 份冻结层按目录级豁免（声明在场）`] }
})

/** c7 复核期限：格式非法判红；超期只提醒不阻断（手册 §8.1）。 */
def('c7', '复核期限格式合法（超期只提醒，不判红）', (docs) => {
  const bad = [], warn = []; let n = 0
  const today = new Date().toISOString().slice(0, 10)
  for (const d of docs) {
    if (d.frozen) continue
    const { fields } = parseMeta(d.raw)
    const v = fields['复核期限']
    if (v === undefined) continue
    n++
    if (EXEMPT_RE.test(v)) continue
    if (!DATE_RE.test(v)) { bad.push(`${d.rel}: 复核期限格式非法「${v.slice(0, 30)}」`); continue }
    if (v.slice(0, 10) < today) warn.push(`${d.rel}: 已过期（${v.slice(0, 10)}），只提醒不阻断`)
  }
  if (!n) return { ok: false, status: 'NOT_RUN', detail: ['一个复核期限字段都没扫到'] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`${n} 个复核期限格式合法；过期 ${warn.length} 份（提醒，不阻断）`], warn }
})

/** c8 链接文字不许用泛化词。只判链接文字，不判正文叙述里的「详见」。 */
def('c8', '链接文字点名目标，不用泛化词', (docs) => {
  const bad = []; let n = 0
  for (const d of docs) {
    for (const m of d.text.matchAll(LINK_RE)) {
      n++
      const t = m[1].trim()
      if (GENERIC.includes(t)) bad.push(`${d.rel}: 链接文字是泛化词「${t}」→ ${m[2].slice(0, 40)}`)
    }
  }
  if (n < 20) return { ok: false, status: 'NOT_RUN', detail: [`只扫到 ${n} 条链接（下限 20）`] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`${n} 条链接文字逐个查，无泛化词`] }
})

/** c9 标题层级不许跳级。 */
def('c9', '标题层级不跳级（如二级直接到四级）', (docs) => {
  const bad = []; let n = 0
  for (const d of docs) {
    const hs = headings(d.text)
    n += hs.length
    let prev = 0
    for (const h of hs) {
      if (prev && h.level > prev + 1) bad.push(`${d.rel}:${h.line} 从 ${prev} 级跳到 ${h.level} 级（「${h.title.slice(0, 24)}」）`)
      prev = h.level
    }
  }
  if (n < 50) return { ok: false, status: 'NOT_RUN', detail: [`只扫到 ${n} 个标题（下限 50）`] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`${n} 个标题逐个查层级，无跳级`] }
})

/** c10 结构与残留：折叠块成对、模板占位符未替换、TODO 残留。 */
def('c10', '折叠块成对、无未替换占位符、无 TODO 残留', (docs) => {
  const bad = []; let n = 0
  const PLACEHOLDER = /<(?:文档标题|YYYY-MM-DD|相对路径|三位序号|日期|批次|本章回答什么问题|排除项|真正权威位置|角色名或团队名|复核周期规则|教程 \/ 操作指南 \/ 参考 \/ 解释 \/ 记录)>/
  for (const d of docs) {
    n++
    const open = (d.text.match(/<details\b/g) || []).length
    const close = (d.text.match(/<\/details>/g) || []).length
    if (open !== close) bad.push(`${d.rel}: <details> 不成对（开 ${open} / 闭 ${close}）`)
    for (const line of d.text.split('\n')) {
      if (PLACEHOLDER.test(line)) bad.push(`${d.rel}: 未替换的模板占位符 → ${line.trim().slice(0, 50)}`)
      if (/^\s*(?:<!--\s*)?TODO[:：]/.test(line)) bad.push(`${d.rel}: TODO 残留 → ${line.trim().slice(0, 50)}`)
    }
  }
  if (n < 10) return { ok: false, status: 'NOT_RUN', detail: [`只扫到 ${n} 份文档（下限 10）`] }
  return { ok: bad.length === 0, detail: bad.length ? bad : [`${n} 份文档折叠块成对、无占位符与 TODO 残留`] }
})

// ---------------------------------------------------------------- 扫描面下限

export function scanFloor(docs) {
  const links = docs.reduce((a, d) => a + [...d.text.matchAll(LINK_RE)].length, 0)
  const hs = docs.reduce((a, d) => a + headings(d.text).length, 0)
  const bad = []
  /* 2026-12-03 合并后扫描面 = 9 份日常 + MIGRATION + README + memory 两件（现读 13 份 / 126 链接 / 152 标题；2026-12-04 重定下限）。
   * 下限按新结构重定，仍留“删掉一两份就红”的余量：空扫描恒绿仍是红，判据未放宽。 */
  if (docs.length < 12) bad.push(`文档数 ${docs.length} < 下限 12`)
  if (links < 80) bad.push(`链接数 ${links} < 下限 80`)
  if (hs < 120) bad.push(`标题数 ${hs} < 下限 120`)
  return { ok: bad.length === 0, detail: bad.length ? bad : [`扫描面：${docs.length} 份文档 / ${links} 条链接 / ${hs} 个标题`], counts: { docs: docs.length, links, headings: hs } }
}

// ---------------------------------------------------------------- 判别力实证（手册 §7.3）

/**
 * 每条判据配一支注入靶 + 一支反向对照。
 * 注入点**从活文件现算**，不写死偏移；还原走 finally + applied 标志；
 * 还原后不仅复绿，还要 sha256 与改前逐字一致。
 */
const PROBES = [
  { id: 'c1', file: 'docs/MIGRATION-2026-12-03.md', kind: 'toc-dead',
    inject: (s) => s.replace(/^(\s*[-*]\s+\[[^\]]+\]\()#([^)]+)(\))/m, '$1#不存在的锚点$3'),
    desc: '把目录里一个锚点改成不存在的' },
  { id: 'c2', file: 'docs/MIGRATION-2026-12-03.md', kind: 'anchor',
    inject: (s) => s.replace(/\]\(#([^)]+)\)/, '](#绝不存在的锚点)'),
    desc: '把一个仓内锚点改成对不上任何标题的' },
  { id: 'c3', file: 'docs/INDEX.md', kind: 'link',
    inject: (s) => {
      // 靶必须现算：挑第一条**相对**链接（排除 http/#/mailto），不写死偏移。
      const m = /\[([^\]]*)\]\((?!https?:|#|mailto:)([^)]+)\)/.exec(s)
      if (!m) return s
      return s.slice(0, m.index) + `[${m[1]}](绝不存在的文件.md)` + s.slice(m.index + m[0].length)
    },
    desc: '把一条相对链接指向不存在的文件' },
  { id: 'c4', file: 'docs/INDEX.md', kind: 'table',
    inject: (s) => { const m = /^\|.*\|.*\|.*$/m.exec(s); return s.replace(m[0], m[0].replace(/\|([^|]*)\|$/, '|')) },
    desc: '删掉表格某行末尾一个单元格' },
  { id: 'c5', file: null, kind: 'new-file', desc: '在 docs/ 放一份未登记的新文档' },
  { id: 'c6', file: 'docs/INDEX.md', kind: 'meta',
    inject: (s) => s.replace(/^> \*\*所有者\*\*：.*$/m, ''), desc: '删掉元信息的「所有者」一行' },
  { id: 'c7', file: 'docs/INDEX.md', kind: 'date',
    inject: (s) => s.replace(/^> \*\*复核期限\*\*：\d{4}-\d{2}-\d{2}/m, '> **复核期限**：下个月'), desc: '把复核期限写成非法格式' },
  { id: 'c8', file: 'docs/INDEX.md', kind: 'generic',
    inject: (s) => s + '\n\n[这里](INDEX.md)\n', desc: '加一条链接文字为「这里」的链接' },
  { id: 'c9', file: 'docs/INDEX.md', kind: 'skip',
    inject: (s) => s.replace(/^## /m, '#### 跳级标题\n\n## '), desc: '在二级标题前插一个四级标题' },
  { id: 'c10', file: 'docs/INDEX.md', kind: 'details',
    inject: (s) => s + '\n\n<details>\n未闭合\n', desc: '加一个未闭合的 <details>' },
]

/** 反向对照：这些合法写法必须**不**被判红（防止判据写得太严罚正常写法）。 */
const REVERSE = [
  { id: 'c6', name: '引用块承载元信息', make: () => '# T\n\n> **元信息（手册 §6.1 八字段）**\n> **创建日期**：2026-11-13\n> **当前状态**：维护中\n> **权威范围**：x\n> **不是权威**：y\n> **所有者**：z\n> **复核期限**：2026-12-13\n> **主导模式**：参考\n> **上次复核**：2026-11-13\n' },
  { id: 'c7', name: '复核期限写「不适用（豁免）」', make: () => '# T\n\n---\n创建日期：2026-11-13\n当前状态：已归档\n权威范围：x\n不是权威：y\n所有者：z\n复核期限：不适用（冻结层，见目录级豁免声明）\n主导模式：记录\n上次复核：2026-11-13\n---\n' },
  { id: 'c8', name: '正文叙述里的「详见」不算泛化链接文字', make: () => '# T\n\n详见 [树内索引](INDEX.md) 的说明。\n' },
  { id: 'c3', name: '行内代码里的示例链接不算死链', make: () => '# T\n\n语法示例：`[t](u)` 与 `[x](不存在的文件.md)`。\n' },
]

function runOne(id, docs) {
  const c = C.find((x) => x.id === id)
  return c.run(docs)
}

export function selftest() {
  const out = []
  let pass = 0, fail = 0
  for (const p of PROBES) {
    const rec = { id: p.id, desc: p.desc }
    let target = null, before = null, applied = false, tmpFile = null
    try {
      if (p.kind === 'new-file') {
        tmpFile = join(DOCS, '__criteria_probe_unregistered.md')
        mkdirSync(dirname(tmpFile), { recursive: true })
        writeFileSync(tmpFile, '# 未登记的探针件\n\n本件由 doc-criteria --selftest 临时创建，用于证明 c5 有牙。\n')
        applied = true
      } else {
        target = join(REPO, p.file)
        before = readFileSync(target)
        const s = normalizeEol(before.toString('utf8'))
        const s2 = p.inject(s)
        if (s2 === s) { rec.result = 'FAIL'; rec.why = '注入没有改变原文（靶没命中）⇒ 这支实证不作数'; fail++; out.push(rec); continue }
        writeFileSync(target, s2)
        applied = true
      }
      const red = runOne(p.id, corpus())
      rec.redWhenInjected = red.ok === false
      if (red.ok !== false) { rec.result = 'FAIL'; rec.why = '注入后判据仍绿 ⇒ 恒真尺子'; fail++; out.push(rec); continue }
    } catch (e) {
      rec.result = 'FAIL'; rec.why = '注入期异常：' + e.message; fail++; out.push(rec); continue
    } finally {
      if (applied) {
        if (tmpFile) { if (existsSync(tmpFile)) unlinkSync(tmpFile) }
        else if (target && before) writeFileSync(target, before)
      }
    }
    // 还原后必须复绿，且哈希与改前一致
    const green = runOne(p.id, corpus())
    rec.greenAfterRestore = green.ok === true
    if (target && before) {
      const now = readFileSync(target)
      rec.hashRestored = sha(now) === sha(before)
      if (!rec.hashRestored) { rec.result = 'FAIL'; rec.why = '还原后哈希与改前不一致'; fail++; out.push(rec); continue }
    } else rec.hashRestored = true
    if (!rec.greenAfterRestore) { rec.result = 'FAIL'; rec.why = '还原后判据仍红（基线本来就有缺陷，或还原不彻底）'; fail++; out.push(rec); continue }
    rec.result = 'PASS'; pass++
    out.push(rec)
  }
  // 反向对照：在内存里造合法写法，确认判据不罚它
  const rev = []
  for (const r of REVERSE) {
    const tmp = join(DOCS, '__reverse_control.md')
    const prev = existsSync(tmp) ? readFileSync(tmp) : null
    try {
      writeFileSync(tmp, r.make())
      const res = runOne(r.id, corpus())
      const ok = res.ok === true
      rev.push({ id: r.id, name: r.name, notRed: ok, detail: ok ? '' : (res.detail || []).slice(0, 2) })
      if (!ok) fail++; else pass++
    } finally { if (prev) writeFileSync(tmp, prev); else if (existsSync(tmp)) unlinkSync(tmp) }
  }
  return { pass, fail, probes: out, reverse: rev }
}

// ---------------------------------------------------------------- 主

const argv = process.argv.slice(2)
const only = (argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean)
const asJson = argv.includes('--json')
const doSelftest = argv.includes('--selftest')

const docs = corpus()
const floor = scanFloor(docs)
const results = []
for (const c of C) {
  if (only.length && !only.includes(c.id)) continue
  let r
  try { r = c.run(docs) } catch (e) { r = { ok: false, status: 'ERROR', detail: ['判据自身抛异常：' + e.message] } }
  results.push({ id: c.id, title: c.title, ...r })
}

if (doSelftest) {
  const st = selftest()
  if (asJson) console.log(JSON.stringify({ floor, results, selftest: st }, null, 1))
  else {
    console.log('== 判别力实证（手册 §7.3：注入必红 + 还原复绿 + 哈希一致）==')
    for (const p of st.probes) console.log(`  [${p.result}] ${p.id} ${p.desc}${p.why ? ' — ' + p.why : ''}`)
    console.log('== 反向对照（合法写法不许被判红）==')
    for (const r of st.reverse) console.log(`  [${r.notRed ? 'PASS' : 'FAIL'}] ${r.id} ${r.name}${r.detail && r.detail.length ? ' — ' + r.detail.join(' / ') : ''}`)
    console.log(`== 实证汇总：${st.pass} 通过 / ${st.fail} 失败（${st.probes.length} 支注入靶 + ${st.reverse.length} 支反向对照）==`)
  }
  process.exit(st.fail === 0 && floor.ok ? 0 : 1)
}

if (asJson) {
  console.log(JSON.stringify({ floor, results }, null, 1))
} else {
  console.log('== 文档结构判据（手册 §7.1 十条；只验文本属性，不验句子为真）==')
  console.log('  ' + (floor.ok ? '[ok] ' : '[FAIL] ') + floor.detail.join(' / '))
  for (const r of results) {
    const tag = r.status === 'NOT_RUN' ? 'NOT_RUN' : r.ok ? 'ok' : 'FAIL'
    console.log(`  [${tag}] ${r.id} ${r.title}`)
    for (const d of (r.detail || []).slice(0, 12)) console.log('         ' + d)
    if ((r.detail || []).length > 12) console.log(`         …另 ${r.detail.length - 12} 条`)
    for (const w of (r.warn || []).slice(0, 5)) console.log('         [提醒] ' + w)
  }
  const red = results.filter((r) => !r.ok)
  console.log(`== 汇总：${results.length - red.length}/${results.length} 条通过${red.length ? '；红：' + red.map((r) => r.id).join('、') : ''} ==`)
  console.log('== 边界：本件只验文本属性。「门禁全绿」不等于「文档为真」，后者靠手册 §7.2 人工复核清单。==')
}
process.exit(floor.ok && results.every((r) => r.ok) ? 0 : 1)
