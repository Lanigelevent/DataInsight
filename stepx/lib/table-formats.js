/* DataInsight · 多格式表格解析（零依赖：手写 + Node 内置 zlib）
 *
 * 支持范围（能力的描述文字就从这里推导，UI 不另写一份）：
 *   表格文本  csv / tsv / txt（分隔符自动探测；UTF-8 / UTF-16 BOM / GB18030 兜底）
 *   数据交换  json（对象数组 / 二维数组 / {rows|data|records|items:[...]} 包裹）
 *   电子表格  xlsx / xlsm（共享字符串、内联字符串、日期样式、稀疏单元格、多工作表）
 *   LibreOffice  ods / fods（office:value-type、重复行/列、多表）
 *   文档表格  docx（文档里的第 N 张表）
 *   网页/笔记 html / htm、md / markdown（第一张表）
 *
 * 明确不做的（抛出**可操作**的引导，不假装解析成功）：
 *   xls（BIFF8 二进制）、WPS .et、Numbers、PDF 内嵌表格、PPTX 内嵌表格。
 *   理由与 web 版 table-file.ts 一致：这些要么是私有二进制、要么版式识别不可靠，
 *   给错数据比不给更糟；一律引导「另存为 xlsx / csv」。
 *
 * 口径：
 *   1) 解析结果与 insight_import_table 同形（columns / rows / columnTypes / totalRows / truncated），
 *      这样下游分析能力不必知道数据是从哪种格式进来的。
 *   2) 行数上限 10000、列数上限 512；超了如实截断并在 notes 里说清楚。
 *   3) 任何一步读不懂都抛中文错误，说明是哪个格式的哪个部件（不说"解析失败"了事）。
 */
const path = require('node:path')
const lib = require('./insight-lib.cjs')
const { readZip } = require('./zip')

const MAX_ROWS = 10000
const MAX_COLUMNS = 512
const MAX_FILE_BYTES = 25 * 1024 * 1024

const TEXT_EXTENSIONS = new Set(['csv', 'tsv', 'txt'])
const JSON_EXTENSIONS = new Set(['json'])
const HTML_EXTENSIONS = new Set(['html', 'htm'])
const MD_EXTENSIONS = new Set(['md', 'markdown'])

const INPUT_FORMATS = [
  { ext: 'csv / tsv / txt', label: '分隔文本', hint: '第一行表头，自动探测逗号/制表符/分号/竖线' },
  { ext: 'json', label: 'JSON', hint: '对象数组、二维数组，或 {rows|data|records|items:[...]} 包裹' },
  { ext: 'xlsx / xlsm', label: 'Excel', hint: '取一张工作表（可用 sheet 指定名称或序号）' },
  { ext: 'ods / fods', label: 'OpenDocument', hint: '取一张工作表（可用 sheet 指定名称或序号）' },
  { ext: 'docx', label: 'Word 文档', hint: '取文档里的第一张表（可用 sheet 指定第几张）' },
  { ext: 'html / htm', label: '网页表格', hint: '取第一张 <table>' },
  { ext: 'md / markdown', label: 'Markdown', hint: '取第一张管道表' },
]

const DEFERRED_INPUTS = [
  { ext: 'xls', reason: '旧版 Excel 的二进制格式（BIFF8）', action: '请在 Excel / WPS 里「另存为」.xlsx 后再导入' },
  { ext: 'et', reason: 'WPS 专有的 .et 格式', action: '请在 WPS 里「另存为」.xlsx 后再导入' },
  { ext: 'numbers', reason: 'Apple Numbers 的包格式', action: '请导出为 .xlsx 或 .csv 后再导入' },
  { ext: 'pdf', reason: 'PDF 里的表格提取依赖版式识别，容易导进错数据', action: '请另存为 Excel / CSV 后再导入' },
  { ext: 'pptx / ppt', reason: '幻灯片里的表格不是数据表', action: '请从表格里「复制」，或另存为 .xlsx 后再导入' },
]

const SUPPORTED_LABEL = INPUT_FORMATS.map((f) => f.ext.split(' / ')[0].toUpperCase()).join(' / ')

/* ---------------- 小工具：XML 属性、实体、文本 ---------------- */

