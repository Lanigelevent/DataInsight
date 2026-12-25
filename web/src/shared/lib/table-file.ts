/* =============================================================================
 * 导入格式分发：按文件扩展名路由到对应解析器。
 *
 * 覆盖的格式（UI 的支持列表从这里生成，不另写一份）：
 *   表格文件：xlsx / xlsm / xlsb / xls / ods / fods / numbers / csv / tsv
 *   数据交换：json
 *   文档内嵌表格：docx（Word，mammoth 提 HTML 表格）
 *   粘贴：csv / tsv / json / html / markdown（table-text.ts 探测器）
 *
 * 明确不支持的（遇到时给出可操作的建议，不假装能解析）：
 *   - WPS .et：私有二进制，SheetJS 不认 → 引导「用 WPS 另存为 .xlsx」
 *   - PDF：表格提取质量不可控（版式 vs 表格的判定不可靠），给了错数据比
 *     不给更糟 → 引导「另存为 Excel / CSV」
 *   - doc（Word 97-2003 二进制）：同样走 mammoth 不可靠 → 同上引导
 * ========================================================================== */

import { limitRows, parseDelimited, type ParsedTable } from './csv'
import { computeFullStats, type Dataset, type FullDatasetStats } from './dataset'

/** ParsedTable → Dataset：computeFullStats 只需要行列与类型，其余字段填占位 */
function toDataset(table: ParsedTable): Dataset {
  return {
    name: '',
    importedAt: 0,
    columns: table.columns,
    rows: table.rows,
    columnTypes: table.columnTypes,
    delimiter: table.delimiter,
  }
}

export interface ParsedFile {
  table: ParsedTable
  origin?: string
  /**
   * 全量统计：**在 limitRows 之前**算出的源文件统计。
   * 一旦截断，丢掉的行再也算不回来——所以必须在这里算完带出去。
   */
  fullStats?: FullDatasetStats
  /**
   * 多 sheet 文件里**其余表的概要**（单表文件为空数组）。
   * 一路带到 Dataset.extraSheets，brief 才能讲这些表——否则导入 21 张表的
   * 监测文件只有第一张进分析，信息量上限被压到 1/21。
   */
  extraSheets?: SheetDigest[]
}
import { parseSpreadsheet, type SheetDigest, type SheetPick } from './spreadsheet'
import { parseHtmlTable, parseJsonTable, parseMarkdownTable } from './table-text'

/** 扩展名 → 人类可读的格式名（UI 的支持列表与错误提示共用） */
export const SUPPORTED_FORMATS: { label: string; extensions: string }[] = [
  { label: 'Excel', extensions: 'xlsx · xlsm · xlsb · xls' },
  { label: 'OpenDocument', extensions: 'ods · fods' },
  { label: 'Numbers', extensions: 'numbers' },
  { label: 'CSV / TSV', extensions: 'csv · tsv · txt' },
  { label: 'JSON', extensions: 'json' },
  { label: 'Word', extensions: 'docx' },
]

/** 一行式格式清单（导入区用）：从 SUPPORTED_FORMATS 推导简称，避免两处维护 */
const SHORT_LABELS: Record<string, string> = {
  Excel: 'Excel',
  OpenDocument: 'ODS',
  Numbers: 'Numbers',
  'CSV / TSV': 'CSV',
  JSON: 'JSON',
  Word: 'docx',
}

export const SUPPORTED_FORMATS_LABEL = SUPPORTED_FORMATS.map(
  (format) => SHORT_LABELS[format.label] ?? format.label,
).join(' · ')

export type FileFormat = 'csv' | 'spreadsheet' | 'json' | 'html' | 'markdown' | 'docx' | 'unsupported'

