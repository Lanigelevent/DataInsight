/* DataInsight · 列画像（复用 DataInsight Web 参考的 summarizeColumn：count 是实际参与统计的样本数） */
const lib = require('../lib/insight-lib.cjs')
const { mustDataset } = require('../lib/datasets')

module.exports = {
  method: 'insight_get_column_profile',
  displayName: '列画像',
  description:
    '返回数据集某列或全部列的统计画像。写结论前需要知道某列的均值、样本量、最值或取值分布时用。参数 datasetId 表示数据集编号（insight_import_table 返回），必填；参数 column 表示列名，缺省时返回全部列的概要（最多 50 列，超出时必须逐列查询）。指定列时返回完整画像：数值列为 {count, missing, min, max, sum, mean, median, p25, p75}，count 是实际参与统计的样本数、missing 含空值与无法解析的脏值（口径已注明）；文本列为 {count, missing, distinct, topValues 前 5 高频值}。未指定列时返回 {total, returned, items:[{name, type, count, missing, distinct?}]}。',
  keywords: ['列画像', '画像', '均值', '样本量', '分位数'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
      column: {
        type: 'string',
        description: '作用: 要画像的列名（须与表头一致）。缺省处理: 未传时返回全部列概要。例值: 销售额',
      },
    },
    required: ['datasetId'],
  },
  timeout: 15,
  execType: 'LOCAL',
  exec(params) {
    const dataset = mustDataset(params.datasetId)
    if (params.column !== undefined) {
      const index = dataset.columns.indexOf(params.column)
      if (index === -1) {
        throw new Error(`列不存在: ${params.column}（该数据集的列: ${dataset.columns.join('、')}）`)
      }
      const stat = lib.summarizeColumn(dataset, index)
      return {
        dataset: params.datasetId,
        column: params.column,
        caliber: 'count 为实际参与统计的样本数；missing = 空值 + 无法解析的脏值',
        ...stat,
      }
    }
    const all = lib.summarize(dataset)
    const items = all.slice(0, 50).map((s) => ({
      name: s.name,
      type: s.type,
      count: s.count,
      missing: s.missing,
      ...(s.distinct !== undefined ? { distinct: s.distinct } : {}),
    }))
    return { dataset: params.datasetId, total: all.length, returned: items.length, items }
  },
}