function attrsOf(text) {
  const out = Object.create(null)
  const re = /([A-Za-z_][-A-Za-z0-9_.:]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m
  while ((m = re.exec(text))) out[m[1]] = m[2] !== undefined ? m[2] : m[3]
  return out
}

function decodeXml(text) {
  return String(text)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function stripTags(html) {
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
}

function normalizeSpace(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim()
}

function textOf(entries, name, what) {
  const buf = entries.get(name)
  if (!buf) throw new Error(`这个文件里找不到${what}（缺少 ${name}），可能已损坏或不是该格式`)
  return buf.toString('utf8')
}

function extensionOf(fileName) {
  const base = String(fileName || '').split(/[\\/]/).pop() || ''
  const at = base.lastIndexOf('.')
  return at > 0 ? base.slice(at + 1).toLowerCase() : ''
}

/* ---------------- 编码 ---------------- */

function decodeText(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: buf.subarray(3).toString('utf8'), encoding: 'utf-8' }
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le' }
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf-16be' }
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' }
  } catch {
    /* 不是合法 UTF-8：中文环境里最常见的是 GBK/GB18030 导出的 CSV。
     * Node 默认带 full-icu 时能解；解不了再退回 UTF-8 并**如实告诉调用方**。 */
    try {
      return { text: new TextDecoder('gb18030').decode(buf), encoding: 'gb18030' }
    } catch {
      return { text: buf.toString('utf8'), encoding: 'utf-8（含无法解码的字节）' }
    }
  }
}

/* ---------------- 列名与类型 ---------------- */

function normalizeColumns(header) {
  const used = new Set()
  return header.map((name, index) => {
    const base = String(name == null ? '' : name).trim() === '' ? `列${index + 1}` : String(name).trim()
    if (!used.has(base)) {
      used.add(base)
      return base
    }
    let suffix = 2
    while (used.has(`${base}_${suffix}`)) suffix += 1
    const unique = `${base}_${suffix}`
    used.add(unique)
    return unique
  })
}

function numberLike(raw) {
  const text = String(raw).trim().replace(/%$/, '').replace(/\s/g, '')
  if (text === '') return undefined
  const normalized = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, '') : text
  const value = Number(normalized)
  return Number.isFinite(value) ? value : undefined
}

/** 与 web/src/shared/lib/csv.ts 的 inferType 同一条规则：非空单元格里 ≥85% 可解析为数字才算 number */
function inferTypes(rows, columns) {
  return columns.map((_, index) => {
    let total = 0
    let numeric = 0
    for (const row of rows) {
      const value = String(row[index] == null ? '' : row[index]).trim()
      if (value === '') continue
      total += 1
      if (numberLike(value) !== undefined) numeric += 1
    }
    return total > 0 && numeric / total >= 0.85 ? 'number' : 'text'
  })
}

function finalize(input) {
  const notes = input.notes ? input.notes.slice() : []
  let columns = input.columns.map((c) => (c == null ? '' : String(c)))
  let rows = input.rows.map((r) => (Array.isArray(r) ? r : [r]))

  const widest = rows.reduce((max, row) => Math.max(max, row.length), columns.length)
  if (widest > columns.length) {
    for (let i = columns.length; i < widest; i += 1) columns.push(`列${i + 1}`)
  }
  if (columns.length > MAX_COLUMNS) {
    notes.push(`列数 ${columns.length} 超过上限 ${MAX_COLUMNS}，只保留前 ${MAX_COLUMNS} 列`)
    columns = columns.slice(0, MAX_COLUMNS)
  }
  columns = normalizeColumns(columns)

  const body = rows
    .map((row) => columns.map((_, i) => {
      const v = row[i]
      if (v === undefined || v === null) return ''
      return typeof v === 'string' ? v : String(v)
    }))
    .filter((row) => row.some((cell) => cell !== ''))

  if (columns.length === 0) throw new Error('表格没有表头：第一行是空的，无法确定列名')
  if (body.length === 0) throw new Error('表格没有数据行：只有表头或内容为空，无法分析')

  const totalRows = typeof input.totalRows === 'number' ? input.totalRows : body.length
  const truncated = input.truncated === true || totalRows > body.length
  if (truncated) notes.push(`源表共 ${totalRows} 行，按上限只导入前 ${body.length} 行`)

  const columnTypes = Array.isArray(input.columnTypes) && input.columnTypes.length >= columns.length
    ? input.columnTypes.slice(0, columns.length)
    : inferTypes(body, columns)

  return {
    columns,
    rows: body,
    columnTypes,
    delimiter: input.delimiter == null ? null : input.delimiter,
    truncated,
    totalRows,
    format: input.format,
    sheet: input.sheet || null,
    sheetNames: input.sheetNames || null,
    encoding: input.encoding || null,
    notes,
  }
}

/* ---------------- 分隔文本 / JSON / HTML / Markdown ---------------- */

function parseDelimitedText(text, format, notes, encoding) {
  const table = lib.parseDelimited(text)
  return finalize({
    columns: table.columns,
    rows: table.rows,
    columnTypes: table.columnTypes,
    delimiter: table.delimiter,
    totalRows: table.totalRows,
    truncated: table.truncated,
    format,
    encoding: encoding || null,
    notes,
  })
}

