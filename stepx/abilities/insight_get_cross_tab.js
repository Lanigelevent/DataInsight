/* DataInsight · 维度交叉 + 行均（复用 DataInsight Web 参考的 crossTabulateWithYield）
 * 「哪个格子大」和「哪个格子每一行更值钱」不是同一件事：
 *   两个维度各自分组只能讲单维度的结论，交叉之后才能看出这两个答案
 *   是不是同一批格子。是同一批 → 没有分化；不是 → 那句对比本身就是结论。
 *
 * 口径纪律（与 web/src/shared/lib/cross-tab.ts 一致，单一事实源）：
 *   a) 行均 = 该格合计 ÷ 该格行数。**不是订单数、不是客户数**——一行是什么由数据决定。
 *   b) 行数太少的格子不参与「行均最高」评选（门槛见 caliber），但**仍然列在 items 里**，
 *      不隐瞒存在；一个只有 1 行的格子，它的行均等于它的合计，那是噪声不是洞察。
 *   c) 指标列解析不出数字的行不参与统计，差额由 rows / datasetRows 说清，不静默丢。
 */
const lib = require('../lib/insight-lib.cjs')
const { mustDataset } = require('../lib/datasets')

/* 把 web 侧 cell 结构翻成对外更自解释的字段名（a/b → dimensionValue/secondDimensionValue） */
function toItem(cell) {
  return {
    dimensionValue: cell.a,
    secondDimensionValue: cell.b,
    value: cell.value,
    count: cell.count,
    yield: cell.yield,
  }
}

