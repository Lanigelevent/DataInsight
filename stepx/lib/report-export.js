/* DataInsight · 报告多格式输出（Markdown → HTML / DOCX / XLSX；数据 → CSV / TSV / JSON）
 *
 * 为什么放在引擎侧：报告已经是 Markdown 全文（ReportExport.markdown 的唯一一份写法），
 * 转成别的格式是确定性的文本变换，不需要 Android 端再学一遍报告结构；引擎侧做，
 * 同一份内容在手机上导出和在桌面引擎上导出逐字节一致，也方便用零依赖单测钉住。
 *
 * PDF 不在这里：中文字体与分页依赖 Android 的 PdfDocument（见 Kotlin 侧），
 * 纯 Node 生成 PDF 要么带字体文件、要么把中文交给阅读器碰运气——两样都不接受。
 *
 * 零依赖：docx / xlsx 都是 zip + XML，用 lib/zip.js 自己封；不引任何第三方库（D-004）。
 */
const { writeZip } = require('./zip')
const { columnName } = require('./table-formats')
const { datasetToDelimitedForSpreadsheet, datasetToJsonRows, numberValue, safeBaseName } = require('./table-serialize')

/* ---------------- 通用 ---------------- */

function escapeXml(text) {
  return String(text)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function plainInline(text) {
  return String(text)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1（$2）')
}

function splitPipeRow(line) {
  let body = String(line).trim()
  if (body.startsWith('|')) body = body.slice(1)
  if (body.endsWith('|')) body = body.slice(0, -1)
  return body.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim())
}

function isBlockStart(line) {
  return /^(#{1,6})\s+/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line) ||
    /^\s*>\s?/.test(line) ||
    /^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line) ||
    /^\s*\|/.test(line)
}

/**
 * Markdown → 块列表（标题 / 段落 / 无序项 / 有序项 / 引用 / 分隔线 / 表格）。
 * 只认报告实际会出现的语法；不实现嵌套列表与代码块——认不出的行按段落原样带走，
 * 宁可少一点排版，也不悄悄吞掉内容。
 */
function markdownToBlocks(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i += 1
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
      i += 1
      continue
    }
    if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?/.test(lines[i + 1])) {
      const header = splitPipeRow(line)
      const rows = []
      let j = i + 2
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) {
        rows.push(splitPipeRow(lines[j]))
        j += 1
      }
      blocks.push({ type: 'table', header, rows })
      i = j
      continue
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      blocks.push({ type: 'bullet', text: line.replace(/^\s*[-*+]\s+/, '') })
      i += 1
      continue
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      blocks.push({ type: 'ordered', text: line.replace(/^\s*\d+[.)]\s+/, '') })
      i += 1
      continue
    }
    if (/^\s*>\s?/.test(line)) {
      blocks.push({ type: 'quote', text: line.replace(/^\s*>\s?/, '') })
      i += 1
      continue
    }
    const parts = [line]
    let j = i + 1
    while (j < lines.length && lines[j].trim() && !isBlockStart(lines[j])) {
      parts.push(lines[j])
      j += 1
    }
    blocks.push({ type: 'paragraph', text: parts.join('\n') })
    i = j
  }
  return blocks
}