function parseJsonText(text, notes) {
  let data
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (err) {
    throw new Error(`JSON 解析失败：${err.message}。请确认文件是完整、合法的 JSON`)
  }
  let list = data
  if (!Array.isArray(list) && data && typeof data === 'object') {
    for (const key of ['rows', 'data', 'records', 'items', 'list', 'result']) {
      if (Array.isArray(data[key])) {
        list = data[key]
        notes.push(`从包裹字段 ${key} 里取数组`)
        break
      }
    }
  }
  if (!Array.isArray(list)) {
    throw new Error('JSON 里没找到表格：需要对象数组、二维数组，或 {rows|data|records|items:[...]} 形式')
  }
  if (list.length === 0) throw new Error('JSON 数组是空的，没有可分析的数据行')

  if (list.every((item) => Array.isArray(item))) {
    const [header, ...body] = list
    return finalize({ columns: header, rows: body, format: 'json', totalRows: body.length, notes })
  }
  if (list.every((item) => item !== null && typeof item === 'object')) {
    const keys = []
    const seen = new Set()
    for (const item of list) {
      for (const key of Object.keys(item)) {
        if (!seen.has(key)) {
          seen.add(key)
          keys.push(key)
        }
      }
    }
    const rows = list.map((item) => keys.map((key) => {
      const value = item[key]
      if (value === undefined || value === null) return ''
      if (typeof value === 'object') return JSON.stringify(value)
      if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
      return value
    }))
    return finalize({ columns: keys, rows, format: 'json', totalRows: rows.length, notes })
  }
  const rows = list.map((value) => [value === null || value === undefined ? '' : String(value)])
  notes.push('JSON 顶层是简单值数组，已按单列「值」导入')
  return finalize({ columns: ['值'], rows, format: 'json', totalRows: rows.length, notes })
}

function parseHtmlText(text, notes) {
  const table = text.match(/<table\b[^>]*>([\s\S]*?)<\/table>/i)
  if (!table) throw new Error('这个网页里没有 <table> 表格；如果数据在脚本里，请另存为 CSV / JSON 后再导入')
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
  const cellRe = /<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi
  const rows = []
  let rowMatch
  while ((rowMatch = rowRe.exec(table[1]))) {
    const row = []
    let cellMatch
    cellRe.lastIndex = 0
    while ((cellMatch = cellRe.exec(rowMatch[1]))) {
      const attrs = attrsOf(cellMatch[2])
      const span = Math.max(1, Math.min(MAX_COLUMNS, Number.parseInt(attrs.colspan || '1', 10) || 1))
      const value = normalizeSpace(decodeXml(stripTags(cellMatch[3])))
      for (let i = 0; i < span; i += 1) row.push(value)
      if (attrs.rowspan && Number.parseInt(attrs.rowspan, 10) > 1) {
        notes.push('表格含纵向合并单元格（rowspan），已按左上角值展开，合并区域内的后续行可能错位')
      }
    }
    if (row.length) rows.push(row)
  }
  if (rows.length === 0) throw new Error('网页里的 <table> 没有任何行')
  const [header, ...body] = rows
  return finalize({ columns: header, rows: body, format: 'html', totalRows: body.length, notes })
}

function parseMarkdownText(text, notes) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const isSeparator = (line) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)
  let at = -1
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].includes('|') && isSeparator(lines[i])) {
      at = i
      break
    }
  }
  if (at < 1) throw new Error('Markdown 里没有管道表（| 列 | 列 | 加一行 |---|---|）')

  const splitRow = (line) => {
    let body = line.trim()
    if (body.startsWith('|')) body = body.slice(1)
    if (body.endsWith('|')) body = body.slice(0, -1)
    const cells = []
    let current = ''
    for (let i = 0; i < body.length; i += 1) {
      const ch = body[i]
      if (ch === '\\' && body[i + 1] === '|') {
        current += '|'
        i += 1
      } else if (ch === '|') {
        cells.push(current)
        current = ''
      } else current += ch
    }
    cells.push(current)
    return cells.map((cell) => cell.trim()
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'))
  }

  const header = splitRow(lines[at - 1])
  const rows = []
  for (let i = at + 1; i < lines.length && lines[i].includes('|'); i += 1) {
    if (lines[i].trim() === '') break
    rows.push(splitRow(lines[i]))
  }
  if (rows.length === 0) throw new Error('Markdown 表格只有表头，没有数据行')
  return finalize({ columns: header, rows, format: 'markdown', totalRows: rows.length, notes })
}

