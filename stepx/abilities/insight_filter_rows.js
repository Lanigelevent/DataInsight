/* DataInsight · 按条件筛选行（取子集）
 * 补的是"取子集"这一层：宿主此前只能对**整表**做画像/聚合/交叉，
 * 想看"某个条件下的那些行"（只看 1883 年、只看某城市、只看销售额 ≥ 某值），
 * 调用方只能自己在外面预处理 —— 这条能力把"筛"收进平台里。
 *
 * 口径纪律：
 *   a) **row 是原始行号**（从 1 起，与 insight_list_rows 一致）——筛选结果能直接回查、不会"失联"；
 *   b) 数值比较走 web 的 parseNumber 口径（容忍 % 后缀、千分位空格），与统计口径一致；
 *   c) 空值（空串/缺失）只匹配 empty/notEmpty；参与数值比较时**不匹配也不报错**（不静默当 0）；
 *   d) 文本比较按 trim 后**大小写不敏感**的精确匹配 / 包含匹配；
 *   e) 多个条件是 **AND**；条件写错要报可读错误，不静默返回空集。
 */
const lib = require('../lib/insight-lib.cjs')
const { mustDataset, columnListOf } = require('../lib/datasets')

const OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'in', 'notEmpty', 'empty']
const NUMERIC_OPS = ['gt', 'gte', 'lt', 'lte']
const MAX_FILTERS = 10

function isBlank(v) {
  return v === undefined || v === null || String(v).trim() === ''
}

function textOf(v) {
  return isBlank(v) ? '' : String(v).trim()
}

