/* DataInsight · 导出报告 / 数据集为文件
 *
 * 与 insight_export_table 的分工：那条把表格还原成一段文本（界面里预览、复制）；
 * 这条落成真正的文件（Markdown / HTML / Word / Excel / CSV / TSV / JSON），
 * 由宿主用系统选择器保存或走分享面板发出。PDF 不在引擎侧生成（见 Kotlin）。
 *
 * 文件落在引擎的 outbox 目录，返回的只有**文件名**（绝不返回绝对路径）：
 *   outbox 目录由宿主注入 DATAINSIGHT_OUTBOX_DIR；缺省落在 stepx/.data/outbox（不入库）。
 *   只保留最近 40 份本能力产出的文件（di- 前缀），其余文件一概不碰。
 *
 * 零依赖：docx / xlsx = zip + XML（lib/report-export.js + lib/zip.js）。
 */
const fs = require('node:fs')
const path = require('node:path')
const { mustDataset } = require('../lib/datasets')
const { htmlOf, docxOf, xlsxOf, csvOf, jsonOf, ensureTitle } = require('../lib/report-export')
const { safeBaseName } = require('../lib/table-serialize')

const OUTBOX_DEFAULT = path.join(__dirname, '..', '.data', 'outbox')
const KEEP_FILES = 40
const CORRUPT_AGE_MS = 24 * 60 * 60 * 1000

