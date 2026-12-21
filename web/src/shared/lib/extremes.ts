/* =============================================================================
 * 极值定位：把「Sales 最大 22638」还原成「哪个对象、哪一期、第几行」
 *
 * 为什么单独一层：`computeExtremes` 早就把定位算好了（值 + 行号 + 分组标签 +
 * 日期），但它只接进了 brief——也就是只有生成报告时模型才看得见。
 * **用户在 App 里看到的是异常检测卡那句「第 2698 行 22638 偏高 X IQR」**，
 * 不知道那一行是哪个月、哪个组。定位了却不给人看，等于没定位。
 *
 * 这一层只做一件事：**三级口径优先级**（与 buildDatasetBrief 同一套，
 * 两边必须一致，否则同一份数据在页面和报告里给出不同的极值行）：
 *
 *   a) 导入时算好的全量定位（fullStats.extremes）优先——源文件被截断时，
 *      只有它反映全部行；
 *   b) 未截断 → 现场算；
 *   c) **截断了又没有全量定位 → 返回 undefined，不显示**。
 *
 * 第三条是硬纪律：拿截断后剩下的行去定位，会指向一个不是真正极值的行，
 * 与列统计里的全量最大值直接矛盾。**自相矛盾比没有信息更糟**——
 * 用户看到「最大 22638」却在自己导入的表里找不到那一行，会以为 App 在编。
 * ========================================================================== */

import { computeExtremes, type Dataset, type ExtremePair } from './dataset'

export interface ResolvedExtremes {
  pairs: ExtremePair[]
  /** `full` = 导入时算好的全量定位；`live` = 现场算（未截断时等于全量） */
  source: 'full' | 'live'
  /** 定位统计基于多少行。截断过的数据要把它显示出来，否则读者以为是全部 */
  scopeRows: number
  /** 源文件行数（未提供时等于 scopeRows） */
  sourceRows: number
}

/**
 * 取极值定位。返回 undefined 的三情形：没有数值列可定位、
 * **截断了又没有全量定位**、宽表判定不成立且普通表一列都选不出来。
 */
export function resolveExtremes(
  dataset: Dataset,
  groupIndex: number,
  dateIndex: number,
): ResolvedExtremes | undefined {
  const full = dataset.fullStats

  // a) 全量定位优先。它是在截断**之前**对源文件全部行算的
  if (full?.extremes !== undefined && full.extremes.length > 0) {
    return {
      pairs: full.extremes,
      source: 'full',
      scopeRows: full.validRows,
      sourceRows: full.totalRows,
    }
  }

  // c) 没有全量定位兜底时，只有**未截断**的数据才能现场算。
  //    判据与 hasDistortedStats 同一个（sourceRows 存在且大于留下来的行数），
  //    不引入第二种截断判据——两种判据总有一天会对不上。
  const sourceRows = dataset.sourceRows
  if (sourceRows !== undefined && sourceRows > dataset.rows.length) return undefined

  // b) 现场算
  const pairs = computeExtremes(dataset, groupIndex, dateIndex)
  if (pairs.length === 0) return undefined
  return {
    pairs,
    source: 'live',
    scopeRows: dataset.rows.length,
    sourceRows: sourceRows ?? dataset.rows.length,
  }
}