/* ---------------- XLSX ---------------- */

function columnIndexFromRef(ref) {
  const m = /^([A-Z]+)/.exec(String(ref || ''))
  if (!m) return -1
  let index = 0
  for (const ch of m[1]) index = index * 26 + (ch.charCodeAt(0) - 64)
  return index - 1
}

function columnName(index) {
  let n = index + 1
  let name = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    name = String.fromCharCode(65 + rem) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

function textRuns(xml) {
  const cleaned = String(xml).replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '')
  const out = []
  for (const m of cleaned.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)) out.push(decodeXml(m[1]))
  return out.join('')
}

function styleKinds(stylesXml) {
  const kinds = new Map()
  if (!stylesXml) return kinds
  const custom = new Map()
  for (const m of stylesXml.matchAll(/<(?:\w+:)?numFmt\b([^>]*)\/?>/g)) {
    const a = attrsOf(m[1])
    const id = Number.parseInt(a.numFmtId, 10)
    if (Number.isFinite(id)) custom.set(id, a.formatCode || '')
  }
  const xfs = stylesXml.match(/<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/)
  if (!xfs) return kinds
  let index = 0
  for (const m of xfs[1].matchAll(/<(?:\w+:)?xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:\w+:)?xf>)/g)) {
    const a = attrsOf(m[1])
    const id = Number.parseInt(a.numFmtId || '0', 10)
    const kind = kindOfNumFmt(id, custom.get(id))
    if (kind) kinds.set(index, kind)
    index += 1
  }
  return kinds
}

function kindOfNumFmt(id, code) {
  if ((id >= 14 && id <= 17) || (id >= 27 && id <= 36) || id === 50 || id === 57) return 'date'
  if (id === 22 || id === 58 || id === 59) return 'datetime'
  if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47)) return 'time'
  if (!code) return null
  const bare = String(code)
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\./g, '')
    .replace(/_.?/g, '')
  const hasDate = /[yd]/i.test(bare)
  const hasTime = /[hs]/i.test(bare)
  if (hasDate && hasTime) return 'datetime'
  if (hasDate) return 'date'
  if (hasTime) return 'time'
  return null
}

function timeText(serial) {
  let seconds = Math.round((((serial % 1) + 1) % 1) * 86400)
  if (seconds >= 86400) seconds -= 86400
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const p = (n) => String(n).padStart(2, '0')
  return `${p(h)}:${p(m)}:${p(s)}`
}

function dateText(serial, kind) {
  if (!Number.isFinite(serial)) return String(serial)
  if (kind === 'time') return timeText(serial)
  /* Excel 1900 日期系统里 60 是那个不存在的 1900-02-29；60 之前要把差补回来，
   * 否则 1900-01 的日期会整体早一天。数据表里虽少见，但错一天也是错。 */
  const adjusted = serial < 60 ? serial + 1 : serial
  const ms = Math.round((adjusted - 25569) * 86400000)
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return String(serial)
  const p = (n) => String(n).padStart(2, '0')
  const ymd = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
  if (kind === 'datetime') return `${ymd} ${timeText(serial)}`
  return ymd
}

function relTargetToPath(target, baseDir) {
  if (!target) return null
  let t = String(target).replace(/^\/+/, '')
  if (t.startsWith(`${baseDir}/`)) t = t.slice(baseDir.length + 1)
  t = path.posix.join(baseDir, t)
  t = path.posix.normalize(t)
  if (t.startsWith('..') || t.includes('/../')) return null
  return t
}

function parseWorksheet(xml, ctx) {
  const notes = []
  let rows = []
  let total = 0
  let truncated = false
  let headerSeen = false
  let uncached = 0
  let droppedColumns = 0
  const maxColumns = ctx.maxColumns

  const rowRe = /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g
  let rowMatch
  while ((rowMatch = rowRe.exec(xml))) {
    const row = []
    let previous = -1
    const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g
    let cellMatch
    while ((cellMatch = cellRe.exec(rowMatch[2] || ''))) {
      const a = attrsOf(cellMatch[1])
      let col = columnIndexFromRef(a.r)
      if (col < 0) col = previous + 1
      previous = col
      if (col >= maxColumns) {
        droppedColumns += 1
        continue
      }
      const cell = cellValueOf(a, cellMatch[2] || '', ctx)
      if (cell.uncached) uncached += 1
      row[col] = cell.value == null ? '' : cell.value
    }
    if (!row.some((v) => v !== undefined && v !== '')) continue
    total += 1
    if (!headerSeen) {
      headerSeen = true
      rows.push(row)
      continue
    }
    if (rows.length <= MAX_ROWS) rows.push(row)
    else truncated = true
  }

  if (droppedColumns > 0) notes.push(`有 ${droppedColumns} 个单元格超出列上限 ${maxColumns}，已忽略`)
  if (uncached > 0) notes.push(`有 ${uncached} 个公式单元格没有缓存结果（Excel 未计算过），按空值导入`)
  return { rows, total, truncated, notes }
}