/** 报告 Markdown 若没有一级标题而调用方给了标题，就补一行——不让导出的文件没名字。 */
function ensureTitle(markdown, title) {
  const text = String(markdown || '')
  const first = text.split('\n').find((line) => line.trim()) || ''
  if (title && !/^#\s+/.test(first)) return `# ${title}\n\n${text}`
  return text
}

/* ---------------- HTML ---------------- */

function inlineHtml(text) {
  let out = escapeHtml(text)
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
  return out.replace(/\n/g, '<br/>')
}

function htmlOf({ markdown, title }) {
  const source = ensureTitle(markdown, title)
  const blocks = markdownToBlocks(source)
  const body = []
  let ordered = 0
  for (const block of blocks) {
    if (block.type !== 'ordered') ordered = 0
    if (block.type === 'heading') {
      const level = Math.min(6, Math.max(1, block.level))
      body.push(`<h${level}>${inlineHtml(block.text)}</h${level}>`)
    } else if (block.type === 'paragraph') {
      body.push(`<p>${inlineHtml(block.text)}</p>`)
    } else if (block.type === 'bullet') {
      body.push(`<li>${inlineHtml(block.text)}</li>`)
    } else if (block.type === 'ordered') {
      ordered += 1
      body.push(`<li class="ordered" value="${ordered}">${inlineHtml(block.text)}</li>`)
    } else if (block.type === 'quote') {
      body.push(`<blockquote>${inlineHtml(block.text)}</blockquote>`)
    } else if (block.type === 'hr') {
      body.push('<hr/>')
    } else if (block.type === 'table') {
      const head = block.header.map((cell) => `<th>${inlineHtml(cell)}</th>`).join('')
      const rows = block.rows
        .map((row) => `<tr>${block.header.map((_, i) => `<td>${inlineHtml(row[i] || '')}</td>`).join('')}</tr>`)
        .join('')
      body.push(`<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`)
    }
  }
  /* 连续的 li 包进列表：上面逐条输出，这里做一次顺序扫描，避免把列表项渲染成裸文字。 */
  const html = body.join('\n')
    .replace(/(?:<li class="ordered"[^>]*>[\s\S]*?<\/li>\n?)+/g, (chunk) => `<ol>${chunk}</ol>`)
    .replace(/(?:<li>[\s\S]*?<\/li>\n?)+/g, (chunk) => `<ul>${chunk}</ul>`)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(title || '分析报告')}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 32px 20px 56px; background: #f6f7f9; color: #1d2129;
         font: 15px/1.75 -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif; }
  main { max-width: 860px; margin: 0 auto; background: #fff; padding: 36px 40px 44px;
         border-radius: 12px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
  h1 { font-size: 26px; line-height: 1.3; margin: 0 0 18px; padding-bottom: 12px; border-bottom: 1px solid #e5e6eb; }
  h2 { font-size: 19px; margin: 28px 0 10px; }
  h3 { font-size: 16px; margin: 20px 0 8px; }
  p { margin: 8px 0; }
  ul, ol { margin: 8px 0; padding-left: 24px; }
  li { margin: 3px 0; }
  blockquote { margin: 12px 0; padding: 8px 14px; border-left: 3px solid #c9cdd4; color: #4e5969; background: #f7f8fa; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 13px; }
  th, td { border: 1px solid #d9dbe0; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f2f3f5; }
  code { background: #f2f3f5; padding: 1px 5px; border-radius: 4px; font-size: .92em; }
  hr { border: 0; border-top: 1px solid #e5e6eb; margin: 20px 0; }
  @media print { body { background: #fff; padding: 0; } main { box-shadow: none; padding: 0; max-width: none; } }
</style>
</head>
<body>
<main>
${html}
</main>
</body>
</html>
`
}

/* ---------------- DOCX ---------------- */

function docxRun(text, options = {}) {
  const size = options.size || 21
  const bold = options.bold ? '<w:b/>' : ''
  const italic = options.italic ? '<w:i/>' : ''
  const color = options.color ? `<w:color w:val="${options.color}"/>` : ''
  const font = options.mono
    ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="宋体"/>'
    : '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体"/>'
  const rPr = `<w:rPr>${font}${bold}${italic}${color}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`
  const pieces = String(text).split('\n')
  return pieces
    .map((piece, index) => `${index > 0 ? '<w:r><w:br/></w:r>' : ''}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(piece)}</w:t></w:r>`)
    .join('')
}

function docxParagraph(runs, options = {}) {
  const indent = options.indent ? `<w:ind w:left="${options.indent}"${options.hanging ? ` w:hanging="${options.hanging}"` : ''}/>` : ''
  const before = options.before == null ? 80 : options.before
  const after = options.after == null ? 80 : options.after
  const align = options.align ? `<w:jc w:val="${options.align}"/>` : ''
  return `<w:p><w:pPr>${indent}<w:spacing w:before="${before}" w:after="${after}"/>${align}</w:pPr>${runs}</w:p>`
}

function docxTable(header, rows) {
  const columns = Math.max(header.length, ...rows.map((row) => row.length))
  const width = Math.floor(9000 / Math.max(1, columns))
  const border = (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFC4CC"/>`
  const borders = `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders>`
  const grid = `<w:tblGrid>${Array.from({ length: columns }, () => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>`
  const cell = (text, bold) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>` +
    `<w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr>${docxRun(text || '', { bold, size: 18 })}</w:p></w:tc>`
  const headerRow = `<w:tr>${header.map((text) => cell(text, true)).join('')}</w:tr>`
  const bodyRows = rows
    .map((row) => `<w:tr>${Array.from({ length: columns }, (_, i) => cell(row[i] || '', false)).join('')}</w:tr>`)
    .join('')
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borders}</w:tblPr>${grid}${headerRow}${bodyRows}</w:tbl>`
}

function docxOf({ markdown, title }) {
  const source = ensureTitle(markdown, title)
  const blocks = markdownToBlocks(source)
  const body = []
  let ordered = 0
  for (const block of blocks) {
    if (block.type !== 'ordered') ordered = 0
    if (block.type === 'heading') {
      const sizes = { 1: 34, 2: 28, 3: 24, 4: 22, 5: 21, 6: 21 }
      body.push(docxParagraph(docxRun(plainInline(block.text), { bold: true, size: sizes[block.level] || 21 }), { before: 200, after: 120 }))
    } else if (block.type === 'paragraph') {
      body.push(docxParagraph(docxRun(plainInline(block.text), { size: 21 })))
    } else if (block.type === 'bullet') {
      body.push(docxParagraph(docxRun(`• ${plainInline(block.text)}`, { size: 21 }), { indent: 420, hanging: 210, before: 40, after: 40 }))
    } else if (block.type === 'ordered') {
      ordered += 1
      body.push(docxParagraph(docxRun(`${ordered}. ${plainInline(block.text)}`, { size: 21 }), { indent: 420, hanging: 210, before: 40, after: 40 }))
    } else if (block.type === 'quote') {
      body.push(docxParagraph(docxRun(plainInline(block.text), { size: 20, italic: true, color: '4E5969' }), { indent: 420, before: 80, after: 80 }))
    } else if (block.type === 'hr') {
      body.push(docxParagraph(docxRun('', { size: 8 }), { before: 0, after: 0 }))
    } else if (block.type === 'table') {
      body.push(docxTable(block.header.map(plainInline), block.rows.map((row) => block.header.map((_, i) => plainInline(row[i] || '')))))
      body.push(docxParagraph(docxRun('', { size: 10 }), { before: 0, after: 0 }))
    }
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<w:body>
${body.join('\n')}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1247" w:bottom="1440" w:left="1247"/></w:sectPr>
</w:body>
</w:document>`

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`

  return writeZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml },
  ])
}

/* ---------------- XLSX ---------------- */

function sheetNameOf(name, used) {
  let base = String(name || '表').replace(/[[\]:*?/\\]/g, '_').slice(0, 31) || '表'
  let candidate = base
  let n = 2
  while (used.has(candidate)) {
    const suffix = `_${n}`
    candidate = base.slice(0, 31 - suffix.length) + suffix
    n += 1
  }
  used.add(candidate)
  return candidate
}

function xlsxCell(ref, value, style, asNumber) {
  const s = style ? ` s="${style}"` : ''
  if (asNumber) return `<c r="${ref}"${s}><v>${value}</v></c>`
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`
}

function worksheetXml({ rows, widths = [], freeze = false }) {
  const cols = widths.length
    ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : ''
  const view = freeze
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
  const body = rows.map((row, rowIndex) => {
    const cells = row.cells.map((cell, colIndex) => xlsxCell(`${columnName(colIndex)}${rowIndex + 1}`, cell.value, cell.style, cell.number)).join('')
    return `<row r="${rowIndex + 1}">${cells}</row>`
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${view}${cols}<sheetData>${body}</sheetData></worksheet>`
}

function xlsxOf({ markdown, title, dataset }) {
  const sheets = []
  const used = new Set()
  if (markdown) {
    const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n')
    const rows = lines.slice(0, 5000).map((line) => {
      const value = line.length > 32000 ? `${line.slice(0, 32000)}…` : line
      const style = /^#\s/.test(line) ? 2 : /^##\s/.test(line) ? 1 : 0
      return { cells: [{ value, style }] }
    })
    sheets.push({ name: sheetNameOf('报告', used), rows, widths: [110] })
  }
  if (dataset) {
    const headerRow = {
      cells: dataset.columns.map((column) => ({ value: column, style: 1 })),
    }
    const rows = [headerRow]
    for (const row of dataset.rows) {
      rows.push({
        cells: dataset.columns.map((_, index) => {
          const raw = row[index] === undefined || row[index] === null ? '' : String(row[index])
          if (dataset.columnTypes && dataset.columnTypes[index] === 'number') {
            const num = numberValue(raw)
            if (num !== undefined) return { value: raw, number: true }
          }
          return { value: raw, number: false }
        }),
      })
    }
    const widths = dataset.columns.slice(0, 50).map((column) => Math.min(40, Math.max(10, String(column).length * 2)))
    sheets.push({ name: sheetNameOf('数据', used), rows, widths, freeze: true })
  }
  if (sheets.length === 0) throw new Error('没有可导出的内容：报告与数据集至少要有一个')

  const sheetXmls = sheets.map((sheet) => worksheetXml(sheet))
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${sheets.map((sheet, i) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
</workbook>`
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

  const overrides = sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${overrides}
</Types>`
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`

  const entries = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: styles },
  ]
  sheetXmls.forEach((xml, i) => entries.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: xml }))
  return writeZip(entries)
}

function csvOf(dataset, delimiter) {
  return Buffer.from(`\uFEFF${datasetToDelimitedForSpreadsheet(dataset, delimiter)}\n`, 'utf8')
}

function jsonOf(dataset) {
  return Buffer.from(`${JSON.stringify(datasetToJsonRows(dataset), null, 2)}\n`, 'utf8')
}

module.exports = {
  markdownToBlocks,
  htmlOf,
  docxOf,
  xlsxOf,
  csvOf,
  jsonOf,
  ensureTitle,
  safeBaseName,
  escapeXml,
}
