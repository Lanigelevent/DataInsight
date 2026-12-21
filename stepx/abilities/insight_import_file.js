/* DataInsight · 导入本机文件（多格式）
 *
 * 与 insight_import_table 的关系：那是"粘贴一段文本"，这是"给一个文件"。
 * 解析层 table-formats.js 把 csv/json/xlsx/ods/docx/html/md 统一成同一种表，
 * 装配层 dataset-build.js 与粘贴导入共用——下游分析能力看不出区别。
 *
 * 安全边界（这条能力会读盘，必须比别处更严）：
 *   1) path 只接受**相对路径**，按进程工作目录解析；绝对路径 / 盘符 / .. 一律拒绝。
 *   2) 解析后再校验一次落在工作目录内（防符号链接式绕行）。
 *   3) 读之前先量大小（25MB 上限），不把超大文件整个读进内存再报错。
 *   4) 数据集里只记文件名与格式，不记路径——路径不出现在界面 / 审计 / 报告里。
 */
const fs = require('node:fs')
const path = require('node:path')
const {
  parseTableFile,
  INPUT_FORMATS,
  DEFERRED_INPUTS,
  MAX_FILE_BYTES,
} = require('../lib/table-formats')
const { buildDataset, importResultOf } = require('../lib/dataset-build')

const FORMATS_TEXT = INPUT_FORMATS.map((item) => item.ext).join('、')
const DEFERRED_TEXT = DEFERRED_INPUTS.map((item) => item.ext.split(' / ')[0]).join('、')

function resolveInsideRoot(relative) {
  if (typeof relative !== 'string' || relative.trim() === '') {
    throw new Error('path 为空：请传入相对于工作目录的文件路径（例如 inbox/销售.xlsx）')
  }
  const raw = relative.trim()
  if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('/') || raw.startsWith('\\')) {
    throw new Error('path 必须是相对路径（不接受绝对路径或盘符），例如 inbox/销售.xlsx')
  }
  const normalized = path.normalize(raw)
  if (normalized === '..' || normalized.startsWith(`..${path.sep}`) || path.isAbsolute(normalized)) {
    throw new Error('path 不能指到工作目录之外（含 .. 的路径一律拒绝）')
  }
  const root = process.cwd()
  const full = path.resolve(root, normalized)
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('path 解析后落在工作目录之外，已拒绝读取')
  }
  return { full, shown: normalized.split(path.sep).join('/') }
}

function safeBaseName(file) {
  const base = path.basename(file)
  return base.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || '导入的数据'
}

module.exports = {
  method: 'insight_import_file',
  displayName: '从文件导入表格',
  surface: 'builtin',
  description:
    `从本机文件导入一份表格并在本机完成统计分析，返回数据集编号与列清单。支持 ${FORMATS_TEXT}；` +
    `其中 Excel 取一张工作表（可用 sheet 指定名称或 1 起的序号），Word 取第 N 张表，网页 / Markdown 取第一张表。` +
    `暂不支持 ${DEFERRED_TEXT}：这些格式要么是私有二进制、要么版式识别不可靠，会给错数据，能力会直接说明引导（另存为 xlsx / csv），不假装解析。` +
    `参数 path 是相对路径（相对引擎工作目录，不接受绝对路径或 ..），必填；文件上限 ${MAX_FILE_BYTES / 1024 / 1024}MB、行数上限 10000。` +
    '同一份文件（同一工作表）重复导入返回同一 datasetId（幂等）。返回 {datasetId, name, rows, columns, columnList, truncated, validRows, density, format, sheet, sheetNames, encoding, notes}：format 为实际识别的格式，encoding 为文本文件的解码（非 UTF-8 时如实给出），notes 为截断 / 合并单元格 / 公式无缓存等真实告警。',
  /* 发现词里必须有**界面显示的那一个名字**（「从文件导入表格」）：用户照着按钮打字，
   * 搜不到这条能力就等于它不存在（capability-audit 体检 2 的判据，D3-D-034）。 */
  keywords: ['导入', '文件导入', 'Excel', 'xlsx', 'CSV', 'JSON', 'ODS', 'Word', '表格', '从文件导入表格'],
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: `作用: 相对路径（相对引擎工作目录）。缺省处理: 必填。例值: inbox/10月销售.xlsx`,
      },
      name: {
        type: 'string',
        description: '作用: 数据集名称。缺省处理: 未传时用文件名（去扩展名）。例值: 10月销售明细',
      },
      sheet: {
        type: 'string',
        description: '作用: 选择工作表 / 文档里的第几张表（名称或 1 起的序号）。缺省处理: 取第一张非空表。例值: Sheet2 或 2',
      },
    },
    required: ['path'],
  },
  timeout: 30,
  execType: 'LOCAL',
  exec(params) {
    const { full, shown } = resolveInsideRoot(params.path)
    let stat
    try {
      stat = fs.statSync(full)
    } catch (err) {
      throw new Error(`读不到文件 ${shown}：${err.code === 'ENOENT' ? '文件不存在' : err.message}`)
    }
    if (!stat.isFile()) throw new Error(`${shown} 不是普通文件（目录 / 设备文件不接受）`)
    if (stat.size === 0) throw new Error(`文件 ${shown} 是空的（0 字节）`)
    if (stat.size > MAX_FILE_BYTES) {
      throw new Error(`文件 ${shown} 有 ${Math.round(stat.size / 1024 / 1024)}MB，超过 ${MAX_FILE_BYTES / 1024 / 1024}MB 上限`)
    }
    const buf = fs.readFileSync(full)

    /* 真实路径再校验一次：解析符号链接后仍必须在工作目录内。 */
    try {
      const real = fs.realpathSync(full)
      const root = fs.realpathSync(process.cwd())
      if (real !== root && !real.startsWith(root + path.sep)) {
        throw new Error('path 指向了工作目录之外的真实文件（可能是符号链接），已拒绝读取')
      }
    } catch (err) {
      if (/工作目录之外/.test(err.message)) throw err
      /* realpath 失败（某些 Android 文件系统）时不因此拒绝——上面的解析校验仍然成立 */
    }

    const table = parseTableFile(buf, path.basename(full), { sheet: params.sheet })
    const name = params.name && String(params.name).trim()
      ? String(params.name).trim()
      : path.basename(full, path.extname(full)).slice(0, 80)
    const seed = Buffer.concat([
      buf,
      Buffer.from(`\u0000sheet=${params.sheet == null ? '' : String(params.sheet)}`, 'utf8'),
    ])
    const source = {
      format: table.format,
      file: safeBaseName(full),
      sheet: table.sheet || null,
      encoding: table.encoding || null,
    }
    const { datasetId, dataset } = buildDataset({ table, name, seed, source })
    return {
      ...importResultOf(datasetId, dataset),
      format: table.format,
      sheet: table.sheet || null,
      sheetNames: table.sheetNames || null,
      encoding: table.encoding || null,
      notes: table.notes || [],
      sourceName: source.file,
    }
  },
}