function cellValueOf(attrs, inner, ctx) {
  const type = attrs.t || 'n'
  const vMatch = inner.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/)
  const raw = vMatch ? decodeXml(vMatch[1]).trim() : ''
  if (type === 'inlineStr') {
    const isMatch = inner.match(/<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/)
    return { value: isMatch ? textRuns(isMatch[1]) : '' }
  }
  if (type === 's') {
    const index = Number.parseInt(raw, 10)
    return { value: Number.isInteger(index) && ctx.shared[index] !== undefined ? ctx.shared[index] : '' }
  }
  if (type === 'str') return { value: raw }
  if (type === 'b') return { value: raw === '' ? '' : raw === '1' ? 'TRUE' : 'FALSE' }
  if (type === 'e') return { value: raw }
  if (raw === '') return { value: '', uncached: /<(?:\w+:)?f\b/.test(inner) }
  const kind = ctx.styleKinds.get(Number.parseInt(attrs.s || '0', 10))
  if (kind) {
    const serial = Number(raw)
    if (Number.isFinite(serial)) return { value: dateText(serial, kind) }
  }
  return { value: raw }
}

function parseXlsx(entries, opts) {
  const notes = []
  const workbookXml = textOf(entries, 'xl/workbook.xml', '工作簿定义')
  const relXml = entries.has('xl/_rels/workbook.xml.rels') ? entries.get('xl/_rels/workbook.xml.rels').toString('utf8') : ''
  const rels = new Map()
  for (const m of relXml.matchAll(/<(?:\w+:)?Relationship\b([^>]*)\/?>/g)) {
    const a = attrsOf(m[1])
    if (a.Id && a.Target) rels.set(a.Id, a.Target)
  }
  const sheets = []
  for (const m of workbookXml.matchAll(/<(?:\w+:)?sheet\b([^>]*)\/?>/g)) {
    const a = attrsOf(m[1])
    if (!a.name) continue
    const rid = a['r:id'] || a.id
    sheets.push({ name: a.name, file: relTargetToPath(rels.get(rid), 'xl') })
  }
  if (sheets.length === 0) throw new Error('xlsx 里没有工作表（workbook.xml 的 sheets 是空的）')

  const shared = []
  if (entries.has('xl/sharedStrings.xml')) {
    const xml = entries.get('xl/sharedStrings.xml').toString('utf8')
    for (const m of xml.matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)) shared.push(textRuns(m[1]))
  }
  const styleMap = styleKinds(entries.has('xl/styles.xml') ? entries.get('xl/styles.xml').toString('utf8') : '')
  const ctx = { shared, styleKinds: styleMap, maxColumns: MAX_COLUMNS }

  let start = 0
  if (opts.sheet !== undefined && opts.sheet !== null && String(opts.sheet).trim() !== '') {
    const raw = String(opts.sheet).trim()
    const byName = sheets.findIndex((s) => s.name === raw)
    const index = Number.parseInt(raw, 10)
    if (byName >= 0) start = byName
    else if (Number.isInteger(index) && index >= 1 && index <= sheets.length) start = index - 1
    else throw new Error(`没有名为「${raw}」的工作表；现有：${sheets.map((s) => s.name).join('、')}（也可用 1~${sheets.length} 的序号）`)
  }

  let chosen = null
  for (let i = start; i < sheets.length; i += 1) {
    if (!sheets[i].file || !entries.has(sheets[i].file)) {
      if (i === start && opts.sheet !== undefined) {
        throw new Error(`工作表「${sheets[i].name}」的数据部件缺失，这个文件可能已损坏`)
      }
      notes.push(`工作表「${sheets[i].name}」的部件缺失，已跳过`)
      continue
    }
    const parsed = parseWorksheet(entries.get(sheets[i].file).toString('utf8'), ctx)
    notes.push(...parsed.notes)
    if (parsed.rows.length < 2) {
      if (i === start && opts.sheet !== undefined) {
        throw new Error(`工作表「${sheets[i].name}」没有数据行（只有表头或整张表是空的）`)
      }
      continue
    }
    chosen = { ...parsed, sheet: sheets[i].name, index: i }
    if (i !== start) notes.push(`工作表「${sheets[start].name}」是空的，改读「${sheets[i].name}」`)
    break
  }
  if (!chosen) throw new Error(`所有工作表都没有数据行；工作表有：${sheets.map((s) => s.name).join('、')}`)

  const [header, ...body] = chosen.rows
  return finalize({
    columns: header,
    rows: body,
    totalRows: chosen.total - 1,
    truncated: chosen.truncated,
    format: 'xlsx',
    sheet: chosen.sheet,
    sheetNames: sheets.map((s) => s.name),
    notes,
  })
}

