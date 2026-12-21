/* DataInsight · 行级溯源（分页返回原始行；row 即数据行号，报告结论可追到这里） */
const { mustDataset, columnListOf } = require('../lib/datasets')

module.exports = {
  method: 'insight_list_rows',
  displayName: '数据行浏览',
  description:
    '分页返回数据集的原始数据行（行级溯源），用于核对统计结论或引用具体记录。需要「某个结论对应哪条原始数据」时用：极值、分组差异等分析结果都可以用本能力回查到行。参数 datasetId 必填；参数 offset 表示起始偏移，缺省为 0；参数 limit 表示单页行数，缺省 10、上限 50（大结果必须分页，不允许一次全量枚举）。返回 {total, returned, offset, columnList, items:[{row, cells}]}：row 为数据行号（从 1 起，不含表头行），cells 为该行各列的原始文本值，columnList 为各列的列名与推断类型（[{name,type}]，type 取 number/text）。**columnList 与 cells 同长同序**——拿到行的人不必再另查一次才能说出每一格是哪一列。',
  keywords: ['溯源', '行级溯源', '原始行', '回查', '数据行浏览'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
      offset: {
        type: 'number',
        description: '作用: 起始偏移。缺省处理: 未传按 0。例值: 50',
      },
      limit: {
        type: 'number',
        description: '作用: 单页行数。缺省处理: 未传按 10，上限 50。例值: 20',
      },
    },
    required: ['datasetId'],
  },
  timeout: 15,
  execType: 'LOCAL',
  exec(params) {
    const dataset = mustDataset(params.datasetId)
    const offset = Math.max(0, params.offset ?? 0)
    const limit = Math.min(50, Math.max(1, params.limit ?? 10))
    const items = []
    for (let i = 0; i < limit && offset + i < dataset.rows.length; i++) {
      items.push({ row: offset + i + 1, cells: dataset.rows[offset + i] })
    }
    return {
      dataset: params.datasetId,
      total: dataset.rows.length,
      returned: items.length,
      offset,
      columnList: columnListOf(dataset),
      rowNumberNote: 'row 为数据行号（从 1 起，不含表头行）',
      items,
    }
  },
}