/** 从文件名判格式（点号后最后一段，小写） */
export function detectFileFormat(fileName: string): FileFormat {
  const extension = fileName.toLowerCase().split('.').pop() ?? ''
  switch (extension) {
    case 'csv':
    case 'tsv':
    case 'txt':
      return 'csv'
    case 'xlsx':
    case 'xlsm':
    case 'xlsb':
    case 'xls':
    case 'ods':
    case 'fods':
    case 'numbers':
    // SYLK / PRN / DBF 也归 SheetJS，但极少见，不放进 UI 列表、静默支持
    case 'slk':
    case 'prn':
    case 'dbf':
      return 'spreadsheet'
    case 'json':
      return 'json'
    case 'html':
    case 'htm':
      return 'html'
    case 'md':
    case 'markdown':
      return 'markdown'
    case 'docx':
      return 'docx'
    default:
      return 'unsupported'
  }
}

/** 不支持的扩展名 → 可操作的引导（没有建议就返回通用文案） */
export function unsupportedHint(fileName: string): string {
  const extension = fileName.toLowerCase().split('.').pop() ?? ''
  switch (extension) {
    case 'et':
      return 'WPS 专有的 .et 格式暂不支持，请在 WPS 里「另存为」.xlsx 后再导入'
    case 'pdf':
      return 'PDF 里的表格提取不准确，容易导进错数据；请另存为 Excel 或 CSV 后再导入'
    case 'doc':
      return '旧版 Word（.doc）暂不支持，请另存为 .docx 后再导入'
    default:
      return `暂不支持 .${extension || '未知'} 格式，支持 Excel / ODS / Numbers / CSV / TSV / JSON / docx`
  }
}

/** 与 Android Inbox 同口径：单文件 25MB 上限，避免不可信大文件拖垮主线程/内存。 */
export const MAX_TABLE_FILE_BYTES = 25 * 1024 * 1024

/**
 * 解析导入的文件。
 * @param buffer 文件二进制（ArrayBuffer）
 * @param fileName 原始文件名（判格式用）
 */
export async function parseTableFile(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (done: number, total: number, current: string) => void,
): Promise<ParsedFile> {
  if (buffer.byteLength > MAX_TABLE_FILE_BYTES) {
    throw new Error(`文件超过 ${MAX_TABLE_FILE_BYTES / 1024 / 1024}MB 上限，请先在原工具里裁剪后再导入`)
  }
  const format = detectFileFormat(fileName)
  /** 每个分支统一走它：先算全量统计，再 limitRows。顺序不能反。 */
  const finish = (table: ParsedTable, origin?: string): ParsedFile => ({
    table: limitRows(table),
    origin,
    fullStats: computeFullStats(toDataset(table)),
  })
  switch (format) {
    case 'csv': {
      const text = new TextDecoder('utf-8').decode(buffer)
      return finish(parseDelimited(text))
    }
    case 'spreadsheet': {
      const pick: SheetPick = await parseSpreadsheet(buffer, fileName, onProgress)
      return {
        ...finish(
          pick.table,
          pick.sheetNames.length > 1
            ? `工作表「${pick.sheet}」（共 ${pick.sheetNames.length} 张）`
            : `工作表「${pick.sheet}」`,
        ),
        extraSheets: pick.extraSheets,
      }
    }
    case 'json':
      return finish(parseJsonTable(new TextDecoder('utf-8').decode(buffer)))
    case 'html':
      return finish(parseHtmlTable(new TextDecoder('utf-8').decode(buffer)))
    case 'markdown':
      return finish(parseMarkdownTable(new TextDecoder('utf-8').decode(buffer)))
    case 'docx': {
      // mammoth 把 docx 转 HTML，表格以 <table> 形态保留——复用 HTML 表格解析。
      // 文档可能含多张表：只取第一张（正文里的第一张表通常是数据表），
      // 全部拉平会让列数不一致的表格互相错位。
      const mammoth = await import('mammoth')
      const result = await mammoth.convertToHtml({ arrayBuffer: buffer })
      const tables = result.value.match(/<table[\s\S]*?<\/table>/gi)
      if (!tables || tables.length === 0) {
        throw new Error('这个 Word 文档里没有表格')
      }
      return finish(parseHtmlTable(tables[0]), 'Word 文档')
    }
    default:
      throw new Error(unsupportedHint(fileName))
  }
}