/* ---------------- ODS / FODS ---------------- */

function odsCellValue(attrs, inner) {
  const type = attrs['office:value-type']
  if (type === 'float' || type === 'percentage' || type === 'currency') return attrs['office:value'] ?? ''
  if (type === 'date') return attrs['office:date-value'] ?? ''
  if (type === 'time') return attrs['office:time-value'] ?? ''
  if (type === 'boolean') return attrs['office:boolean-value'] === 'true' ? 'TRUE' : 'FALSE'
  const paragraphs = []
  for (const m of String(inner).matchAll(/<(?:\w+:)?p\b[^>]*>([\s\S]*?)<\/(?:\w+:)?p>/g)) {
    paragraphs.push(normalizeSpace(decodeXml(stripTags(m[1]))))
  }
  if (paragraphs.length) return paragraphs.join('\n')
  return attrs['office:string-value'] ?? ''
}

function parseOdsXml(xml, opts, format) {
  const notes = []
  const tables = []
  const tableRe = /<(?:\w+:)?table(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?table>)/g
  let m
  while ((m = tableRe.exec(xml))) {
    const a = attrsOf(m[1])
    tables.push({ name: a['table:name'] || a.name || `表${tables.length + 1}`, body: m[2] || '' })
  }
  if (tables.length === 0) throw new Error('ODS 里没有工作表（content.xml 里找不到 table:table）')

  let start = 0
  if (opts.sheet !== undefined && opts.sheet !== null && String(opts.sheet).trim() !== '') {
    const raw = String(opts.sheet).trim()
    const byName = tables.findIndex((t) => t.name === raw)
    const index = Number.parseInt(raw, 10)
    if (byName >= 0) start = byName
    else if (Number.isInteger(index) && index >= 1 && index <= tables.length) start = index - 1
    else throw new Error(`没有名为「${raw}」的工作表；现有：${tables.map((t) => t.name).join('、')}（也可用 1~${tables.length} 的序号）`)
  }

  let chosen = null
  for (let i = start; i < tables.length; i += 1) {
    const parsed = parseOdsTable(tables[i].body)
    notes.push(...parsed.notes)
    if (parsed.rows.length < 2) {
      if (i === start && opts.sheet !== undefined) throw new Error(`工作表「${tables[i].name}」没有数据行`)
      continue
    }
    chosen = { ...parsed, sheet: tables[i].name }
    if (i !== start) notes.push(`工作表「${tables[start].name}」是空的，改读「${tables[i].name}」`)
    break
  }
  if (!chosen) throw new Error(`所有工作表都没有数据行；工作表有：${tables.map((t) => t.name).join('、')}`)

  const [header, ...body] = chosen.rows
  return finalize({
    columns: header,
    rows: body,
    totalRows: chosen.total - 1,
    truncated: chosen.truncated,
    format,
    sheet: chosen.sheet,
    sheetNames: tables.map((t) => t.name),
    notes,
  })
}

function parseOdsTable(body) {
  const notes = []
  const rows = []
  let total = 0
  let truncated = false
  let repeatedRowsSkipped = 0
  const rowRe = /<(?:\w+:)?table-row(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?table-row>)/g
  let rowMatch
  while ((rowMatch = rowRe.exec(body))) {
    const rowAttrs = attrsOf(rowMatch[1])
    const repeat = Math.max(1, Math.min(MAX_ROWS + 1, Number.parseInt(rowAttrs['table:number-rows-repeated'] || '1', 10) || 1))
    const row = []
    let col = 0
    const cellRe = /<(?:\w+:)?(?:covered-table-cell|table-cell)(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?(?:covered-table-cell|table-cell)>)/g
    let cellMatch
    while ((cellMatch = cellRe.exec(rowMatch[2] || ''))) {
      const a = attrsOf(cellMatch[1])
      const span = Math.max(1, Math.min(MAX_COLUMNS, Number.parseInt(a['table:number-columns-repeated'] || '1', 10) || 1))
      const isCovered = /^<(?:\w+:)?covered-table-cell/.test(cellMatch[0])
      const value = isCovered ? '' : odsCellValue(a, cellMatch[2] || '')
      const take = Math.min(span, Math.max(1, MAX_COLUMNS - col))
      for (let k = 0; k < take; k += 1) row[col + k] = value
      col += take
      if (span > take) notes.push(`有单元格横向重复 ${span} 次，超出列上限 ${MAX_COLUMNS}，已截断`)
    }
    if (!row.some((v) => v !== undefined && v !== '')) {
      if (repeat > 1) repeatedRowsSkipped += repeat
      continue
    }
    for (let k = 0; k < repeat; k += 1) {
      total += 1
      if (rows.length < MAX_ROWS + 1) rows.push(row.slice())
      else truncated = true
    }
  }
  if (repeatedRowsSkipped > 0) notes.push(`跳过了 ${repeatedRowsSkipped} 个重复的空行`)
  return { rows, total, truncated, notes }
}

