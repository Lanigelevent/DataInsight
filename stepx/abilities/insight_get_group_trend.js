/* DataInsight · 分组月度走势（复用 DataInsight Web 参考的 groupTrend）
 * 「这个组是长期如此，还是某一段时间变差？」——全期合计答不了，处置方式完全不同：
 *   长期如此 → 是结构问题；某段变差 → 该去查那几个月发生了什么。
 *
 * 口径纪律（与 web/src/shared/lib/group-trend.ts 一致，单一事实源）：
 *   a) **基线是滚动 12 个日历月**，按月份字符串回推取数（不按数组位置）；
 *   b) 基线至少覆盖 6 个月才计算（覆盖太少时基线本身不可信）；
 *   c) **只报「低于」基线的一侧**，且连续 ≥3 期才算一段走弱——单期大幅偏离多半是季节性；
 *   d) 报告带行数（periods），让读的人自己判断数据够不够。
 */
const lib = require('../lib/insight-lib.cjs')
const { mustDataset } = require('../lib/datasets')

module.exports = {
  method: 'insight_get_group_trend',
  displayName: '趋势分析',
  description:
    '分组月度走势：把一个文本维度按月聚合，算出每组的滚动基线、最近一期的偏离，以及「连续走弱的一段」。需要回答「这个组是长期如此，还是某一段时间变差」这类分组 × 时间的问题时用（如「东店最近三个月是不是在变差」「家具是结构性问题还是某段行情」）。参数 datasetId 必填；参数 dimension 表示分组维度列名（须为文本列），必填；参数 metric 表示指标列名（须为数值列），必填；参数 dateColumn 表示日期列名（可选，缺省时自动识别能解析出月份的列）；参数 limit 表示返回组数上限，缺省 3、上限 50。返回 {total, returned, window, threshold, minRun, items:[{label, periods, lastMonth, lastValue, deviation, run}], caliber}：total 为真实组数、returned 为本次返回数；periods 为该组有数据的月份数；lastMonth/lastValue 为最近一期；deviation 为最近一期相对基线的偏离（负数=低于基线）；run 为连续走弱段 {start, end, months, direction, deviation}，没有达到连续期数门槛时该字段缺省。caliber 写明各字段口径。',
  keywords: ['走势', '月度走势', '趋势', '走弱', '连续走弱段', '变差', '长期', '趋势分析'],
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
        description: '作用: 指标列名（数值列）。缺省处理: 必填，无默认值。例值: 销售额',
      },
      dateColumn: {
        type: 'string',
        description:
          '作用: 日期列名（认 1900–2099 的 YYYY-MM / YYYY/MM/DD 与美式 M/D/YYYY；**19 世纪的年份不被识别**，会明确报错而不是给错值）。缺省处理: 未传时自动识别能解析出月份的列；识别不到时报错并提示显式指定。例值: 月份',
      },
      limit: {
        type: 'number',
        description: '作用: 返回组数上限（按最近一期体量排序）。缺省处理: 未传按 3，上限 50。例值: 5',
      },
    },
    required: ['datasetId', 'dimension', 'metric'],
  },
  timeout: 30,
  execType: 'LOCAL',
  exec(params) {
    const dataset = mustDataset(params.datasetId)
    const columns = dataset.columns.join('、')

    const dimIndex = dataset.columns.indexOf(params.dimension)
    if (dimIndex === -1) {
      throw new Error(`维度列不存在: ${params.dimension}（该数据集的列: ${columns}）`)
    }
    if (dataset.columnTypes[dimIndex] !== 'text') {
      throw new Error(`维度列 "${params.dimension}" 被识别为数值列：走势维度请选文本列`)
    }
    const valueIndex = dataset.columns.indexOf(params.metric)
    if (valueIndex === -1) {
      throw new Error(`指标列不存在: ${params.metric}（该数据集的列: ${columns}）`)
    }
    if (dataset.columnTypes[valueIndex] !== 'number') {
      throw new Error(`指标列 "${params.metric}" 被识别为文本列：走势指标请选数值列`)
    }

    // 日期列：显式指定优先；未指定则自动识别（认 YYYY-MM / YYYY/MM/DD / 美式 M/D/YYYY）
    let dateIndex
    let dateColumn
    if (params.dateColumn === undefined || params.dateColumn === null || params.dateColumn === '') {
      dateIndex = lib.findMonthIndex(dataset)
      if (dateIndex === -1) {
        throw new Error(
          `未能自动识别日期列（该数据集里没有能解析出月份的列）：请显式传 dateColumn（该数据集的列: ${columns}）`,
        )
      }
      dateColumn = dataset.columns[dateIndex]
    } else {
      dateIndex = dataset.columns.indexOf(params.dateColumn)
      if (dateIndex === -1) {
        throw new Error(`日期列不存在: ${params.dateColumn}（该数据集的列: ${columns}）`)
      }
      dateColumn = dataset.columns[dateIndex]
    }

    const limit = Math.min(50, Math.max(1, params.limit ?? lib.GROUP_TREND_LIMIT))
    const report = lib.groupTrend(dataset, dimIndex, valueIndex, dateIndex, limit)
    if (!report) {
      throw new Error(
        `走势结果为空：日期列 "${dateColumn}" 没有任何一行能解析出月份，或指标列 "${params.metric}" 没有可用的数字`,
      )
    }

    // 组数统计（报告只带回前 limit 个组，total 单独数真实组数）
    const groups = new Set()
    for (const row of dataset.rows) {
      const label = (row[dimIndex] ?? '').trim()
      if (label !== '') groups.add(label)
    }

    return {
      dataset: params.datasetId,
      dimension: dataset.columns[dimIndex],
      metric: dataset.columns[valueIndex],
      dateColumn,
      window: report.window,
      threshold: report.threshold,
      minRun: lib.MIN_RUN,
      total: groups.size,
      returned: report.points.length,
      items: report.points.map((point) => ({
        label: point.label,
        periods: point.periods,
        lastMonth: point.lastMonth ?? null,
        lastValue: point.lastValue ?? null,
        deviation: point.deviation ?? null,
        run: point.run
          ? {
              start: point.run.start,
              end: point.run.end,
              months: point.run.months,
              direction: point.run.direction,
              deviation: point.run.deviation,
            }
          : null,
      })),
      caliber:
        `基线 = 该组最近 ${report.window} 个日历月里有数据的月份的合计 ÷ 月数（至少覆盖 ${lib.MIN_BASELINE_MONTHS} 个月才计算，否则该期不给偏离）；` +
        `deviation = (最近一期 − 基线) ÷ |基线|，负数表示低于基线；` +
        `run = 连续偏离低于 −${report.threshold * 100}% 且连续 ≥${lib.MIN_RUN} 期的一段走弱（单期大幅偏离多半是季节性，故不报）；` +
        `只报低于基线的一侧（高于基线可能只是从低谷恢复）；periods 为该组有数据的月份数，月份不足时读的人自行判断`,
    }
  },
}
