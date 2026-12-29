/* =============================================================================
 * stepx/test/format-check.js —— 多格式输入 / 输出的专项门禁（批 F）
 *
 * 这条门禁回答两个问题，且两个都要有"反向对照"：
 *   1) 输入：csv / tsv / txt / json / xlsx / xlsm / ods / fods / docx / html / md
 *      都能被解析成**同一张表**；解析不了的要**点名说原因并给动作**，不许假装成功。
 *   2) 输出：md / html / docx / xlsx / csv / tsv / json 都落成真文件；docx / xlsx 是
 *      zip + XML，必须能被我方解析器**回读**出同一份内容——"生成了字节"不等于"文件能用"。
 *
 * 口径（与 D5-T-089 一致）：
 *   - 每条判据只看行为，不 grep 源码；
 *   - 大小 / 行数 / 列数 / zip 条目上限都要有负例；
 *   - 解析器自己的上限（25MB、10000 行、512 列）在**解析层**验证，读盘上限在能力层验证；
 *   - 所有落盘都进临时目录（tmp-store + 收件箱 chdir），仓库里不留用户数据。
 *
 * 用法：node stepx/test/format-check.js
 * ========================================================================== */
'use strict'

require('./tmp-store')

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { readZip, writeZip, MAX_ENTRIES, MAX_ENTRY_BYTES } = require('../lib/zip')
const {
  parseTableFile,
  parseDelimitedText,
  parseXlsx,
  parseDocx,
  hintFor,
  INPUT_FORMATS,
  DEFERRED_INPUTS,
  MAX_FILE_BYTES,
  MAX_ROWS,
  MAX_COLUMNS,
} = require('../lib/table-formats')
const { markdownToBlocks, htmlOf, docxOf, xlsxOf, csvOf, jsonOf } = require('../lib/report-export')
const { buildDataset } = require('../lib/dataset-build')

let pass = 0
let fail = 0
function check(name, ok, detail) {
  if (ok) {
    pass++
    console.log(`  ✔ ${name}`)
  } else {
    fail++
    console.log(`  ✘ ${name}${detail ? ` —— ${detail}` : ''}`)
  }
}

const roots = []
function freshDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'di-format-'))
  roots.push(dir)
  return dir
}
process.on('exit', () => {
  for (const dir of roots) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* 临时目录删不掉不影响结论 */
    }
  }
})

/* ---------------------------------------------------------------------------
 * 最小 XML 良构检查器：只做"标签订对、裸 & 检查、声明/注释/CDATA 跳过"。
 * 不追求完整 XML 规范——它要回答的是"生成的 docx/xlsx 里有没有一眼就坏的结构"。
 * ------------------------------------------------------------------------- */
function xmlIssues(xml) {
  const issues = []
  const stack = []
  let i = 0
  const tagEnd = (from) => {
    let quote = null
    for (let j = from; j < xml.length; j += 1) {
      const ch = xml[j]
      if (quote) {
        if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        continue
      }
      if (ch === '>') return j
    }
    return -1
  }
  while (i < xml.length) {
    if (xml[i] !== '<') {
      const lt = xml.indexOf('<', i)
      const text = lt < 0 ? xml.slice(i) : xml.slice(i, lt)
      if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9A-Fa-f]+);)/.test(text)) {
        issues.push(`文本里有裸 &：${JSON.stringify(text.slice(0, 40))}`)
      }
      if (lt < 0) break
      i = lt
      continue
    }
    if (xml.startsWith('<!--', i)) {
      const end = xml.indexOf('-->', i + 4)
      if (end < 0) {
        issues.push('注释没有结束')
        break
      }
      i = end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', i)) {
      const end = xml.indexOf(']]>', i + 9)
      if (end < 0) {
        issues.push('CDATA 没有结束')
        break
      }
      i = end + 3
      continue
    }
    if (xml.startsWith('<?', i)) {
      const end = xml.indexOf('?>', i + 2)
      if (end < 0) {
        issues.push('处理指令没有结束')
        break
      }
      i = end + 2
      continue
    }
    if (xml.startsWith('<!', i)) {
      const end = tagEnd(i + 2)
      if (end < 0) {
        issues.push('声明没有结束')
        break
      }
      i = end + 1
      continue
    }
    const end = tagEnd(i + 1)
    if (end < 0) {
      issues.push(`标签没有结束：${JSON.stringify(xml.slice(i, i + 40))}`)
      break
    }
    const raw = xml.slice(i + 1, end).trim()
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim()
      const top = stack.pop()
      if (top !== name) issues.push(`闭合标签 </${name}> 与最近的 <${top || '无'}> 不配对`)
    } else if (!raw.endsWith('/')) {
      const m = /^([A-Za-z_][\w:.-]*)/.exec(raw)
      if (!m) {
        issues.push(`标签名不合法：${JSON.stringify(raw.slice(0, 40))}`)
      } else {
        stack.push(m[1])
      }
    }
    i = end + 1
  }
  if (stack.length) issues.push(`还有未闭合标签：${stack.join(' > ')}`)
  return issues
}

function xmlClean(label, text) {
  const issues = xmlIssues(text)
  check(`${label} 是良构 XML`, issues.length === 0, issues.slice(0, 3).join('；'))
}

/* ---------------------------------------------------------------------------
 * 夹具：xlsx / ods / docx
 * ------------------------------------------------------------------------- */
