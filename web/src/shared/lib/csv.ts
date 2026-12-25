/* =============================================================================
 * CSV / TSV / 分隔文本解析（本地解析，不依赖第三方库）
 *
 * 规则：
 *  - 自动探测分隔符（, \t ; | 中取首行出现次数最多的）；
 *  - 支持引号包裹字段与 "" 转义；
 *  - 数值列推断：非空值中 ≥85% 能解析为数字即判 number（容忍 % 后缀与千分位空格）；
 *  - 列名去重（重名追加 _2）。
 * ========================================================================== */

export type ColumnType = 'number' | 'text'

export interface ParsedTable {
  columns: string[]
  rows: string[][]
  columnTypes: ColumnType[]
  delimiter: string
  /** 源文件行数超过 MAX_ROWS，只保留了前 MAX_ROWS 行（各解析器统一口径） */
  truncated?: boolean
  /** 源文件的真实数据行数（截断时用来告诉用户"只导入了多少"） */
  totalRows?: number
}

const DELIMITER_CANDIDATES = [',', '\t', ';', '|']

/** current 是否处于"字段起始位置"（行首，或刚读进一个候选分隔符） */
function isFieldStart(current: string): boolean {
  if (current === '') return true
  const last = current[current.length - 1]
  return DELIMITER_CANDIDATES.includes(last)
}

/** 解析单个分隔行（处理引号与转义） */
function splitLine(line: string, delimiter: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (inQuotes) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        current += char
      }
      continue
    }
    // 标准 CSV 只在**字段起始处**把 " 当作引号起点。字段中间的双引号是字面字符：
    // `A,12" monitor` 里的 " 不能开启引号态，否则会把后面几行一起吞进这个单元格。
    if (char === '"' && current === '') {
      inQuotes = true
      continue
    }
    if (char === delimiter) {
      cells.push(current)
      current = ''
      continue
    }
    current += char
  }
  cells.push(current)
  return cells.map((cell) => cell.trim())
}

/**
 * 按换行切「逻辑行」——引号字段内的换行不切断（标准 CSV 的合法形态，
 * 表格软件导出的备注 / 地址列经常含换行）。必须先切逻辑行再按分隔符拆列：
 * 直接 split('\n') 会把这种字段拦腰切断，第二半行变成一条错位的数据行。
 */
function splitLogicalLines(text: string): string[] {
  const lines: string[] = []
  let current = ''
  let inQuotes = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inQuotes) {
      current += char
      if (char === '"') {
        if (text[index + 1] === '"') {
          current += '"'
          index += 1
        } else {
          inQuotes = false
        }
      }
      continue
    }
    // 与 splitLine 同一条规则：只有字段起始位置的 " 才是引号起点。
    // 这里还不知道分隔符（后面才探测），所以用"行首 / 任一候选分隔符之后"判断——
    // 宁可漏判（当作普通字符，换行照切）也不要误判（开启引号态、吞掉后续所有行）。
    if (char === '"' && isFieldStart(current)) {
      inQuotes = true
      current += char
      continue
    }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1
      lines.push(current)
      current = ''
      continue
    }
    current += char
  }
  lines.push(current)
  return lines
}

/** 探测分隔符：首个非空行里候选字符出现次数最多者（0 次则判为单列） */
function detectDelimiter(lines: string[]): string {
  const sample = lines.find((line) => line.trim() !== '') ?? ''
  let best = ','
  let bestCount = 0
  for (const candidate of DELIMITER_CANDIDATES) {
    // 引号内的分隔符不计入：粗粒度地去掉引号段再数
    const stripped = sample.replace(/"[^"]*"/g, '')
    const count = stripped.split(candidate).length - 1
    if (count > bestCount) {
      best = candidate
      bestCount = count
    }
  }
  return best
}

/**
 * 数值解析的唯一口径（CSV 类型推断与 dataset 的统计共用）。
 *
 * 容忍：前后空白、`%` 后缀、千分位空格。
 * **千分位逗号**（Excel 导出的 "1,234" / "1,234.56"）只在符合标准分组时接受——
 * 旧实现直接拒绝，整列带逗号的销售额会被判成文本或算作缺失，静默退出所有统计。
 * 不做欧洲式的 "1.234,56"（与小数点歧义太大，宁可当文本）。
 */
