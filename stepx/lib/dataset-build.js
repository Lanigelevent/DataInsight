/* DataInsight · 数据集装配的唯一一条路（两条导入能力共用）
 *
 * insight_import_table（粘贴文本）与 insight_import_file（文件）最终必须落到**同一种形状**：
 * 下游的分析能力只认 columns / rows / columnTypes / fullStats，不该知道数据是从哪进来的。
 * 因此"算编号 + 存 + 全量统计 + 返回摘要"只在这里写一次。
 */
const crypto = require('node:crypto')
const lib = require('./insight-lib.cjs')
const { datasets } = require('./datasets')

/**
 * @param {object} input
 * @param {object} input.table  解析结果（columns/rows/columnTypes/totalRows/truncated/delimiter）
 * @param {string} [input.name] 数据集名称
 * @param {string|Buffer} input.seed 编号种子：粘贴导入选文本，文件导入选文件字节 + 选中项
 * @param {object} [input.source] 来源描述（只放格式/文件名/工作表/编码，不放路径）
 */
function buildDataset({ table, name, seed, source }) {
  const datasetId = `ds_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 12)}`
  const dataset = {
    name: name || '未命名数据',
    importedAt: Date.now(),
    columns: table.columns,
    rows: table.rows,
    columnTypes: table.columnTypes,
    delimiter: table.delimiter,
    truncated: !!table.truncated,
    sourceRows: table.totalRows ?? table.rows.length,
  }
  if (source) dataset.source = source
  /* 全量统计在导入时一次算好固化：后续分析都以 fullStats 为准，
   * 避免截断后的行给出「失真的全量结论」。 */
  dataset.fullStats = lib.computeFullStats(dataset)
  datasets.set(datasetId, dataset)
  return { datasetId, dataset }
}

/** 导入能力的统一返回形状（两个导入能力逐字一致，客户端不用分支）。 */
function importResultOf(datasetId, dataset) {
  return {
    datasetId,
    name: dataset.name,
    rows: dataset.sourceRows,
    columns: dataset.columns.length,
    columnList: dataset.columns.slice(0, 50).map((column, i) => ({
      name: column,
      type: (dataset.columnTypes && dataset.columnTypes[i]) || 'text',
    })),
    columnListTruncated: dataset.columns.length > 50,
    truncated: !!dataset.truncated,
    validRows: dataset.fullStats.validRows,
    density: dataset.fullStats.density,
  }
}

module.exports = { buildDataset, importResultOf }
