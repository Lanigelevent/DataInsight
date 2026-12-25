/* =============================================================================
 * 电子表格格式解析（Excel 系 / OpenDocument / Numbers）——SheetJS 封装。
 *
 * SheetJS 实际读支持（官方 formats 文档 + 包内 README 核实）：
 *   XLSX / XLSM / XLSB（Excel 2007+ 与 97-2003）、ODS / FODS（OpenDocument，
 *   LibreOffice 默认格式）、NUMBERS（苹果）、SYLK、PRN、DBF。
 * **不包含 WPS 专有的 .et**——那是与 BIFF 不兼容的私有二进制格式，
 *   遇到时如实引导用户「用 WPS 另存为 .xlsx」，不假装能解析。
 *
 * 二进制文件必须整块读 ArrayBuffer；SheetJS 的 read 接受 ArrayBuffer。
 * ========================================================================== */

import type { WorkBook, WorkSheet } from 'xlsx'
import { inferTypes, parseNumber, type ColumnType, type ParsedTable } from './csv'

/**
 * 单元格 → 字符串。
 *
 * 两处必须按类型判断，不能直接 String(cell.v)：
 *  - **错误值**（#N/A / #DIV/0! / #VALUE!）在 SheetJS 里是 `t: 'e'` + 数字错误码，
 *    String 之后会变成 "42" / "7"，被当成真实数值进入均值、IQR、相关性；
 *  - **日期时间**：`cellDates: true` 给的是 Date，只格式化日期部分会把同一天里的
 *    不同时刻压成同一个 x（日内趋势被合并）。
 */
function cellToText(value: unknown, type?: string): string {
  if (value === undefined || value === null) return ''
  if (type === 'e') return ''
  if (value instanceof Date) {
    const pad = (part: number) => String(part).padStart(2, '0')
    const date = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
    const hours = value.getHours()
    const minutes = value.getMinutes()
    const seconds = value.getSeconds()
    // 只有真的带时间才输出时分，纯日期保持 YYYY-MM-DD（别给所有日期都加 00:00）
    if (hours === 0 && minutes === 0 && seconds === 0) return date
    return `${date} ${pad(hours)}:${pad(minutes)}`
  }
  return String(value)
}

/** 取工作表里实际有数据的矩形区域，转成字符串行矩阵 */
function sheetRows(sheet: WorkSheet, utils: { decode_range: (ref: string) => { s: { r: number; c: number }; e: { r: number; c: number } }; encode_cell: (ref: { r: number; c: number }) => string }): string[][] {
  const ref = sheet['!ref']
  if (!ref) return []
  const range = utils.decode_range(ref)
  const rows: string[][] = []
  for (let row = range.s.r; row <= range.e.r; row += 1) {
    const line: string[] = []
    for (let column = range.s.c; column <= range.e.c; column += 1) {
      const cell = sheet[utils.encode_cell({ r: row, c: column })]
      line.push(cell ? cellToText(cell.v, cell.t) : '')
    }
    rows.push(line)
  }
  return rows
}

export interface SheetPick {
  /** 工作表名（数据取自哪张表） */
  sheet: string
  table: ParsedTable
  /** 全部工作表名（多 sheet 时让用户知道还有别的） */
  sheetNames: string[]
  /**
   * **其余工作表的概要**（多 sheet 文件的真正信息量在这里）。
   *
   * 为什么必须带走：参照的人工监测总结报告是 12.3 万字，信息来自 21 张工作表
   * （坑外水位 / 土体测斜 / 墙身测斜 / 一层~六层轴力 / 裂缝…）。旧实现只取
   * 第一张有数据的表，其余 20 张连读都没读——于是报告的信息量上限被压到
   * 1/21，那之后无论怎么扩 brief、怎么分章，都只是在把 1/21 的信息写长。
   *
   * 存**概要**而不是全量行：21 张表全塞进 localStorage 会爆（那份文件 11MB）。
   * 概要只留模型引用得到的部分——列清单、行数、数值列的量级、文本列的结构，
   * 几 KB 就能代表一张表，与 dataset.fullStats 是同一种"预计算后喂模型"的思路。
   */
  extraSheets: SheetDigest[]
}

/** 一张非主表的概要：够模型讲清"这张表有什么、量级多大" */
export interface SheetDigest {
  name: string
  /** 有效行数（剔全空行） */
  rows: number
  columns: string[]
  /** 数值列的量级（均值 / 最小 / 最大） */
  numeric: { name: string; mean: number; min: number; max: number }[]
  /** 文本列的分组结构（前若干组的行数，够讲"主要分布在哪些类"） */
  groups: { column: string; top: { label: string; count: number }[] }[]
  /** 第一张表明细（前两行），让模型知道字段长什么样 */
  head: string[][]
  /**
   * **观测日期列的个数**（监测宽表专用）。
   *
   * 为什么单列一个字段：基坑监测这类文件是「测点 × 观测日期」的宽表——
   * 实测土体测斜 792 列里 790 列是日期（2020-07-12、2020-07-21…），
   * 垂直位移 1023 列几乎全是日期。把列清单全列进 brief 会撑到 14.8 万字，
   * 上下文直接爆。而它真正该说的是「751 个测点 × 790 个观测日期」。
   */
  dateColumns: number
  /** 观测日期列的首末（有 dateColumns 时给，够讲监测跨度） */
  dateRange?: [string, string]
}

