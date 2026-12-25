/* DataInsight · 数据集序列化（CSV / TSV / JSON）
 *
 * 单一来源：insight_export_table（界面里"导出表格文本"）与 insight_export_file（落成文件）
 * 都从这里取；两处各写一份单元格转义，迟早在引号 / 换行上分叉。
 *
 * 口径：
 *   - 数字列里能解析成数字的单元格，在 JSON 里给 number（类型是导入时推断的，不现猜）；
 *   - 其余一律给字符串，空单元格给空串——不把"空"变成 null 再让下游判空两次。
 */
function csvCell(value, delimiter) {
  const text = value === undefined || value === null ? '' : String(value)
  if (
    text.includes(delimiter) ||
    text.includes('\n') ||
    text.includes('\r') ||
    text.includes('"')
  ) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r'])

/** CSV/TSV 文件导出的公式注入中和：文本危险首字符前置单引号；数值列里的数字（含负数）保持不变。 */
function spreadsheetSafeCell(value, columnType) {
  const text = value === undefined || value === null ? '' : String(value)
  if (text === '') return text
  if (columnType === 'number' && numberValue(text) !== undefined) return text
  return FORMULA_PREFIXES.has(text[0]) ? `'${text}` : text
}

function datasetToDelimitedForSpreadsheet(dataset, delimiter) {
  const delim = delimiter || dataset.delimiter || ','
  const header = dataset.columns.map((column) => csvCell(spreadsheetSafeCell(column), delim)).join(delim)
  const body = dataset.rows
    .map((row) => row.map((cell, index) => csvCell(spreadsheetSafeCell(cell, dataset.columnTypes && dataset.columnTypes[index]), delim)).join(delim))
    .join('\n')
  return body ? `${header}\n${body}` : header
}

function datasetToDelimited(dataset, delimiter) {
  const delim = delimiter || dataset.delimiter || ','
  const header = dataset.columns.map((column) => csvCell(column, delim)).join(delim)
  const body = dataset.rows
    .map((row) => row.map((cell) => csvCell(cell, delim)).join(delim))
    .join('\n')
  return body ? `${header}\n${body}` : header
}

function numberValue(raw) {
  const text = String(raw).trim().replace(/%$/, '').replace(/\s/g, '')
  if (text === '') return undefined
  const normalized = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, '') : text
  const value = Number(normalized)
  return Number.isFinite(value) ? value : undefined
}

function datasetToJsonRows(dataset) {
  return dataset.rows.map((row) => {
    const out = {}
    dataset.columns.forEach((column, index) => {
      const cell = row[index] === undefined || row[index] === null ? '' : String(row[index])
      if (dataset.columnTypes && dataset.columnTypes[index] === 'number') {
        const num = numberValue(cell)
        out[column] = num === undefined ? cell : num
        return
      }
      out[column] = cell
    })
    return out
  })
}

/** 文件名主体：去掉路径分隔符与 Windows 保留字符，空白折成下划线，长度封顶。 */
function safeBaseName(name, fallback = '数据集') {
  const cleaned = String(name || '')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
  return cleaned || fallback
}

module.exports = { csvCell, datasetToDelimited, datasetToDelimitedForSpreadsheet, datasetToJsonRows, numberValue, safeBaseName }