function xlsxFixture() {
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="一月" sheetId="1" r:id="rId1"/><sheet name="二月" sheetId="2" r:id="rId2"/></sheets>
</workbook>`
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/>
</Relationships>`
  const shared = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="7" uniqueCount="7">
<si><t>日期</t></si><si><t>门店</t></si>
<si><t>销售</t><rPh sb="0" eb="2"><t>しょう</t></rPh><t>额</t></si>
<si><t>备注</t></si><si><t>东店</t></si><si><t>西店</t></si><si><t>星号</t></si>
</sst>`
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>
<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs>
</styleSheet>`
  const sheet1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>
<row r="2"><c r="A2" s="1"><v>45292</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><v>1200</v></c><c r="D2" t="inlineStr"><is><t>正常</t></is></c></row>
<row r="3"><c r="A3" s="1"><v>45293</v></c><c r="B3" t="s"><v>5</v></c><c r="D3" t="inlineStr"><is><t>缺月</t></is></c></row>
<row r="4"><c r="A4" s="1"><v>45294</v></c><c r="B4" t="s"><v>4</v></c><c r="C4"><f>SUM(C2:C3)</f></c><c r="D4" t="s"><v>6</v></c></row>
</sheetData>
</worksheet>`
  const sheet2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>城市</t></is></c><c r="B1" t="inlineStr"><is><t>人口</t></is></c></row>
<row r="2"><c r="A2" t="inlineStr"><is><t>甲市</t></is></c><c r="B2"><v>100</v></c></row>
<row r="3"><c r="A3" t="inlineStr"><is><t>乙市</t></is></c><c r="B3"><v>200</v></c></row>
</sheetData>
</worksheet>`
  return writeZip([
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/sharedStrings.xml', data: shared },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/worksheets/sheet1.xml', data: sheet1 },
    { name: 'xl/worksheets/sheet2.xml', data: sheet2 },
  ])
}

function odsFixture() {
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
<office:body><office:spreadsheet>
<table:table table:name="销售">
<table:table-row><table:table-cell office:value-type="string"><text:p>门店</text:p></table:table-cell>
<table:table-cell office:value-type="string"><text:p>金额</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="2"><table:table-cell office:value-type="string"><text:p>东店</text:p></table:table-cell>
<table:table-cell office:value-type="float" office:value="12.5"><text:p>12.5</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="1000"/>
</table:table>
<table:table table:name="空表"/>
</office:spreadsheet></office:body>
</office:document-content>`
  return writeZip([
    { name: 'content.xml', data: content },
    { name: 'META-INF/manifest.xml', data: '<?xml version="1.0"?><manifest/>' },
  ])
}

function docxFixture() {
  return writeZip([
    {
      name: 'word/document.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>前面有说明文字</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>门店</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>销售额</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>东店</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1200</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
<w:p><w:r><w:t>两张表之间</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>合并</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>甲</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>乙</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
</w:body></w:document>`,
    },
  ])
}

const SAMPLE_MARKDOWN = `# 销售分析 <&>

- 要点一：**增长** 12%
- 要点二：门店 <东店>

## 数据

| 门店 | 金额 |
| --- | --- |
| 东店 | 1200 |
| 西店 | 900 |

### 结论

正文第一段。
`

console.log('== 多格式门禁：输入解析 + 文件导出 + 边界与负例 ==')

/* ---------------------------------------------------------------------------
 * 1) 分隔文本：CSV / TSV / TXT 嗅探、UTF-16 BOM、GB18030
 * ------------------------------------------------------------------------- */
{
  const csv = parseTableFile(Buffer.from('门店,金额,日期\n东店,12.5,2024-01-01\n西店,900,2024-01-02\n'), 'a.csv')
  check('CSV：列名与行数正确', csv.columns.join('|') === '门店|金额|日期' && csv.rows.length === 2, JSON.stringify(csv.columns))
  check('CSV：金额列推断为 number（85% 规则）', csv.columnTypes[1] === 'number' && csv.columnTypes[0] === 'text')
  check('CSV：格式与分隔符如实报出', csv.format === 'csv' && csv.delimiter === ',')

  const tsv = parseTableFile(Buffer.from('门店\t金额\n东店\t12\n'), 'a.tsv')
  check('TSV：制表符被识别为分隔符', tsv.columns.join('|') === '门店|金额' && tsv.rows[0][1] === '12', JSON.stringify(tsv))

  const txtSemi = parseTableFile(Buffer.from('门店;金额\n东店;12\n'), 'a.txt')
  check('TXT：分号分隔按内容嗅探', txtSemi.columns.join('|') === '门店|金额', JSON.stringify(txtSemi.columns))

  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('门店,金额\n东店,12\n', 'utf16le')])
  /* 编码类断言统一走"解析失败也是一条判据"：否则一处解码回归会以未捕获异常终止整道门禁，
   * 看起来是红了，却指不出是哪条口径破了。 */
  const decodeCase = (buf, name) => {
    try {
      return { table: parseTableFile(buf, name) }
    } catch (err) {
      return { error: err.message }
    }
  }
  const u16 = decodeCase(utf16, 'u16.csv')
  check('UTF-16LE BOM：中文不乱码', !!u16.table && u16.table.columns.join('|') === '门店|金额' && u16.table.rows[0][0] === '东店', u16.error || JSON.stringify(u16.table))
  check('UTF-16LE BOM：编码如实标注', !!u16.table && u16.table.encoding === 'utf-16le', u16.error || String(u16.table && u16.table.encoding))

  // GBK/GB18030：门店,金额 / 东店,12.5（手写字节，避免依赖本机 iconv）
  const gbk = Buffer.from([
    0xc3, 0xc5, 0xb5, 0xea, 0x2c, 0xbd, 0xf0, 0xb6, 0xee, 0x0a,
    0xb6, 0xab, 0xb5, 0xea, 0x2c, 0x31, 0x32, 0x2e, 0x35, 0x0a,
  ])
  const gb = decodeCase(gbk, 'gbk.csv')
  check('GB18030/GBK：中文列名被正确解码', !!gb.table && gb.table.columns.join('|') === '门店|金额', gb.error || JSON.stringify(gb.table && gb.table.columns))
  check('GB18030/GBK：编码如实标注（不是假装 UTF-8）', !!gb.table && gb.table.encoding === 'gb18030', gb.error || String(gb.table && gb.table.encoding))
}

