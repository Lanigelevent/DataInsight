/* DataInsight · 导入表格（能力层复用 DataInsight Web 参考的真实解析与全量统计代码）
 * 幂等：datasetId = csv 内容的 sha256 前缀，同内容重导返回同一 id。
 * 装配与「从文件导入」共用 lib/dataset-build.js：两条入口落到同一种数据集形状。
 */
const lib = require('../lib/insight-lib.cjs')
const { buildDataset, importResultOf } = require('../lib/dataset-build')

module.exports = {
  method: 'insight_import_table',
  displayName: '导入表格',
  surface: 'builtin',
  description:
    '导入一段分隔文本表格（CSV/TSV，自动探测分隔符，支持引号转义）并在本机完成统计分析，返回数据集编号与列清单。需要把一份表格交给 DataInsight 做后续分析（列画像 insight_get_column_profile、分组聚合 insight_get_group_aggregate、行级溯源 insight_list_rows）时用。参数 csv 表示表格文本内容（第一行为表头），必填，最多 10000 行；参数 name 表示数据集名称，缺省为「未命名数据」。同一内容重复导入返回同一 datasetId（幂等，不产生重复数据集）。数据集落在本机的数据集目录里，服务重启后同一 datasetId 仍可取回原始行；目录与保留份数由环境变量配置（DATAINSIGHT_DATA_DIR / DATAINSIGHT_MAX_DATASETS），设 DATAINSIGHT_PERSIST=0 则退回仅内存、重启即丢。返回 {datasetId, name, rows, columns, columnList, truncated, validRows, density}：rows 为数据行数，columnList 为列名与推断类型（number/text），truncated 表示超出 10000 行被截断，validRows 与 density 是全量口径的有效行数与单元格密度。',
  keywords: ['导入', '表格导入', '数据集', 'CSV', '导入表格'],
  inputSchema: {
    type: 'object',
    properties: {
      csv: {
        type: 'string',
        description:
          '作用: 表格文本，第一行为表头。缺省处理: 必填，无默认值。例值: "门店,销售额\\n东店,1200"',
      },
      name: {
        type: 'string',
        description: '作用: 数据集名称。缺省处理: 未传按「未命名数据」。例值: 10月销售明细',
      },
    },
    required: ['csv'],
  },
  timeout: 30,
  execType: 'LOCAL',
  exec(params) {
    const text = params.csv
    if (!text || !text.trim()) throw new Error('csv 为空：请传入含表头行的表格文本')
    const table = lib.parseDelimited(text)
    if (table.rows.length === 0) throw new Error('表格没有数据行：只有表头或内容为空，无法分析')
    const { datasetId, dataset } = buildDataset({
      table,
      name: params.name,
      seed: text,
    })
    return importResultOf(datasetId, dataset)
  },
}
