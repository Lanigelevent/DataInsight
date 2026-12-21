/* DataInsight · 导出表格（把已导入的数据集还原为分隔文本，便于下游消费 / 存档）
 * 这是「导出能力平面」的插件化样例：宿主不写死导出格式，由能力本身声明口径。
 * 复用 datasets 存储（文件后端 + 进程内缓存，见 D3-D-021；与 insight_import_table 同一份数据本体）。
 * 单元格转义与「导出为文件」共用 lib/table-serialize.js（同一份写法，不各写一遍）。
 */
const { mustDataset } = require('../lib/datasets')
const { datasetToDelimited } = require('../lib/table-serialize')

module.exports = {
  method: 'insight_export_table',
  displayName: '导出表格',
  surface: 'builtin',
  description:
    '把已导入的数据集还原为分隔文本（CSV/TSV），便于导出存档或交给下游工具。需要把 DataInsight 分析过的数据集「拿回去」成一份表格时用。参数 datasetId 必填；参数 delimiter 表示输出分隔符，缺省沿用导入时的分隔符（多为逗号），可选值 "," 或 "\\t"。返回 {csv, rows, columns, delimiter, filename}：csv 为带表头的完整文本（首行为列名），rows/columns 为行数与列数，filename 为建议文件名（数据集名 + .csv）。',
  keywords: ['导出', '导出CSV', '存档', '导出表格'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
      delimiter: {
        type: 'string',
        description: '作用: 输出分隔符。缺省处理: 未传沿用导入时分隔符（多为 ","）。例值: "\\t"',
      },
    },
    required: ['datasetId'],
  },
  timeout: 15,
  execType: 'LOCAL',
  exec(params) {
    const dataset = mustDataset(params.datasetId)
    const delim = params.delimiter ?? dataset.delimiter ?? ','
    const csv = datasetToDelimited(dataset, delim)
    const safeName = (dataset.name || 'dataset').replace(/[\\/:*?"<>|]/g, '_')
    return {
      dataset: params.datasetId,
      csv,
      rows: dataset.rows.length,
      columns: dataset.columns.length,
      delimiter: delim,
      filename: `${safeName}.csv`,
    }
  },
}