module.exports = {
  method: 'insight_get_cross_tab',
  displayName: '交叉分析',
  description:
    '维度交叉 + 行均：把两个文本维度交叉成格子，算出每格的合计、行数与行均，并分别指出「行数最多的格子」与「行均最高的格子」是不是同一批格子。需要回答「哪个区域卖得多」和「哪个区域卖得好」是否指向同一批格子这类问题时用。参数 datasetId 必填；参数 dimension 表示主维度列名（须为文本列，且不是 ID/编号类列），必填；参数 metric 表示指标列名（须为数值列），必填；参数 secondDimension 表示第二个维度列名（须为文本列，且与 dimension、metric 均不同），可选，缺省时自动挑一个基数合适的文本列；参数 limit 表示返回格子数上限，缺省 6、上限 50，超出的格子不列出。返回 {total, returned, items:[{dimensionValue, secondDimensionValue, value, count, yield}], baseline, busiest, bestYield, rows, datasetRows, caliber}：total 为真实格子数、returned 为本次返回数；yield 为行均（该格合计 ÷ 该格行数，不是订单数、不是客户数）；baseline 为全体行均；busiest 为行数最多的格子；bestYield 为行均最高的格子，行数不足门槛的格子不参与评选（此时为 null）；rows 为参与统计的行数、datasetRows 为数据集总行数，两者差额即指标缺失或非数字的行；caliber 字段写明各字段口径。',
  keywords: ['交叉', '维度交叉', '交叉表', '行均', '交叉分析'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
      dimension: {
        type: 'string',
        description:
          '作用: 主维度列名（文本列，非 ID/编号类列）。**年份请写成「1882年」这样的文本**——纯数字年份（1882）会被推断成数值列，数值列不能做维度。缺省处理: 必填，无默认值。例值: 区域',
      },
      metric: {
        type: 'string',
        description: '作用: 指标列名（数值列）。缺省处理: 必填，无默认值。例值: 销售额',
      },
      secondDimension: {
        type: 'string',
        description:
          '作用: 第二个维度列名（文本列，须与 dimension、metric 均不同）。缺省处理: 未传则自动挑一个基数合适的文本列（不含 ID/编号类列）；挑不到时报错并提示显式传参。例值: 品类',
      },
      limit: {
        type: 'number',
        description: '作用: 返回格子数上限，按行数降序取前 N 个格子。缺省处理: 未传按 6，上限 50。例值: 10',
      },
    },
    required: ['datasetId', 'dimension', 'metric'],
  },
  timeout: 15,
  execType: 'LOCAL',
  exec(params) {
    const dataset = mustDataset(params.datasetId)
    const columns = dataset.columns.join('、')

    const dimIndex = dataset.columns.indexOf(params.dimension)
    if (dimIndex === -1) {
      throw new Error(`维度列不存在: ${params.dimension}（该数据集的列: ${columns}）`)
    }
    if (dataset.columnTypes[dimIndex] !== 'text') {
      throw new Error(`维度列 "${params.dimension}" 被识别为数值列：交叉维度请选文本列`)
    }
    if (lib.looksLikeIdColumn(params.dimension)) {
      throw new Error(
        `维度列 "${params.dimension}" 疑似 ID/编号类列：每行一个唯一值，交叉后每格只有一行，行均等于合计，没有意义`,
      )
    }

    const valueIndex = dataset.columns.indexOf(params.metric)
    if (valueIndex === -1) {
      throw new Error(`指标列不存在: ${params.metric}（该数据集的列: ${columns}）`)
    }
    if (dataset.columnTypes[valueIndex] !== 'number') {
      throw new Error(`指标列 "${params.metric}" 被识别为文本列：交叉指标请选数值列`)
    }
    if (valueIndex === dimIndex) {
      throw new Error(`指标列 "${params.metric}" 与维度列相同：交叉需要两个维度加一个指标，三者不能是同一列`)
    }

    // 第二维度：显式指定优先；未指定则自动挑一个基数合适的文本列
    let secondIndex
    if (params.secondDimension === undefined || params.secondDimension === null || params.secondDimension === '') {
      secondIndex = lib.pickSecondDimension(dataset, dimIndex)
      if (secondIndex === -1) {
        throw new Error(
          `未能自动选出第二个维度列（需要另一个基数合适的文本列）：请显式传 secondDimension（该数据集的列: ${columns}）`,
        )
      }
    } else {
      secondIndex = dataset.columns.indexOf(params.secondDimension)
      if (secondIndex === -1) {
        throw new Error(`第二维度列不存在: ${params.secondDimension}（该数据集的列: ${columns}）`)
      }
      if (dataset.columnTypes[secondIndex] !== 'text') {
        throw new Error(`第二维度列 "${params.secondDimension}" 被识别为数值列：交叉维度请选文本列`)
      }
      if (lib.looksLikeIdColumn(params.secondDimension)) {
        throw new Error(
          `第二维度列 "${params.secondDimension}" 疑似 ID/编号类列：每行一个唯一值，交叉后每格只有一行，行均等于合计，没有意义`,
        )
      }
      if (secondIndex === dimIndex) {
        throw new Error(`第二维度列 "${params.secondDimension}" 与主维度列相同：交叉需要两个不同的维度`)
      }
      if (secondIndex === valueIndex) {
        throw new Error(
          `第二维度列 "${params.secondDimension}" 与指标列相同：交叉需要两个维度加一个指标，三者不能是同一列`,
        )
      }
    }

    const limit = Math.min(50, Math.max(1, params.limit ?? lib.CROSS_TOP_N))
    /* topN 传满：cells 先取全量再由本能力按 limit 截断，
     * 这样 total（真实格子数）与 items（本次返回数）不会因截断而对不上，
     * 而 busiest / bestYield 的评选口径仍与 web 参考实现完全一致。 */
    const report = lib.crossTabulateWithYield(dataset, dimIndex, secondIndex, valueIndex, Number.MAX_SAFE_INTEGER)
    if (!report) {
      throw new Error(
        `交叉结果为空：指标列 "${params.metric}" 没有任何一行能解析为数字（rows=${dataset.rows.length}）`,
      )
    }

    const allCells = report.cells
    return {
      dataset: params.datasetId,
      dimension: dataset.columns[dimIndex],
      secondDimension: dataset.columns[secondIndex],
      metric: dataset.columns[valueIndex],
      total: allCells.length,
      returned: Math.min(limit, allCells.length),
      items: allCells.slice(0, limit).map(toItem),
      baseline: report.baseline,
      busiest: report.busiest ? toItem(report.busiest) : null,
      bestYield: report.bestYield ? toItem(report.bestYield) : null,
      rows: report.rows,
      datasetRows: dataset.rows.length,
      caliber:
        `yield = 该格合计 ÷ 该格行数（行数，非订单数/客户数）；行数少于 ${lib.MIN_ROWS_FOR_YIELD} 的格子不参与「行均最高」评选（bestYield 为 null 时说明无格子达到门槛），但仍列在 items 中；` +
        `baseline = 参与统计行的合计 ÷ 参与统计行数；rows = 指标可解析为数字的行数，datasetRows = 数据集总行数，差额为指标缺失或非数字的行；` +
        `items 按行数降序，最多返回 limit 个格子（total 为真实格子数，超出部分不列出）`,
    }
  },
}