const FORMATS = [
  { id: 'md', ext: 'md', mime: 'text/markdown; charset=utf-8', label: 'Markdown', needs: 'report' },
  { id: 'html', ext: 'html', mime: 'text/html; charset=utf-8', label: 'HTML', needs: 'report' },
  { id: 'docx', ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word', needs: 'report' },
  { id: 'xlsx', ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel', needs: 'any' },
  { id: 'csv', ext: 'csv', mime: 'text/csv; charset=utf-8', label: 'CSV', needs: 'dataset' },
  { id: 'tsv', ext: 'tsv', mime: 'text/tab-separated-values; charset=utf-8', label: 'TSV', needs: 'dataset' },
  { id: 'json', ext: 'json', mime: 'application/json; charset=utf-8', label: 'JSON', needs: 'dataset' },
]

function outboxDir() {
  return process.env.DATAINSIGHT_OUTBOX_DIR || OUTBOX_DEFAULT
}

function timestamp(date) {
  const p = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
}

/** 只清理本能力产出的文件：名字以 di- 开头、超过 24 小时或超出保留份数。 */
function prune(dir) {
  let names
  try {
    names = fs.readdirSync(dir).filter((name) => name.startsWith('di-'))
  } catch {
    return
  }
  const now = Date.now()
  const files = []
  for (const name of names) {
    try {
      const stat = fs.statSync(path.join(dir, name))
      if (!stat.isFile()) continue
      if (now - stat.mtimeMs > CORRUPT_AGE_MS) {
        fs.rmSync(path.join(dir, name), { force: true })
        continue
      }
      files.push({ name, mtime: stat.mtimeMs })
    } catch {
      /* 单个文件读不到不影响导出 */
    }
  }
  files.sort((a, b) => b.mtime - a.mtime)
  for (const item of files.slice(KEEP_FILES)) {
    try {
      fs.rmSync(path.join(dir, item.name), { force: true })
    } catch {
      /* 清不掉就留着，下次再清 */
    }
  }
}

function writeOutbox(filename, buffer) {
  const dir = outboxDir()
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, filename)
  const tmp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(tmp, buffer)
  fs.renameSync(tmp, target)
  prune(dir)
  return target
}

module.exports = {
  method: 'insight_export_file',
  displayName: '导出为文件',
  surface: 'builtin',
  description:
    '把分析报告或数据集导出为一份文件，供系统保存或分享。支持 md（Markdown）、html（自带样式的单页）、docx（Word）、xlsx（Excel：有报告时写「报告」表，有数据集时再写「数据」表）、csv / tsv / json（数据集，UTF-8 带 BOM 便于 Excel 直接打开）。参数 format 必填；参数 markdown 为报告全文（md/html/docx 必填，xlsx 建议给）；参数 datasetId 用于带出数据（csv/tsv/json 必填）；参数 title 用于文件名与文档标题。返回 {file, filename, mime, bytes, format, sheets, dataset}：file 只是 outbox 里的文件名（不含任何绝对路径），由宿主用系统选择器保存到用户选的位置；outbox 只保留最近 40 份本能力产出的文件。PDF 由客户端用系统排版能力生成（中文字体可靠），不在引擎侧伪造。',
  /* 同 insight_import_file：界面上的名字（「导出为文件」）本身就是一个发现词。 */
  keywords: ['导出', '报告导出', 'Word', 'docx', 'Excel', 'xlsx', 'HTML', 'PDF', '下载', '导出为文件'],
  inputSchema: {
    type: 'object',
    properties: {
      format: {
        type: 'string',
        description: '作用: 输出格式。缺省处理: 必填。例值: docx',
      },
      markdown: {
        type: 'string',
        description: '作用: 报告 Markdown 全文（ReportExport.markdown 的返回值）。缺省处理: md/html/docx 必填，xlsx 建议给。例值: # 标题\\n\\n- 要点…',
      },
      title: {
        type: 'string',
        description: '作用: 文件名与文档标题。缺省处理: 未传用数据集名称或「分析报告」。例值: 10月销售分析',
      },
      datasetId: {
        type: 'string',
        description: '作用: 数据集编号（csv/tsv/json 必填；xlsx 给了就多写一张数据表）。缺省处理: 无。例值: ds_1a2b3c4d5e6f',
      },
    },
    required: ['format'],
  },
  timeout: 30,
  execType: 'LOCAL',
  exec(params) {
    const format = String(params.format || '').trim().toLowerCase()
    const spec = FORMATS.find((item) => item.id === format)
    if (!spec) throw new Error(`不支持的导出格式「${params.format}」；支持：${FORMATS.map((item) => item.id).join(' / ')}`)

    const markdown = typeof params.markdown === 'string' ? params.markdown : ''
    const dataset = params.datasetId ? mustDataset(params.datasetId) : null
    if (spec.needs === 'report' && !markdown.trim()) {
      throw new Error(`format=${spec.id} 需要报告全文：请把 markdown 一起传进来`)
    }
    if (spec.needs === 'dataset' && !dataset) {
      throw new Error(`format=${spec.id} 导出的是数据表，需要 datasetId（先导入一份数据）`)
    }
    if (spec.id === 'xlsx' && !markdown.trim() && !dataset) {
      throw new Error('format=xlsx 需要报告（markdown）或数据集（datasetId）至少一个')
    }

    let buffer
    if (spec.id === 'md') {
      buffer = Buffer.from(`${ensureTitle(markdown, params.title)}\n`, 'utf8')
    } else if (spec.id === 'html') {
      buffer = Buffer.from(htmlOf({ markdown, title: params.title }), 'utf8')
    } else if (spec.id === 'docx') {
      buffer = docxOf({ markdown, title: params.title })
    } else if (spec.id === 'xlsx') {
      buffer = xlsxOf({ markdown, title: params.title, dataset })
    } else if (spec.id === 'csv') {
      buffer = csvOf(dataset, ',')
    } else if (spec.id === 'tsv') {
      buffer = csvOf(dataset, '\t')
    } else {
      buffer = jsonOf(dataset)
    }

    const base = safeBaseName(params.title || (dataset && dataset.name) || '分析报告', '分析报告')
    const filename = `di-${base}-${timestamp(new Date())}.${spec.ext}`
    writeOutbox(filename, buffer)
    const sheets = spec.id === 'xlsx'
      ? [markdown.trim() ? '报告' : null, dataset ? '数据' : null].filter(Boolean)
      : []
    return {
      file: filename,
      filename,
      mime: spec.mime,
      bytes: buffer.length,
      format: spec.id,
      sheets,
      dataset: dataset ? params.datasetId : null,
    }
  },
}