module.exports = {
  method: 'insight_filter_rows',
  displayName: '数据行筛选',
  description:
    '按条件筛选数据集的行，返回满足全部条件的子集（可用于「只看某些行」再喂给画像/聚合）。需要把数据收窄到某个范围时用（如「只看 1883 年的行」「只看销售额 ≥ 1000 的行」「只看某城市的行」）。参数 datasetId 必填；参数 filters 表示条件数组（最多 10 个，之间是 AND 关系），每个条件含 column（列名）、op（运算符）、value（比较值）：op 可取 eq / ne（等于/不等于）、gt / gte / lt / lte（数值比较）、contains / notContains（文本包含/不包含）、in（值在列表里，value 用逗号分隔）、empty / notEmpty（为空/非空）；参数 limit 表示返回行数上限，缺省 50、上限 200。返回 {total, matched, returned, filters, columnList, items:[{row, cells}]}：total 为数据集总行数，matched 为满足条件的行数（真实总数，不受 limit 影响），returned 为本次返回行数，items 里的 row 是**原始行号**（从 1 起，与 insight_list_rows 一致，便于回查），cells 为该行各列的原始文本值，columnList 为各列的列名与推断类型（[{name,type}]，type 取 number/text），**与 cells 同长同序**——拿到筛选结果的人不必再另查一次才能说出每一格是哪一列。口径见 caliber 字段。',
  keywords: ['筛选', '过滤', '取子集', '条件', '只看', '数据行筛选'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
      filters: {
        type: 'array',
        description:
          '作用: 条件数组（最多 10 个，AND 关系）。每项形如 {column, op, value}；op 取 eq/ne/gt/gte/lt/lte/contains/notContains/in/empty/notEmpty；in 的 value 用逗号分隔多个值。缺省处理: 未传或传空数组 = 不筛选（返回全表的前 N 行）。例值: [{"column":"销售额","op":"gte","value":1000}]',
      },
      limit: {
        type: 'number',
        description: '作用: 返回行数上限（matched 仍是真实总数）。缺省处理: 未传按 50，上限 200。例值: 100',
      },
    },
    required: ['datasetId'],
  },
  timeout: 15,
  execType: 'LOCAL',
  exec(params) {
    const dataset = mustDataset(params.datasetId)
    const columns = dataset.columns.join('、')
    const filters = Array.isArray(params.filters) ? params.filters : []
    if (filters.length > MAX_FILTERS) {
      throw new Error(`条件过多：最多 ${MAX_FILTERS} 个（实际 ${filters.length} 个）`)
    }

    // 条件预解析：列存在性、运算符合法性、比较值形态 —— 写错要报可读错误，不静默返回空集
    const parsed = filters.map((f, i) => {
      const where = `第 ${i + 1} 个条件`
      if (!f || typeof f !== 'object') throw new Error(`${where}格式错误：应为 {column, op, value}`)
      if (typeof f.column !== 'string' || !f.column.trim()) throw new Error(`${where}缺少 column（列名）`)
      const index = dataset.columns.indexOf(f.column)
      if (index === -1) throw new Error(`${where}的列不存在: ${f.column}（该数据集的列: ${columns}）`)
      const op = typeof f.op === 'string' ? f.op.trim() : ''
      if (!OPS.includes(op)) {
        throw new Error(`${where}的运算符不合法: ${op || '（空）'}（可用: ${OPS.join(' / ')}）`)
      }
      const needsValue = !['empty', 'notEmpty'].includes(op)
      if (needsValue && (f.value === undefined || f.value === null || f.value === '')) {
        throw new Error(`${where}缺少 value（比较值）`)
      }
      let values = null
      if (op === 'in') {
        values = String(f.value)
          .split(',')
          .map((v) => v.trim())
          .filter((v) => v !== '')
        if (values.length === 0) throw new Error(`${where}的 value 为空（in 至少要一个值，用逗号分隔）`)
      }
      return { index, column: f.column, op, value: f.value, values, where }
    })

    const limit = Math.min(200, Math.max(1, params.limit ?? 50))

    const matchOne = (row, cond) => {
      const raw = row[cond.index]
      const text = textOf(raw)
      const number = lib.parseNumber(text === '' ? '' : text)
      switch (cond.op) {
        case 'empty':
          return text === ''
        case 'notEmpty':
          return text !== ''
        case 'eq':
          return text.toLowerCase() === textOf(cond.value).toLowerCase()
        case 'ne':
          return text.toLowerCase() !== textOf(cond.value).toLowerCase()
        case 'contains':
          return text.toLowerCase().includes(textOf(cond.value).toLowerCase())
        case 'notContains':
          return !text.toLowerCase().includes(textOf(cond.value).toLowerCase())
        case 'in':
          return cond.values.some((v) => v.toLowerCase() === text.toLowerCase())
        case 'gt':
        case 'gte':
        case 'lt':
        case 'lte': {
          // 空值不参与数值比较（不当作 0，也不报错）
          if (text === '' || number === undefined) return false
          const target = lib.parseNumber(textOf(cond.value))
          if (target === undefined) {
            throw new Error(`${cond.where}的 value 不是可比较的数字: ${cond.value}（${cond.op} 需要数值）`)
          }
          if (cond.op === 'gt') return number > target
          if (cond.op === 'gte') return number >= target
          if (cond.op === 'lt') return number < target
          return number <= target
        }
        default:
          return false
      }
    }

    const matchedRows = []
    let matched = 0
    dataset.rows.forEach((row, i) => {
      let ok = true
      for (const cond of parsed) {
        if (!matchOne(row, cond)) {
          ok = false
          break
        }
      }
      if (!ok) return
      matched += 1
      if (matchedRows.length < limit) matchedRows.push({ row: i + 1, cells: row })
    })

    return {
      dataset: params.datasetId,
      total: dataset.rows.length,
      matched,
      returned: matchedRows.length,
      limit,
      filters: parsed.map((c) => ({ column: c.column, op: c.op, value: c.value ?? null })),
      columnList: columnListOf(dataset),
      items: matchedRows,
      caliber:
        '多个条件是 AND 关系；row 为**原始行号**（从 1 起，与 insight_list_rows 一致，便于回查）；' +
        '数值比较走 parseNumber 口径（容忍 % 后缀与千分位空格），空值不参与数值比较（不当作 0）；' +
        '文本比较按 trim 后大小写不敏感的精确/包含匹配；matched 是真实命中总数，returned 受 limit 上限约束',
    }
  },
}
