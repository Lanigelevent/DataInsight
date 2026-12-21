/* DataInsight · 分组聚合（复用 DataInsight Web 参考的 aggregateBy：占比只在 sum+全正时给，负值置空）
 * 「每个数字说清出处」：share 的分母在 denominator 字段里写明，不靠猜。
 */
const lib = require('../lib/insight-lib.cjs')
const { mustDataset } = require('../lib/datasets')

module.exports = {
  method: 'insight_get_group_aggregate',
  displayName: '分组聚合',
  description:
    '按一个文本维度列对一个数值指标列做分组聚合（求和或平均），返回各组的值、样本量与占比。需要回答「哪个门店 / 哪个月 / 哪个品类加起来最多」这类分组问题时用。参数 datasetId 必填；参数 dimension 表示分组维度列名（须为文本列），必填；参数 metric 表示聚合指标列名（须为数值列），必填；参数 mode 表示聚合方式 sum 或 avg，缺省为 sum；参数 limit 表示返回组数上限，缺省 8、上限 50，超出的组折成「其他 N 项」一条。返回 {total, returned, denominator, items:[{label, value, count, share}]}：total 为真实组数（不计折叠），count 为该组参与统计的行数，share 的分母在 denominator 字段写明——sum 且各组的合计均非负时分母为该指标全体合计；**只要有一组的合计为负**（负值互相抵消、占比失去意义）或 avg 模式时 share 为 null（占合计无意义，不给错的数）。',
  keywords: ['分组聚合', '聚合', '分组', '占比'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
      dimension: {
        type: 'string',
        description: '作用: 分组维度列名（文本列）。缺省处理: 必填，无默认值。例值: 门店',
      },
      metric: {
        type: 'string',
        description: '作用: 聚合指标列名（数值列）。缺省处理: 必填，无默认值。例值: 销售额',
      },
      mode: {
        type: 'string',
        enum: ['sum', 'avg'],
        description: '作用: 聚合方式。缺省处理: 未传按 sum。',
      },
      limit: {
        type: 'number',
        description: '作用: 返回组数上限，超出折叠为「其他 N 项」。缺省处理: 未传按 8，上限 50。例值: 10',
      },
    },
    required: ['datasetId', 'dimension', 'metric'],
  },
  timeout: 15,
  execType: 'LOCAL',
  exec(params) {
    const dataset = mustDataset(params.datasetId)
    const dimIndex = dataset.columns.indexOf(params.dimension)
    if (dimIndex === -1) {
      throw new Error(`维度列不存在: ${params.dimension}（该数据集的列: ${dataset.columns.join('、')}）`)
    }
    if (dataset.columnTypes[dimIndex] !== 'text') {
      throw new Error(`维度列 "${params.dimension}" 被识别为数值列：分组维度请选文本列（ID/编号类列也不适合做维度）`)
    }
    const valueIndex = dataset.columns.indexOf(params.metric)
    if (valueIndex === -1) {
      throw new Error(`指标列不存在: ${params.metric}（该数据集的列: ${dataset.columns.join('、')}）`)
    }
    if (dataset.columnTypes[valueIndex] !== 'number') {
      throw new Error(`指标列 "${params.metric}" 被识别为文本列：聚合指标请选数值列`)
    }
    const mode = params.mode ?? 'sum'
    const topN = Math.min(50, Math.max(1, params.limit ?? 8))
    const items = lib.aggregateBy(dataset, dimIndex, valueIndex, mode, topN)
    // aggregateBy 会把 topN 之外的组折成一条「其他 N 项」；total 单独数真实组数
    const labels = new Set(dataset.rows.map((row) => (row[dimIndex] ?? '').trim() || '（空）'))
    return {
      dataset: params.datasetId,
      dimension: params.dimension,
      metric: params.metric,
      mode,
      denominator:
        mode === 'sum'
          ? 'share 分母 = 该指标全体合计；各组合计中只要有一组为负，share 一律置 null（负值互相抵消，占比失去意义）'
          : 'mode=avg：各组均值之和不构成整体，share 恒为 null',
      total: labels.size,
      returned: items.length,
      items: items.map((item) => ({
        label: item.label,
        value: item.value,
        count: item.count,
        share: Number.isFinite(item.share) ? item.share : null,
      })),
    }
  },
}