/* ---------------------------------------------------------------------------
 * 2) JSON：对象数组（键并集）/ 二维数组 / 包裹字段 / 布尔与嵌套值
 * ------------------------------------------------------------------------- */
{
  const obj = parseTableFile(Buffer.from(JSON.stringify([
    { 门店: '东店', 金额: 12, 开业: true },
    { 门店: '西店', 城市: '上海' },
  ])), 'a.json')
  check('JSON 对象数组：键取并集且顺序稳定', obj.columns.join('|') === '门店|金额|开业|城市', JSON.stringify(obj.columns))
  check('JSON：缺失键补空、布尔写成 TRUE/FALSE', obj.rows[0].join('|') === '东店|12|TRUE|' && obj.rows[1].join('|') === '西店|||上海', JSON.stringify(obj.rows))

  const grid = parseTableFile(Buffer.from('[[\"门店\",\"金额\"],[\"东店\",12]]'), 'b.json')
  check('JSON 二维数组：首行当表头', grid.columns.join('|') === '门店|金额' && grid.rows[0][1] === '12', JSON.stringify(grid))

  const wrapped = parseTableFile(Buffer.from(JSON.stringify({ data: [{ a: 1 }, { a: 2 }] })), 'c.json')
  check('JSON 包裹字段 data：取数组并留下 notes', wrapped.rows.length === 2 && wrapped.notes.some((n) => n.includes('data')), JSON.stringify(wrapped.notes))

  const nested = parseTableFile(Buffer.from(JSON.stringify([{ k: { x: 1 } }])), 'd.json')
  check('JSON 嵌套对象：序列化成字符串而不是丢掉', /^\{/.test(nested.rows[0][0]), nested.rows[0][0])
}

/* ---------------------------------------------------------------------------
 * 3) XLSX：共享字符串 / 内联字符串 / 日期样式 / 稀疏列 / 多表选择 / 无缓存公式
 * ------------------------------------------------------------------------- */
{
  const buf = xlsxFixture()
  const table = parseTableFile(buf, '销售.xlsx')
  check('XLSX：默认读第一张表并报出表名', table.sheet === '一月' && table.sheetNames.join('|') === '一月|二月', JSON.stringify([table.sheet, table.sheetNames]))
  check('XLSX：共享字符串 + 富文本 rPh 被跳过（销售+额=销售额）', table.columns.join('|') === '日期|门店|销售额|备注', JSON.stringify(table.columns))
  check('XLSX：日期样式转成 yyyy-mm-dd（1900 系统）', table.rows[0][0] === '2024-01-01' && table.rows[1][0] === '2024-01-02', JSON.stringify(table.rows.map((r) => r[0])))
  check('XLSX：内联字符串可读', table.rows[0][1] === '东店' && table.rows[0][3] === '正常', JSON.stringify(table.rows[0]))
  check('XLSX：稀疏单元格（跳过 C 列）补空而不是错列', table.rows[1].length === 4 && table.rows[1][2] === '' && table.rows[1][3] === '缺月', JSON.stringify(table.rows[1]))
  check('XLSX：无缓存公式按空值导入并在 notes 里说明', table.rows[2][2] === '' && table.notes.some((n) => n.includes('公式')), JSON.stringify(table.notes))
  check('XLSX：金额列推断为 number', table.columnTypes[2] === 'number', JSON.stringify(table.columnTypes))

  const second = parseTableFile(buf, '销售.xlsx', { sheet: '二月' })
  check('XLSX：按表名选第二张表', second.sheet === '二月' && second.columns.join('|') === '城市|人口' && second.rows.length === 2, JSON.stringify(second))
  const byIndex = parseTableFile(buf, '销售.xlsx', { sheet: 2 })
  check('XLSX：按 1 起序号选表与按名称一致', byIndex.columns.join('|') === second.columns.join('|'))

  let sheetError = ''
  try {
    parseTableFile(buf, '销售.xlsx', { sheet: '不存在' })
  } catch (err) {
    sheetError = err.message
  }
  check('XLSX：选不存在的工作表报错并列出现有表名', /没有名为「不存在」/.test(sheetError) && /一月/.test(sheetError), sheetError)

  const entries = readZip(buf)
  const parts = [...entries.keys()]
  const allXml = parts.filter((n) => /\.(xml|rels)$/.test(n)).map((n) => [n, entries.get(n).toString('utf8')])
  const bad = allXml.filter(([, xml]) => xmlIssues(xml).length > 0)
  check('XLSX 夹具自身是良构 XML（读得进 = 不是坏夹具）', bad.length === 0, bad.map(([n]) => n).join(','))
}

/* ---------------------------------------------------------------------------
 * 4) ODS / FODS：重复行、重复列、空表跳过
 * ------------------------------------------------------------------------- */
{
  const ods = parseTableFile(Buffer.from(odsFixture()), 'a.ods')
  check('ODS：读第一张有数据的表', ods.sheet === '销售' && ods.format === 'ods', JSON.stringify([ods.sheet, ods.format]))
  check('ODS：number-rows-repeated=2 展开成两行', ods.rows.length === 2 && ods.rows[0][0] === '东店', JSON.stringify(ods.rows))
  check('ODS：float 单元格取 office:value（12.5）', ods.rows[0][1] === '12.5', JSON.stringify(ods.rows[0]))
  check('ODS：重复空行被跳过并在 notes 里说明', ods.notes.some((n) => n.includes('重复的空行')), JSON.stringify(ods.notes))

  const repeated = `<?xml version="1.0"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet>
<table:table table:name="t"><table:table-row>
<table:table-cell table:number-columns-repeated="3" office:value-type="string"><text:p>x</text:p></table:table-cell>
<table:table-cell office:value-type="string"><text:p>y</text:p></table:table-cell>
</table:table-row><table:table-row>
<table:table-cell office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell>
<table:table-cell office:value-type="float" office:value="2"><text:p>2</text:p></table:table-cell>
</table:table-row></table:table>
</office:spreadsheet></office:body></office:document-content>`
  const rep = parseTableFile(Buffer.from(repeated), 'b.fods')
  check('FODS：number-columns-repeated 展开成多列且列名去重（x / x_2 / x_3）',
    rep.columns.join('|') === 'x|x_2|x_3|y' && rep.rows[0][0] === '1', JSON.stringify([rep.columns, rep.rows[0]]))
}

/* ---------------------------------------------------------------------------
 * 5) DOCX / HTML / Markdown：取第一张表、合并单元格、表号
 * ------------------------------------------------------------------------- */
{
  const docx = parseTableFile(docxFixture(), '说明.docx')
  check('DOCX：默认取第 1 张表并报出表号', docx.format === 'docx' && docx.sheet === '第 1 张表' && docx.columns.join('|') === '门店|销售额', JSON.stringify(docx))
  check('DOCX：表前正文不会被当成表头', docx.rows[0].join('|') === '东店|1200', JSON.stringify(docx.rows))
  check('DOCX：多表时在 notes 里说明只取了第几张', docx.notes.some((n) => n.includes('2 张表')), JSON.stringify(docx.notes))

  const secondTable = parseTableFile(docxFixture(), '说明.docx', { sheet: 2 })
  check('DOCX：sheet=2 取第二张表（合并列名去重后仍保留两列）', secondTable.columns.join('|') === '合并|合并_2', JSON.stringify(secondTable.columns))
  check('DOCX：gridSpan 横向合并按宽展开（两个「合并」）', secondTable.columns.length === 2)
  check('DOCX：vMerge 纵向合并在 notes 里如实告警', secondTable.notes.some((n) => n.includes('vMerge') || n.includes('纵向合并')), JSON.stringify(secondTable.notes))

  let docxSheetError = ''
  try {
    parseTableFile(docxFixture(), '说明.docx', { sheet: 9 })
  } catch (err) {
    docxSheetError = err.message
  }
  check('DOCX：表序号越界报错并给出范围', /1 到 2/.test(docxSheetError), docxSheetError)

  const html = parseTableFile(Buffer.from(`<html><body>
<p>前置说明</p>
<table><tr><th>门店</th><th>销售额</th></tr>
<tr><td>东店</td><td>1200</td></tr>
<tr><td colspan="2">合计 1200</td></tr></table>
<table><tr><td>不该读到的第二张表</td></tr></table>
</body></html>`), 'a.html')
  check('HTML：取第一张 <table>', html.columns.join('|') === '门店|销售额' && html.rows.length === 2, JSON.stringify(html))
  check('HTML：colspan 横向展开且正文不混入表头', html.rows[1].join('|') === '合计 1200|合计 1200', JSON.stringify(html.rows[1]))

  const md = parseTableFile(Buffer.from(`# 说明

| 城市 | 人口 |
| --- | --- |
| 甲市 | 100 |
| 乙市 | 200 |

后面还有正文
`), 'a.md')
  check('Markdown：取第一张管道表', md.columns.join('|') === '城市|人口' && md.rows.length === 2, JSON.stringify(md))
  check('Markdown：正文不会被吞进表里', md.rows[1][1] === '200')
}

/* ---------------------------------------------------------------------------
 * 6) 不支持 / 损坏 / 上限：都要点名说原因，不许静默成功
 * ------------------------------------------------------------------------- */
{
  const deferred = ['xls', 'et', 'pdf', 'numbers', 'pptx']
  for (const ext of deferred) {
    const msg = hintFor(ext)
    check(`暂不支持 .${ext}：说明原因并给出动作`, /暂不支持/.test(msg) && msg.length > 20, msg)
  }

  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)])
  let xlsMsg = ''
  try {
    parseTableFile(ole, 'old.xls')
  } catch (err) {
    xlsMsg = err.message
  }
  check('OLE 二进制 .xls：走 xls 的引导而不是"当 csv 读出乱码"', /另存为/.test(xlsMsg) && /xlsx|csv/.test(xlsMsg), xlsMsg)

  let etMsg = ''
  try {
    parseTableFile(ole, 'old.et')
  } catch (err) {
    etMsg = err.message
  }
  check('WPS .et：点名 WPS 表格并给替代动作', /WPS|另存为/.test(etMsg), etMsg)

  let pdfMsg = ''
  try {
    parseTableFile(Buffer.from('%PDF-1.7\n...'), 'a.pdf')
  } catch (err) {
    pdfMsg = err.message
  }
  check('PDF：说明是版式文件、不假装能抽表', /PDF/.test(pdfMsg) && /暂不支持/.test(pdfMsg), pdfMsg)

  let numbersMsg = ''
  try {
    parseTableFile(writeZip([{ name: 'Index/Document.iwa', data: 'x' }]), 'a.numbers')
  } catch (err) {
    numbersMsg = err.message
  }
  check('Numbers：认得出是苹果表格包并给 xlsx/csv 引导', /Numbers|numbers/.test(numbersMsg) && /导出为|另存为/.test(numbersMsg), numbersMsg)

  let pptxMsg = ''
  try {
    parseTableFile(writeZip([{ name: 'ppt/presentation.xml', data: '<p/>' }]), 'a.pptx')
  } catch (err) {
    pptxMsg = err.message
  }
  check('PPTX：说明只支持 Word 里的表格，不猜版式', /幻灯片|PPT|演示文稿/.test(pptxMsg) && /暂不支持/.test(pptxMsg), pptxMsg)

  let corruptZipMsg = ''
  try {
    parseTableFile(Buffer.from('PK\u0003\u0004这不是 zip 的中央目录'), 'a.xlsx')
  } catch (err) {
    corruptZipMsg = err.message
  }
  check('坏 zip：说"打不开"而不是当成空表', /打不开/.test(corruptZipMsg), corruptZipMsg)

  let unknownZipMsg = ''
  try {
    parseTableFile(writeZip([{ name: 'hello.txt', data: 'x' }]), 'a.xlsx')
  } catch (err) {
    unknownZipMsg = err.message
  }
  check('不认识的 zip：点名"不是 xlsx / ods / docx"', /不是可识别的表格文件/.test(unknownZipMsg), unknownZipMsg)

  let emptyMsg = ''
  try {
    parseTableFile(Buffer.alloc(0), 'a.csv')
  } catch (err) {
    emptyMsg = err.message
  }
  check('0 字节文件：明确说是空的', /0 字节|空的/.test(emptyMsg), emptyMsg)

  let headerOnly = ''
  try {
    parseTableFile(Buffer.from('门店,金额\n'), 'a.csv')
  } catch (err) {
    headerOnly = err.message
  }
  check('只有表头：说"没有数据行"而不是产出一份空数据集', /没有数据行/.test(headerOnly), headerOnly)

  let tooBig = ''
  try {
    parseTableFile(Buffer.alloc(MAX_FILE_BYTES + 1), 'a.csv')
  } catch (err) {
    tooBig = err.message
  }
  check(`超过 ${MAX_FILE_BYTES / 1024 / 1024}MB：在解析前就拒绝`, /上限/.test(tooBig) && /截取/.test(tooBig), tooBig)

  const manyRows = ['a,b']
  for (let i = 0; i < MAX_ROWS + 5; i += 1) manyRows.push(`${i},${i * 2}`)
  const capped = parseTableFile(Buffer.from(manyRows.join('\n')), 'big.csv')
  check(`行数上限 ${MAX_ROWS}：截断且 truncated=true`, capped.rows.length === MAX_ROWS && capped.truncated === true, `rows=${capped.rows.length} truncated=${capped.truncated}`)
  check('行数上限：notes 里说清源表多少行', capped.notes.some((n) => n.includes(String(MAX_ROWS + 5))), JSON.stringify(capped.notes))

  const header = Array.from({ length: MAX_COLUMNS + 10 }, (_, i) => `c${i}`)
  const wide = parseTableFile(Buffer.from(`${header.join(',')}\n${header.map(() => '1').join(',')}\n`), 'wide.csv')
  check(`列数上限 ${MAX_COLUMNS}：截断并说明`, wide.columns.length === MAX_COLUMNS && wide.notes.some((n) => n.includes(`超过上限 ${MAX_COLUMNS}`)), `cols=${wide.columns.length}`)

  /* 造一个"中央目录只有 4096 条、但 EOCD 声称 4097 条"的包：
   * 直接让 writeZip 生成 4200 条会被写端自己拦下，验不到读端的上限。 */
  const zipBomb = []
  for (let i = 0; i < MAX_ENTRIES; i += 1) zipBomb.push({ name: `f${i}.txt`, data: Buffer.from('x') })
  const bomb = writeZip(zipBomb)
  const eocdAt = bomb.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  bomb.writeUInt16LE(MAX_ENTRIES + 1, eocdAt + 10)
  let bombMsg = ''
  try {
    parseTableFile(bomb, 'a.xlsx')
  } catch (err) {
    bombMsg = err.message
  }
  check(`zip 条目上限（${MAX_ENTRIES}）：超过就拒绝，不逐个解包`, /条目过多/.test(bombMsg), bombMsg)

  /* I-1（2026-12-29）：预算必须按**实际解压字节**计——伪造中央目录 usize=0 不得绕过单条/总量检查。 */
  const cenSig = Buffer.from([0x50, 0x4b, 0x01, 0x02])
  const honest = writeZip([{ name: 'a.txt', data: Buffer.from('A'.repeat(4096)) }])
  const cenAt = honest.lastIndexOf(cenSig)
  check('I-1 对照组：未改声明的 zip 正常可读', readZip(honest).get('a.txt').length === 4096)
  const zeroDecl = Buffer.from(honest)
  zeroDecl.writeUInt32LE(0, cenAt + 24)
  let zeroMsg = ''
  try { readZip(zeroDecl) } catch (err) { zeroMsg = err.message }
  check('I-1 伪造 usize=0 且解出非空：按声明不实拒绝', /声明未压缩长度为 0/.test(zeroMsg), zeroMsg)
  const wrongLen = Buffer.from(honest)
  wrongLen.writeUInt32LE(4095, cenAt + 24)
  let wrongMsg = ''
  try { readZip(wrongLen) } catch (err) { wrongMsg = err.message }
  check('I-1 声明长度与实际不符：一律拒绝', /长度不符/.test(wrongMsg), wrongMsg)
  const overEntry = Buffer.from(honest)
  overEntry.writeUInt32LE(MAX_ENTRY_BYTES + 1, cenAt + 24)
  let overMsg = ''
  try { readZip(overEntry) } catch (err) { overMsg = err.message }
  check('I-1 单条声明超上限：拒绝', /超过单条上限/.test(overMsg), overMsg)
}