/* ---------------- DOCX ---------------- */

function parseDocx(entries, opts) {
  const notes = []
  const xml = textOf(entries, 'word/document.xml', '正文部件')
  const tables = []
  const tableRe = /<(?:\w+:)?tbl\b[^>]*>([\s\S]*?)<\/(?:\w+:)?tbl>/g
  let m
  while ((m = tableRe.exec(xml))) tables.push(m[1])
  if (tables.length === 0) throw new Error('这个 Word 文档里没有表格；请把数据整理成表格，或另存为 CSV 后再导入')

  let index = 0
  if (opts.sheet !== undefined && opts.sheet !== null && String(opts.sheet).trim() !== '') {
    const n = Number.parseInt(String(opts.sheet).trim(), 10)
    if (!Number.isInteger(n) || n < 1 || n > tables.length) {
      throw new Error(`这个文档里有 ${tables.length} 张表，表序号要从 1 到 ${tables.length}（收到 ${opts.sheet}）`)
    }
    index = n - 1
  }
  if (tables.length > 1) notes.push(`文档里有 ${tables.length} 张表，只取第 ${index + 1} 张（可用 sheet 指定别的）`)

  const rows = []
  const rowRe = /<(?:\w+:)?tr\b[^>]*>([\s\S]*?)<\/(?:\w+:)?tr>/g
  let rowMatch
  while ((rowMatch = rowRe.exec(tables[index]))) {
    const row = []
    const cellRe = /<(?:\w+:)?tc\b[^>]*>([\s\S]*?)<\/(?:\w+:)?tc>/g
    let cellMatch
    while ((cellMatch = cellRe.exec(rowMatch[1]))) {
      const cell = cellMatch[1]
      const grid = /<(?:\w+:)?gridSpan\b[^>]*w:val="(\d+)"/.exec(cell)
      const span = Math.max(1, Math.min(MAX_COLUMNS, grid ? Number.parseInt(grid[1], 10) : 1))
      const pieces = []
      for (const t of cell.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)) pieces.push(decodeXml(t[1]))
      const value = normalizeSpace(pieces.join(''))
      for (let k = 0; k < span; k += 1) row.push(value)
      if (/<(?:\w+:)?vMerge\b/.test(cell)) {
        notes.push('表格含纵向合并单元格（vMerge），已按左上角值展开，合并区域内的后续行可能错位')
      }
    }
    if (row.length) rows.push(row)
  }
  if (rows.length < 2) throw new Error(`文档第 ${index + 1} 张表没有数据行（只有表头或整张表是空的）`)
  const [header, ...body] = rows
  return finalize({
    columns: header,
    rows: body,
    totalRows: body.length,
    format: 'docx',
    sheet: `第 ${index + 1} 张表`,
    notes,
  })
}

/* ---------------- 入口 ---------------- */

function hintFor(ext) {
  const hit = DEFERRED_INPUTS.find((item) => item.ext.split(' / ').includes(ext))
  if (hit) return `${hit.reason}，暂不支持。${hit.action}`
  return `暂不支持 .${ext || '未知'} 格式。支持：${INPUT_FORMATS.map((f) => f.ext).join('、')}`
}

function looksLikeZip(buf) {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5 || buf[2] === 7)
}

/**
 * 解析一个文件。
 * @param {Buffer} buf 文件内容
 * @param {string} fileName 原始文件名（只用来判扩展名与命名，不参与读盘）
 * @param {{sheet?: string|number}} opts
 */