/** 日期形态的列名：监测宽表把每个观测日期做成一列 */
const DATE_COLUMN = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/

/** 列清单最多列几个（宽表剩下的都是同形态日期列，逐个列没有信息） */
const DIGEST_MAX_COLUMNS = 10

/**
 * 解析电子表格二进制（async：xlsx 库动态加载，只有选 Excel / ODS 文件时才拉，
 * 只导 CSV 的用户不为这 ~350KB 付首屏成本）。
 *
 * 多 sheet 策略：主表取**第一个有数据的** sheet（这是 Excel / Numbers 用户的
 * 普遍预期，也是现有分析功能的对象）；**其余每一张都算一份概要带出去**——
 * 它们不是"多余的表"，而是同一份监测记录里的不同监测项，丢掉就是丢掉信息。
 *
 * `onProgress` 给导入进度用：21 张表逐张算概要，大文件上是秒级操作，
 * 没有进度反馈时用户看到的是"点了导入然后什么都没发生"。
 */
const MAX_SPREADSHEET_BYTES = 25 * 1024 * 1024

export async function parseSpreadsheet(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (done: number, total: number, current: string) => void,
): Promise<SheetPick> {
  if (buffer.byteLength > MAX_SPREADSHEET_BYTES) {
    throw new Error(`表格文件超过 ${MAX_SPREADSHEET_BYTES / 1024 / 1024}MB 上限，请先裁剪后再导入`)
  }
  const { read, utils } = await import('xlsx')
  const workbook: WorkBook = read(buffer, { type: 'array', cellDates: true })
  const sheetNames = workbook.SheetNames
  if (sheetNames.length === 0) {
    throw new Error('这个文件里没有工作表')
  }

  let chosen: { name: string; rows: string[][] } | undefined
  for (const name of sheetNames) {
    const rows = sheetRows(workbook.Sheets[name], utils)
    const hasData = rows.some((row) => row.some((cell) => cell.trim() !== ''))
    if (hasData) {
      chosen = { name, rows }
      break
    }
  }
  if (!chosen) {
    throw new Error('所有工作表都是空的')
  }

  // 其余表逐个算概要。单张表文件（绝大多数 CSV 转存 / 简单表格）不走这条路。
  const extraSheets: SheetDigest[] = []
  for (let index = 0; index < sheetNames.length; index += 1) {
    const name = sheetNames[index]
    if (name === chosen.name) continue
    onProgress?.(index + 1, sheetNames.length, name)
    const digest = digestSheet(name, sheetRows(workbook.Sheets[name], utils))
    if (digest) extraSheets.push(digest)
  }

  return { sheet: chosen.name, table: rowsToTable(chosen.rows, fileName), sheetNames, extraSheets }
}

/** 一张表的概要上限：再大的表也只讲前面这些，够了 */
const DIGEST_MAX_GROUPS = 4
const DIGEST_TOP_N = 8

