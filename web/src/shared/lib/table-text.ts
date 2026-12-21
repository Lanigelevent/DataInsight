/* =============================================================================
 * 文本类表格解析：JSON / HTML 表格 / Markdown 表格 → ParsedTable。
 * 零依赖（正则 + JSON.parse），同时服务两个场景：
 *   1. 文件导入（.json / .html / .htm / .md）；
 *   2. 粘贴识别（从表格软件 / 网页 / 文档复制的碎片先过这里的探测器）。
 * ========================================================================== */

import { inferTypes, type ParsedTable } from './csv'

/** 把首行当表头的行矩阵收敛成 ParsedTable（公共收尾） */
function toTable(header: string[], body: string[][]): ParsedTable {
  const seen = new Map<string, number>()
  const columns = header.map((name, index) => {
    const base = name.trim() === '' ? `列${index + 1}` : name.trim()
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    return count === 1 ? base : `${base}_${count}`
  })
  // 统一列宽（HTML / Markdown 来源可能有残缺单元格）
  const rows = body.map((row) => columns.map((_, index) => (row[index] ?? '').trim()))
  return { columns, rows, columnTypes: inferTypes(rows, columns.length), delimiter: '\t' }
}

/** JSON：数组-of-对象（最常见）或数组-of-数组 */
export function parseJsonTable(text: string): ParsedTable {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('不是合法的 JSON')
  }
  // 容忍 { data: [...] } / { rows: [...] } 包装
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const wrapped = data as Record<string, unknown>
    const inner = wrapped.data ?? wrapped.rows ?? wrapped.items ?? wrapped.list
    if (Array.isArray(inner)) data = inner
  }
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('JSON 需要是对象数组（或数组的数组）')
  }

  const first = data[0]
  if (Array.isArray(first)) {
    // 数组的数组：第一行是表头，数据从第二行开始（否则表头行会被当成一条数据）
    const header = (first as unknown[]).map((_, index) => `列${index + 1}`)
    const body = (data as unknown[][]).slice(1).map((row) => row.map(stringify))
    return toTable(header, body)
  }
  if (first && typeof first === 'object') {
    // 列顺序按首个对象的键序；后续对象补齐缺失键
    const columns: string[] = []
    for (const item of data) {
      if (item && typeof item === 'object') {
        for (const key of Object.keys(item)) {
          if (!columns.includes(key)) columns.push(key)
        }
      }
    }
    const body = (data as Record<string, unknown>[]).map((item) =>
      columns.map((column) => stringify(item[column])),
    )
    return toTable(columns, body)
  }
  throw new Error('JSON 需要是对象数组（或数组的数组）')
}

function stringify(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/** HTML 表格：抽出所有 <tr>，单元格取 <td>/<th>，去标签留文本 */
export function parseHtmlTable(text: string): ParsedTable {
  const rows: string[][] = []
  const trPattern = /<tr[^>]*>([\s\S]*?)<\/tr>/gi
  let trMatch = trPattern.exec(text)
  while (trMatch) {
    const cells: string[] = []
    const cellPattern = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi
    let cellMatch = cellPattern.exec(trMatch[1])
    while (cellMatch) {
      cells.push(stripTags(cellMatch[1]))
      cellMatch = cellPattern.exec(trMatch[1])
    }
    if (cells.length > 0) rows.push(cells)
    trMatch = trPattern.exec(text)
  }
  if (rows.length < 2) {
    throw new Error('没有找到 HTML 表格（至少需要表头一行 + 数据一行）')
  }
  return toTable(rows[0], rows.slice(1))
}

/** Markdown 表格：| a | b | 形式，第二行是 |---|---| 分隔行要跳过 */
export function parseMarkdownTable(text: string): ParsedTable {
  const lines = text.split(/\r\n|\r|\n/)
  const rows: string[][] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('|')) continue
    const cells = trimmed
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim())
    // 跳过分隔行（|---|:--:|）
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell) || cell === '')) continue
    if (cells.length > 0) rows.push(cells)
  }
  if (rows.length < 2) {
    throw new Error('没有找到 Markdown 表格（至少需要表头一行 + 数据一行）')
  }
  return toTable(rows[0], rows.slice(1))
}

/** 去 HTML 标签 + 实体解码（表格单元格够用的最小集） */
function stripTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/* -----------------------------------------------------------------------------
 * 粘贴探测器：一段来源不明的文本，判断它更像哪种表格。
 * 顺序有讲究：先验特征最鲜明的（Markdown 分隔行 / HTML 标签 / JSON 结构），
 * 最后才落到 CSV——CSV 是最宽容的格式，放最后当兜底。
 * -------------------------------------------------------------------------- */

export type PasteKind = 'markdown' | 'html' | 'json' | 'csv'

export function detectPasteKind(text: string): PasteKind {
  const trimmed = text.trim()
  if (/^\s*[[{]/.test(trimmed)) return 'json'
  if (/<t[rh][\s>]/i.test(trimmed) || /<table[\s>]/i.test(trimmed)) return 'html'
  if (/^\s*\|.*\|/m.test(trimmed) && /\|\s*:?-{2,}/.test(trimmed)) return 'markdown'
  return 'csv'
}

/** 按探测结果解析粘贴内容 */
export function parsePasted(text: string): ParsedTable {
  const kind = detectPasteKind(text)
  switch (kind) {
    case 'json':
      return parseJsonTable(text)
    case 'html':
      return parseHtmlTable(text)
    case 'markdown':
      return parseMarkdownTable(text)
    default:
      // CSV 走 csv.ts 的 parseDelimited（引号 / 分隔符探测 / 类型推断都在那边）
      throw new Error('__csv__')
  }
}