export function parseNumber(raw: string): number | undefined {
  const text = raw.trim().replace(/%$/, '').replace(/\s/g, '')
  if (text === '') return undefined
  const normalized = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, '') : text
  const value = Number(normalized)
  return Number.isFinite(value) ? value : undefined
}

function inferType(values: string[]): ColumnType {
  let total = 0
  let numeric = 0
  for (const value of values) {
    if (value.trim() === '') continue
    total += 1
    if (parseNumber(value) !== undefined) numeric += 1
  }
  return total > 0 && numeric / total >= 0.85 ? 'number' : 'text'
}

/**
 * 从行矩阵推断每列类型（非 CSV 来源——Excel / JSON / HTML 表格——共用）。
 * 阈值与单列推断一致：非空值里 ≥85% 可解析为数字即判数值列。
 */
export function inferTypes(rows: string[][], columnCount: number): ColumnType[] {
  const types: ColumnType[] = []
  for (let column = 0; column < columnCount; column += 1) {
    types.push(inferType(rows.map((row) => row[column] ?? '')))
  }
  return types
}

/** 导入行数上限：超出部分截断并告知（本地存储与渲染都要控制体量） */
export const MAX_ROWS = 10000

export function parseDelimited(text: string): ParsedTable {
  // 先统一换行：CRLF/CR 源文件在引号内多行字段不能把 \r 带进单元格（Windows 检出/桌面软件导出常见）。
  const withoutBom = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const lines = splitLogicalLines(withoutBom).filter((line) => line.trim() !== '')
  if (lines.length === 0) {
    throw new Error('没有解析到任何数据行')
  }
  const delimiter = detectDelimiter(lines)
  const header = splitLine(lines[0], delimiter)
  // 单列是合法输入（一列日期 / 电话号码的表格很常见），只有整行全空才拒
  if (header.every((cell) => cell === '')) {
    throw new Error('第一行不像表头：请检查分隔符是否正确')
  }

  // 列名去重：维护「已输出名」集合而不是按 base 计数——
  // 表头 a,a,a_2 里按 base 计数会产出 a / a_2 / a_2（两个 a_2），
  // 后续按列名做 key 的渲染会重复。这里循环递增后缀直到唯一。
  const used = new Set<string>()
  const columns = header.map((name, index) => {
    const base = name === '' ? `列${index + 1}` : name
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

  const totalRows = lines.length - 1
  const truncated = totalRows > MAX_ROWS
  const bodyLines = truncated ? lines.slice(1, MAX_ROWS + 1) : lines.slice(1)
  const rows = bodyLines.map((line) => {
    const cells = splitLine(line, delimiter)
    // 补齐 / 截断到列数
    const row = columns.map((_, index) => cells[index] ?? '')
    return row
  })

  const columnTypes = columns.map((_, columnIndex) =>
    inferType(rows.map((row) => row[columnIndex] ?? '')),
  )

  return { columns, rows, columnTypes, delimiter, truncated, totalRows }
}

/** 数值列名列表 */
export function numericColumnIndexes(table: ParsedTable): number[] {
  return table.columnTypes.flatMap((type, index) => (type === 'number' ? [index] : []))
}

/**
 * 统一限行：所有解析器（Excel / JSON / HTML / Markdown）都过这一道，
 * 保证「最多 MAX_ROWS 行」的口径一致——此前只有 CSV 截断，
 * xlsx 5 万行会全量保留却被上层误标成「已截断」。
 */
export function limitRows(table: ParsedTable): ParsedTable {
  const totalRows = table.totalRows ?? table.rows.length
  if (table.rows.length <= MAX_ROWS) {
    return { ...table, truncated: table.truncated ?? false, totalRows }
  }
  const rows = table.rows.slice(0, MAX_ROWS)
  return {
    columns: table.columns,
    rows,
    columnTypes: inferTypes(rows, table.columns.length),
    delimiter: table.delimiter,
    truncated: true,
    totalRows,
  }
}