/** 算一张非主表的概要。全空表返回 undefined（不进 brief，省字数） */
function digestSheet(name: string, rawRows: string[][]): SheetDigest | undefined {
  const rows = rawRows.filter((row) => row.some((cell) => cell.trim() !== ''))
  if (rows.length === 0) return undefined
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  if (width === 0) return undefined
  // 补齐到等宽（SheetJS 给的是稀疏行，尾部缺列）
  const grid = rows.map((row) => {
    const line = [...row]
    while (line.length < width) line.push('')
    return line
  })
  const header = grid[0].map((cell) => cell.trim())
  const columns = header.map((cell, index) => cell || `第 ${index + 1} 列`)
  // 只统计**有名字的列**：监测表常见多层表头 / 合并单元格，后几百列的列名是空的。
  // 空名列 fallback 成「第 781 列」进了 brief，模型既讲不了它是什么，
  // 还会把 numeric 段撑满（实测土体分层沉降 700+ 个空列名）。
  // 同名列也只留第一个（宽表按测点分组时「深度」「本次」会重复出现）。
  const named: number[] = []
  const seenNames = new Set<string>()
  header.forEach((cell, index) => {
    if (cell === '' || seenNames.has(cell)) return
    seenNames.add(cell)
    named.push(index)
  })
  // 宽表识别：列名是日期的算观测日期列。基坑监测文件一张表能有上千个日期列，
  // 逐个列进 brief 会直接把上下文撑爆（实测 19 张表 = 14.8 万字）。
  const dateIndexes = named.filter((index) => DATE_COLUMN.test(header[index]))
  const isWide = dateIndexes.length > named.length * 0.5
  const dateRange: [string, string] | undefined =
    dateIndexes.length >= 2
      ? [header[dateIndexes[0]], header[dateIndexes[dateIndexes.length - 1]]]
      : undefined
  const body = grid.slice(1)
  if (body.length === 0) {
    // 只有一行（多半是说明文字）：给个空概要，让模型知道这张表存在
    return {
      name,
      rows: 0,
      columns: named.map((index) => columns[index]).slice(0, DIGEST_MAX_COLUMNS),
      numeric: [],
      groups: [],
      head: [],
      dateColumns: dateIndexes.length,
      dateRange,
    }
  }
  // 宽表只统计非日期列（日期列是同形态的量测值，逐个统计没有意义）
  const statColumns = isWide ? named.filter((index) => !DATE_COLUMN.test(header[index])) : named
  const types = inferTypes(body, width)
  const numeric: SheetDigest['numeric'] = []
  const groups: SheetDigest['groups'] = []
  for (const column of statColumns) {
    const values = body.map((row) => row[column] ?? '')
    if (types[column] === 'number') {
      const numbers = values.map(parseNumber).filter((value): value is number => value !== undefined)
      if (numbers.length >= 2) {
        numeric.push({
          name: columns[column],
          mean: numbers.reduce((sum, value) => sum + value, 0) / numbers.length,
          min: Math.min(...numbers),
          max: Math.max(...numbers),
        })
      }
      continue
    }
    // 文本列：只给分组结构（计数前 N 名），不逐行罗列。
    // 前提是"确实有重复"——每个值只出现一两次的是编号列（测点号、订单号），
    // 把它当前 N 名讲出来等于罗列 ID，没有信息量（实测「初始值」列 125 个
    // 测点 125 个不同值，被判成文本后成了「6.8357 1 行、11.34 2 行」这种噪音）。
    if (types[column] === 'text') {
      const counts = new Map<string, number>()
      for (const value of values) {
        const key = value.trim()
        if (key === '') continue
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      if (counts.size < 2 || counts.size > 200) continue
      const top = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, DIGEST_TOP_N)
        .map(([label, count]) => ({ label, count }))
      // 至少两组重复出现过才算"有结构"
      if (top.filter((item) => item.count >= 3).length < 2) continue
      groups.push({ column: columns[column], top })
    }
  }
  return {
    name,
    rows: body.length,
    // 宽表的 columns 只留非日期列（日期列用 dateColumns / dateRange 表达）
    columns: statColumns.map((index) => columns[index]).slice(0, DIGEST_MAX_COLUMNS),
    numeric: numeric.slice(0, DIGEST_MAX_GROUPS),
    groups: groups.slice(0, DIGEST_MAX_GROUPS),
    head: grid.slice(0, 2).map((row) => row.slice(0, DIGEST_MAX_COLUMNS)),
    dateColumns: dateIndexes.length,
    dateRange,
  }
}

/** 原始行矩阵 → ParsedTable（第一行当表头，裁掉全空的首尾行与全空列） */
function rowsToTable(rawRows: string[][], fileName: string): ParsedTable {
  const rows = rawRows.map((row) => [...row])
  while (rows.length > 0 && rows[rows.length - 1].every((cell) => cell.trim() === '')) {
    rows.pop()
  }
  if (rows.length === 0) throw new Error(`${fileName} 里没有数据`)

  // 裁掉全空列（表格右侧常见的空白列）。
  // 用 reduce 而不是 Math.max(...rows)：13 万行时展开参数会超过 V8 上限直接抛 RangeError，
  // 用户看到的是 "Maximum call stack size exceeded"。
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  const keepColumns: number[] = []
  for (let column = 0; column < width; column += 1) {
    if (rows.some((row) => (row[column] ?? '').trim() !== '')) keepColumns.push(column)
  }
  if (keepColumns.length === 0) throw new Error(`${fileName} 里没有数据`)

  // 报表标题行：首行只有一个非空单元格、第二行有多个——首行是"销售数据"这类标题，
  // 真正的表头在下一行。不剥离的话列名会变成「销售数据 / 列2」，真实表头还会混进数据。
  const nonEmptyIn = (row: string[] | undefined) =>
    row === undefined ? 0 : keepColumns.filter((column) => (row[column] ?? '').trim() !== '').length
  if (keepColumns.length > 1 && nonEmptyIn(rows[0]) === 1 && nonEmptyIn(rows[1]) >= 2) {
    rows.shift()
  }

  const header = keepColumns.map((column) => (rows[0][column] ?? '').trim())
  const body = rows.slice(1).map((row) => keepColumns.map((column) => (row[column] ?? '').trim()))
  const columns = dedupeHeaders(header)
  // 只有表头时如实返回 0 行：旧实现会补一条全空行，页面显示"已导入 1 行"，
  // 和 CSV 的行为不一致（CSV 是 0 行），质量分也会算出一个假的 50 分。
  return { columns, rows: body, columnTypes: inferTypes(body, columns.length), delimiter: '\t' }
}

/** 列名去重 + 空列名兜底（与 csv.ts 同口径） */
function dedupeHeaders(header: string[]): string[] {
  // 与 csv.ts 同口径：按「已输出名」集合循环递增，
  // 表头 a,a,a_2 得到 a / a_2 / a_2_2（按 base 计数会产出两个 a_2）
  const used = new Set<string>()
  return header.map((name, index) => {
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
}

export type { ColumnType }