/* ---------------------------------------------------------------------------
 * 7) 导入能力：相对路径、幂等、编码 / 格式 / 来源、越界拒绝
 * ------------------------------------------------------------------------- */
const importFile = require('../abilities/insight_import_file')
const listDatasets = require('../abilities/insight_list_datasets')
{
  const work = freshDir('di-format-import-')
  const inbox = path.join(work, 'inbox')
  fs.mkdirSync(inbox)
  const previous = process.cwd()
  process.chdir(work)
  try {
    fs.writeFileSync(path.join(inbox, 'u16.csv'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('门店,金额\n东店,12.5\n', 'utf16le')]))
    const u16 = importFile.exec({ path: 'inbox/u16.csv' })
    check('导入能力：相对路径可读，编码与格式如实回传', u16.format === 'csv' && u16.encoding === 'utf-16le' && u16.sourceName === 'u16.csv', JSON.stringify(u16))
    check('导入能力：返回形状与粘贴导入同源（datasetId/columnList/validRows/density）',
      !!u16.datasetId && Array.isArray(u16.columnList) && u16.columnList[0].name === '门店' && typeof u16.density === 'number', JSON.stringify(u16))

    const again = importFile.exec({ path: 'inbox/u16.csv' })
    check('导入能力：同一份文件重复导入回到同一 datasetId（内容寻址）', again.datasetId === u16.datasetId)

    fs.writeFileSync(path.join(inbox, '销售.xlsx'), xlsxFixture())
    const sheet1 = importFile.exec({ path: 'inbox/销售.xlsx' })
    const sheet2 = importFile.exec({ path: 'inbox/销售.xlsx', sheet: '2' })
    check('导入能力：xlsx 默认第一张表，来源与格式写进数据集', sheet1.format === 'xlsx' && sheet1.sheet === '一月' && sheet1.sourceName === '销售.xlsx', JSON.stringify(sheet1))
    check('导入能力：换工作表得到另一份数据集（幂等键含 sheet）', sheet2.datasetId !== sheet1.datasetId && sheet2.sheet === '二月')

    const listed = listDatasets.exec({})
    const item = listed.items.find((entry) => entry.datasetId === sheet1.datasetId)
    check('数据集清单带上来源格式与文件名（界面可显示"来自 销售.xlsx"）', item && item.format === 'xlsx' && item.sourceName === '销售.xlsx', JSON.stringify(item))

    fs.writeFileSync(path.join(inbox, '表.docx'), docxFixture())
    const docx = importFile.exec({ path: 'inbox/表.docx' })
    check('导入能力：docx 导入成功并标注格式', docx.format === 'docx' && docx.columns === 2, JSON.stringify(docx))

    fs.writeFileSync(path.join(inbox, 'gbk.csv'), Buffer.from([
      0xc3, 0xc5, 0xb5, 0xea, 0x2c, 0xbd, 0xf0, 0xb6, 0xee, 0x0a,
      0xb6, 0xab, 0xb5, 0xea, 0x2c, 0x31, 0x32, 0x2e, 0x35, 0x0a,
    ]))
    const gbk = importFile.exec({ path: 'inbox/gbk.csv' })
    check('导入能力：GBK 文件解码正确且编码如实回传', gbk.encoding === 'gb18030' && gbk.columnList[0].name === '门店', JSON.stringify(gbk))

    const rejects = [
      ['../secret.csv', /工作目录之外|相对路径/],
      ['/etc/passwd', /相对路径|绝对路径/],
      ['C:\\secret.csv', /相对路径|绝对路径|盘符/],
      ['stepx/test/fixtures/commit-check.csv', /inbox\//],
      ['secret.csv', /inbox\//],
      ['inbox', /不是普通文件/],
      ['inbox/missing.csv', /文件不存在|读不到/],
    ]
    for (const [input, pattern] of rejects) {
      let msg = ''
      try {
        importFile.exec({ path: input })
      } catch (err) {
        msg = err.message
      }
      check(`导入能力拒绝越界输入「${input}」`, pattern.test(msg), msg)
    }

    fs.writeFileSync(path.join(inbox, 'host-token'), 'secret-token')
    fs.writeFileSync(path.join(inbox, 'release-keystore.properties'), 'storeFile=x')
    for (const sensitive of ['inbox/host-token', 'inbox/release-keystore.properties']) {
      let msg = ''
      try {
        importFile.exec({ path: sensitive })
      } catch (err) {
        msg = err.message
      }
      check(`导入能力拒绝敏感文件「${sensitive}」`, /敏感文件/.test(msg), msg)
    }

    fs.writeFileSync(path.join(inbox, 'empty.csv'), Buffer.alloc(0))
    let emptyMsg = ''
    try {
      importFile.exec({ path: 'inbox/empty.csv' })
    } catch (err) {
      emptyMsg = err.message
    }
    check('导入能力：0 字节文件在能力层就拒绝', /0 字节|空的/.test(emptyMsg), emptyMsg)

    const bigPath = path.join(inbox, 'huge.csv')
    const fd = fs.openSync(bigPath, 'w')
    fs.ftruncateSync(fd, MAX_FILE_BYTES + 1)
    fs.closeSync(fd)
    let bigMsg = ''
    try {
      importFile.exec({ path: 'inbox/huge.csv' })
    } catch (err) {
      bigMsg = err.message
    }
    check('导入能力：超大文件先量大小再读（不整包进内存）', /上限/.test(bigMsg), bigMsg)
  } finally {
    process.chdir(previous)
  }
}

/* ---------------------------------------------------------------------------
 * 8) 导出能力：七种格式都落成真文件；docx / xlsx 回读一致；pdf 交给客户端
 * ------------------------------------------------------------------------- */
const exportFile = require('../abilities/insight_export_file')
const importTable = require('../abilities/insight_import_table')
{
  const outbox = freshDir('di-format-outbox-')
  const previousOutbox = process.env.DATAINSIGHT_OUTBOX_DIR
  process.env.DATAINSIGHT_OUTBOX_DIR = outbox
  try {
    const datasetId = importTable.exec({ csv: '门店,金额\n东店,1200\n西店,900\n', name: '导出数据' }).datasetId
    const spec = (format, extra) => exportFile.exec({ format, markdown: SAMPLE_MARKDOWN, title: '销售分析 <&>', datasetId, ...(extra || {}) })

    const md = spec('md')
    const mdPath = path.join(outbox, md.file)
    check('导出 md：返回的是文件名（不含任何绝对路径）', md.file === md.filename && !/[\\/]/.test(md.file), md.file)
    const mdText = fs.readFileSync(mdPath, 'utf8')
    check('导出 md：落盘且标题原样保留', fs.existsSync(mdPath) && mdText.startsWith('# 销售分析 <&>') && mdText.includes('| 门店 | 金额 |'), mdText.slice(0, 60))

    const html = spec('html')
    const htmlText = fs.readFileSync(path.join(outbox, html.file), 'utf8')
    check('导出 html：单文件、带样式、表格与列表都在', htmlText.includes('<style') && htmlText.includes('<table>') && /<ul>|<ol>/.test(htmlText))
    check('导出 html：标题里的 <&> 被转义（不破坏文档结构）', htmlText.includes('&lt;&amp;&gt;') && !htmlText.includes('<title>销售分析 <&>'), htmlText.slice(0, 200))
    check('导出 html：正文里的 <东店> 也被转义', htmlText.includes('&lt;东店&gt;'))

    const docx = spec('docx')
    const docxEntries = readZip(fs.readFileSync(path.join(outbox, docx.file)))
    check('导出 docx：是含 [Content_Types].xml / _rels/.rels / word/document.xml 的 zip',
      ['[Content_Types].xml', '_rels/.rels', 'word/document.xml'].every((name) => docxEntries.has(name)), [...docxEntries.keys()].join(','))
    const documentXml = docxEntries.get('word/document.xml').toString('utf8')
    xmlClean('导出 docx 的 word/document.xml', documentXml)
    check('导出 docx：标题 <&> 转义后仍是良构 XML', documentXml.includes('销售分析 &lt;&amp;&gt;'))
    const docxBack = parseDocx(docxEntries, {})
    check('导出 docx 回读：表格内容与源 Markdown 一致', docxBack.columns.join('|') === '门店|金额' && docxBack.rows[0].join('|') === '东店|1200', JSON.stringify(docxBack))

    const xlsx = spec('xlsx')
    check('导出 xlsx：报告与数据分两张表', xlsx.sheets.join('|') === '报告|数据', JSON.stringify(xlsx.sheets))
    const xlsxEntries = readZip(fs.readFileSync(path.join(outbox, xlsx.file)))
    for (const [name, buf] of xlsxEntries) {
      if (/\.(xml|rels)$/.test(name)) xmlClean(`导出 xlsx 的 ${name}`, buf.toString('utf8'))
    }
    const reportSheet = parseXlsx(xlsxEntries, { sheet: '报告' })
    check('导出 xlsx 回读：报告表首行是报告标题', reportSheet.columns[0] === '# 销售分析 <&>', JSON.stringify(reportSheet.columns.slice(0, 2)))
    const dataSheet = parseXlsx(xlsxEntries, { sheet: '数据' })
    check('导出 xlsx 回读：数据表列与行一致', dataSheet.columns.join('|') === '门店|金额' && dataSheet.rows.length === 2 && dataSheet.rows[0].join('|') === '东店|1200', JSON.stringify(dataSheet))
    check('导出 xlsx 回读：数字列仍是 number（不是文本）', dataSheet.columnTypes[1] === 'number', JSON.stringify(dataSheet.columnTypes))

    const csv = spec('csv')
    const csvBuf = fs.readFileSync(path.join(outbox, csv.file))
    check('导出 csv：UTF-8 BOM 开头（Excel 直接打开不乱码）', csvBuf[0] === 0xef && csvBuf[1] === 0xbb && csvBuf[2] === 0xbf)
    const csvBack = parseTableFile(csvBuf, 'back.csv')
    check('导出 csv 回读：列与行一致', csvBack.columns.join('|') === '门店|金额' && csvBack.rows[0].join('|') === '东店|1200', JSON.stringify(csvBack))

    const tsv = spec('tsv')
    const tsvBack = parseTableFile(fs.readFileSync(path.join(outbox, tsv.file)), 'back.tsv')
    check('导出 tsv 回读：分隔符是制表符且内容一致', tsvBack.delimiter === '\t' && tsvBack.rows[1].join('|') === '西店|900', JSON.stringify(tsvBack))

    const json = spec('json')
    const jsonBack = JSON.parse(fs.readFileSync(path.join(outbox, json.file), 'utf8'))
    check('导出 json：对象数组且数字保持 number', jsonBack.length === 2 && jsonBack[0].门店 === '东店' && jsonBack[0].金额 === 1200, JSON.stringify(jsonBack))

    check('导出回执：mime / bytes / format 与文件实况一致',
      md.mime.startsWith('text/markdown') && md.bytes === fs.statSync(mdPath).size && md.format === 'md', JSON.stringify({ mime: md.mime, bytes: md.bytes }))

    const names = [md, html, docx, xlsx, csv, tsv, json].map((item) => item.file)
    check('导出文件名：di- 前缀 + 安全主体 + 时间戳 + 正确扩展名',
      names.every((name) => /^di-销售分析__&-\d{8}-\d{6}\.(md|html|docx|xlsx|csv|tsv|json)$/.test(name)), names.join(','))

    const failures = [
      [{ format: 'pdf', markdown: SAMPLE_MARKDOWN }, /不支持的导出格式/],
      [{ format: 'md' }, /需要报告全文/],
      [{ format: 'csv' }, /需要 datasetId/],
      [{ format: 'xlsx' }, /至少一个/],
    ]
    for (const [params, pattern] of failures) {
      let msg = ''
      try {
        exportFile.exec(params)
      } catch (err) {
        msg = err.message
      }
      check(`导出负例 ${params.format}：${pattern}`, pattern.test(msg), msg)
    }
  } finally {
    if (previousOutbox === undefined) delete process.env.DATAINSIGHT_OUTBOX_DIR
    else process.env.DATAINSIGHT_OUTBOX_DIR = previousOutbox
  }
}

/* ---------------------------------------------------------------------------
 * 9) 纯函数与矩阵：markdown 分块、安全文件名、格式清单
 * ------------------------------------------------------------------------- */
{
  const blocks = markdownToBlocks(SAMPLE_MARKDOWN)
  check('Markdown 分块：标题 / 列表 / 表格 / 段落都认得出',
    blocks.some((b) => b.type === 'heading' && b.level === 1) &&
    blocks.some((b) => b.type === 'bullet') &&
    blocks.some((b) => b.type === 'table' && b.header.length === 2) &&
    blocks.some((b) => b.type === 'paragraph'))

  const { safeBaseName } = require('../lib/table-serialize')
  check('安全文件名：路径分隔符 / 保留字符 / 空白都折掉', safeBaseName('a/b\\c:d*e?f"g<h>i|j k') === 'a_b_c_d_e_f_g_h_i_j_k', safeBaseName('a/b\\c:d*e?f"g<h>i|j k'))
  check('安全文件名：空串有兜底、长度封顶 40', safeBaseName('') === '数据集' && safeBaseName('x'.repeat(80)).length === 40)

  const extCount = INPUT_FORMATS.reduce((n, f) => n + f.ext.split(' / ').length, 0)
  check('输入格式清单覆盖常用格式（≥11 个扩展名）且都带说明', extCount >= 11 && INPUT_FORMATS.every((f) => f.ext && f.label), String(extCount))
  check('延迟格式清单都带原因与动作（不空的"暂不支持"）', DEFERRED_INPUTS.every((f) => f.reason && f.action && f.action.length > 4), JSON.stringify(DEFERRED_INPUTS))

  const built = buildDataset({
    table: { columns: ['门店', '金额'], rows: [['东店', '12']], columnTypes: ['text', 'number'], totalRows: 1, format: 'csv', notes: [] },
    name: '口径',
    seed: 'seed-a',
    source: { format: 'csv', file: 'a.csv', sheet: null, encoding: 'utf-8' },
  })
  check('数据集构建：source 进数据集且 id 由 seed 决定', built.dataset.source.format === 'csv' && /^ds_[0-9a-f]{12}$/.test(built.datasetId), JSON.stringify(built.dataset.source))
  const builtAgain = buildDataset({
    table: { columns: ['门店', '金额'], rows: [['东店', '12']], columnTypes: ['text', 'number'], totalRows: 1, format: 'csv', notes: [] },
    name: '口径',
    seed: 'seed-a',
    source: { format: 'csv', file: 'a.csv', sheet: null, encoding: 'utf-8' },
  })
  check('数据集构建：同 seed 重复构建 id 不变（幂等）', builtAgain.datasetId === built.datasetId)
}

/* [9] OCR 表格重建（D3-D-056 第 7 条）：与 Kotlin 那份 `OcrTableTest` **逐字同形**的夹具。
 *     同一张表、同一个缺格、同一个 `3,4O0`、同一个半高框——两份实现各自跑同一套输入，
 *     对不上就是分叉（跨语言同一份口径的既有惯例：ShareCrypto / SseParser / InlineMarkdown）。
 *     这一层不认图片、不调引擎：输入是宿主从 OCR 拿到的"带框文本块"。 */
{
  const { buildTable, numericEligibleColumns, CONFUSABLE_GLYPHS } = require('../lib/ocr-table.js')
  const cell = (text, col, row) => ({
    text, left: 40 + col * 160, top: 30 + row * 44, right: 40 + col * 160 + 120, bottom: 30 + row * 44 + 28,
  })
  const sample = () => {
    const out = ['门店', '销量', '金额'].map((t, c) => cell(t, c, 0))
    for (const [i, row] of [['东店', '120', '3,400'], ['西店', '88', '2,150'], ['南店', '7', '980']].entries()) {
      row.forEach((t, c) => out.push(cell(t, c, i + 1)))
    }
    return out
  }

  const t1 = buildTable(sample())
  check('OCR 重建：一张完好的表出三列三行、零未确认',
    JSON.stringify(t1.header) === '["门店","销量","金额"]' && t1.rows.length === 3 &&
      JSON.stringify(t1.rows[0]) === '["东店","120","3,400"]' &&
      t1.uncertain.flat().filter(Boolean).length === 0 && t1.stats.blocks === 12 && t1.stats.rejected === 0,
    JSON.stringify(t1.stats))

  const t2 = buildTable(sample().filter((b) => b.text !== '980'))
  const elig2 = Object.fromEntries(numericEligibleColumns(t2).map((c) => [c.column, c.eligible]))
  check('OCR 重建：少读的那一格标未确认（空串不等于"这格确实是空的"）',
    JSON.stringify(t2.rows[2]) === '["南店","7",""]' && t2.uncertain[2][2] === true &&
      t2.uncertain[2][0] === false && t2.stats.partialRows === 1,
    JSON.stringify(t2.uncertain))
  check('OCR 重建：有未确认格的列不许自动进数值推断，干净列照常',
    elig2['金额'] === false && elig2['销量'] === true, JSON.stringify(elig2))

  const t3 = buildTable(sample().map((b) => (b.text === '3,400' ? { ...b, text: '3,4O0' } : b)))
  check('OCR 重建：数字里混易混字形（0 读成 O 的形状）标未确认并挡住该列',
    t3.uncertain[0][2] === true &&
      Object.fromEntries(numericEligibleColumns(t3).map((c) => [c.column, c.eligible]))['金额'] === false,
    JSON.stringify(t3.uncertain))
  check('OCR 重建：纯字母列不被整列误标（易混字形名单不许当"含字母就可疑"用）',
    t3.uncertain.every((row) => row[0] === false), JSON.stringify(t3.uncertain))

  const t4 = buildTable(sample().map((b) => (b.text === '88' ? { ...b, bottom: b.top + 10 } : b)))
  check('OCR 重建：框高离群那一格标未确认，且只标它',
    t4.uncertain.flat().filter(Boolean).length === 1 && t4.uncertain[1][1] === true,
    JSON.stringify(t4.uncertain))

  const t5 = buildTable([])
  check('OCR 重建：一个框都没有时不猜、不凭空补一行',
    t5.header.length === 0 && t5.rows.length === 0 && /没有表格可重建/.test(t5.notes[0]),
    JSON.stringify(t5.notes))
  const t6 = buildTable([{ text: 'x' }, { text: '', left: 0, top: 0, right: 9, bottom: 9 }])
  check('OCR 重建：形状不成立的块被挡在外面且**出声**（不静默当空文本，连"一个框都没剩下"那一支也出声）',
    t6.stats.rejected === 2 && t6.stats.blocks === 0 && /个块形状不成立/.test(t6.notes.join('')),
    JSON.stringify({ s: t6.stats, n: t6.notes }))

  check('OCR 重建：口径话术说明"未确认"来自可测量的形状，不是编出来的分数',
    /不给逐字置信度/.test(t1.notes.join('')) && /不是编出来的分数/.test(t1.notes.join('')),
    JSON.stringify(t1.notes))

  const merged = sample()
  merged.push({ text: '00', left: 40 + 2 * 160 + 4, top: 30 + 44, right: 40 + 2 * 160 + 60, bottom: 30 + 44 + 28 })
  check('OCR 重建：同一格挤进两个块时拼起来，不静默只留前一半',
    buildTable(merged).rows[0][2] === '3,40000', JSON.stringify(buildTable(merged).rows[0]))

  const { looksNumericButConfusable } = require('../lib/ocr-table.js')
  check('OCR 重建：易混判定要同时有数字与易混字形（纯字母 / 纯数字都不算）',
    looksNumericButConfusable('12O5') === true && looksNumericButConfusable('OSS') === false &&
      looksNumericButConfusable('1205') === false)
  check('OCR 重建：易混字形名单与 Kotlin 那一份同长同集合（名单本身由 ci-probe 逐字对账）',
    CONFUSABLE_GLYPHS === 'OoIlbBZSG', CONFUSABLE_GLYPHS)
}

{
  const ds = {
    columns: ['名称', '数值'],
    columnTypes: ['text', 'number'],
    rows: [
      ['=1+1', '-42'],
      ['+SUM(A1)', '-5'],
      ['-2+3', '-99'],
      ['@cmd', '-1'],
    ],
  }
  const csv = csvOf(ds, ',').toString('utf8')
  check('CSV 导出中和公式前缀且数值负数保持原样',
    csv.includes("'=1+1") && csv.includes("'+SUM(A1)") && csv.includes("'-2+3") && csv.includes("'@cmd") &&
      csv.includes(',-42\n') && csv.includes(',-5\n') && !csv.includes('\n=1+1'),
    csv.replace(/\n/g, ' | '))
}

console.log(`\n== 结果：${pass} 通过 / ${fail} 失败 ==`)
process.exit(fail === 0 ? 0 : 1)