function parseTableFile(buf, fileName, opts = {}) {
  if (!Buffer.isBuffer(buf)) throw new Error('内部错误：parseTableFile 需要 Buffer')
  if (buf.length === 0) throw new Error('文件是空的（0 字节），没有可分析的数据')
  if (buf.length > MAX_FILE_BYTES) {
    throw new Error(`文件 ${Math.round(buf.length / 1024 / 1024)} MB，超过 ${MAX_FILE_BYTES / 1024 / 1024} MB 上限，请先在原工具里截取需要的部分`)
  }
  const ext = extensionOf(fileName)

  if (buf.subarray(0, 4).toString('latin1') === '%PDF') throw new Error(hintFor('pdf'))
  if (buf.length >= 8 && buf.readUInt32BE(0) === 0xd0cf11e0) {
    throw new Error(hintFor(ext === 'et' ? 'et' : 'xls'))
  }

  if (looksLikeZip(buf)) {
    let entries
    try {
      entries = readZip(buf)
    } catch (err) {
      throw new Error(`这个文件像是 zip 包（Excel / Word / ODS 都这样封装），但打不开：${err.message}`)
    }
    if (entries.has('xl/workbook.xml')) return parseXlsx(entries, opts)
    if (entries.has('word/document.xml')) return parseDocx(entries, opts)
    if (entries.has('content.xml') && entries.has('META-INF/manifest.xml')) return parseOdsXml(textOf(entries, 'content.xml', '表格内容'), opts, 'ods')
    if (entries.has('ppt/presentation.xml')) throw new Error(hintFor('pptx'))
    if (entries.has('Index/Document.iwa') || ext === 'numbers') throw new Error(hintFor('numbers'))
    throw new Error('这个 zip 包不是可识别的表格文件（既不是 xlsx / ods，也不是 docx）')
  }

  if (ext === 'fods') {
    const { text } = decodeText(buf)
    return parseOdsXml(text, opts, 'fods')
  }
  if (JSON_EXTENSIONS.has(ext)) {
    const { text, encoding } = decodeText(buf)
    return withEncoding(parseJsonText(text, []), encoding)
  }
  if (HTML_EXTENSIONS.has(ext)) {
    const { text, encoding } = decodeText(buf)
    return withEncoding(parseHtmlText(text, []), encoding)
  }
  if (MD_EXTENSIONS.has(ext)) {
    const { text, encoding } = decodeText(buf)
    return withEncoding(parseMarkdownText(text, []), encoding)
  }

  const { text, encoding } = decodeText(buf)
  if (/\u0000/.test(text.slice(0, 4096))) {
    throw new Error(hintFor(ext))
  }
  const trimmed = text.trim()
  if (!trimmed) throw new Error('文件里没有可解析的内容（空文件或只有空白字符）')

  /* 扩展名不可信时按内容让路：txt 里可能是 JSON 或 HTML 表格。
   * 只看开头字符，不做启发式猜测——猜错会把「一份普通 CSV」解释成别的东西。 */
  if (!JSON_EXTENSIONS.has(ext) && !HTML_EXTENSIONS.has(ext) && !MD_EXTENSIONS.has(ext)) {
    if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && canParseJson(trimmed)) {
      return withEncoding(parseJsonText(trimmed, ['按内容识别为 JSON（扩展名是 .' + ext + '）']), encoding)
    }
    if (/^<(!doctype|html|table)/i.test(trimmed) && /<table\b/i.test(trimmed)) {
      return withEncoding(parseHtmlText(trimmed, ['按内容识别为 HTML 表格（扩展名是 .' + ext + '）']), encoding)
    }
  }

  if (TEXT_EXTENSIONS.has(ext) || !ext || ['slk', 'prn', 'dbf', 'dif'].includes(ext)) {
    const notes = []
    if (encoding !== 'utf-8') notes.push(`文件按 ${encoding} 解码（不是 UTF-8）`)
    try {
      return parseDelimitedText(text, ext || 'text', notes, encoding)
    } catch (err) {
      throw new Error(`${err.message}。支持：${INPUT_FORMATS.map((f) => f.ext).join('、')}`)
    }
  }
  throw new Error(hintFor(ext))
}

function canParseJson(text) {
  try {
    JSON.parse(text.replace(/^\uFEFF/, ''))
    return true
  } catch {
    return false
  }
}

function withEncoding(table, encoding) {
  if (encoding && encoding !== 'utf-8') table.encoding = encoding
  return table
}

module.exports = {
  parseTableFile,
  parseDelimitedText,
  parseJsonText,
  parseHtmlText,
  parseMarkdownText,
  parseXlsx,
  parseOdsXml,
  parseDocx,
  inferTypes,
  normalizeColumns,
  extensionOf,
  hintFor,
  decodeText,
  INPUT_FORMATS,
  DEFERRED_INPUTS,
  SUPPORTED_LABEL,
  MAX_ROWS,
  MAX_COLUMNS,
  MAX_FILE_BYTES,
  columnName,
}
