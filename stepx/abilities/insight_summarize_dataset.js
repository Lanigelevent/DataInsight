/* DataInsight · 数据集概要（组合已有全量统计，给出一页式概览，便于直接写进报告）
 * 复用 lib.summarize（与 insight_get_column_profile 同源口径）与 dataset.fullStats。
 */
const lib = require('../lib/insight-lib.cjs')
const { mustDataset } = require('../lib/datasets')

module.exports = {
  method: 'insight_summarize_dataset',
  displayName: '数据概览',
  description:
    '给出数据集的一页式概要（概览/总览）：行数、列数、有效行数与单元格密度，以及每列的画像摘要（数值列含 count/缺失/最值/均值，文本列含 count/缺失/distinct）。需要在报告开头放一段「这份数据是什么」的总结时用。参数 datasetId 必填。返回 {name, dataset, rows, columns, validRows, density, columnSummaries:[{name, type, count, missing, distinct?, min?, max?, mean?}]}：name 为数据集名称，dataset 为回显的数据集编号（与入参 datasetId 同值），rows 为源文件行数，validRows 为有效行数，density 为有效单元格占比，columnSummaries 为每列画像（最多 50 列）。',
  keywords: ['概要', '概览', '总览', '数据集概要', '数据概览'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
    },
    required: ['datasetId'],
  },
  timeout: 15,
  execType: 'LOCAL',
  exec(params) {
    const dataset = mustDataset(params.datasetId)
    const items = lib.summarize(dataset).slice(0, 50).map((s) => {
      const o = { name: s.name, type: s.type, count: s.count, missing: s.missing }
      if (s.distinct !== undefined) o.distinct = s.distinct
      for (const k of ['min', 'max', 'mean', 'sum', 'median', 'p25', 'p75']) {
        if (s[k] !== undefined) o[k] = s[k]
      }
      return o
    })
    return {
      name: dataset.name,
      dataset: params.datasetId,
      rows: dataset.sourceRows,
      columns: dataset.columns.length,
      validRows: dataset.fullStats.validRows,
      density: dataset.fullStats.density,
      columnSummaries: items,
    }
  },
}
