/* =============================================================================
 * 异常归因链：把「这个月变了」一路追到「是量变了还是价变了」
 *
 * 为什么单独一个模块：anomaly-scan 已经能说「3 月销售额降了 18.7%，
 * 主要来自华东（占 91%）」——但那只有**两层**。用户接下来一定想问：
 * 华东内部是哪个品类拖的？那个品类是**卖得少了**还是**卖便宜了**？
 * 这两个问题的答案指向完全不同的动作（前者查流量 / 查订单量，
 * 后者查折扣 / 查产品结构），而本工程此前一层都答不了。
 *
 * 这正是行业里 Data Agent 与人工分析的分界：单点异常是"看到了"，
 * 归因链才是"想过了"。FineBI DORA 的「证据链溯源」、Tableau Pulse 的
 * 「主要由上海、杭州贡献」都停在前两层；本模块补的是第三层与第四层。
 *
 * 链条四环（每环都可复核，见 detail 字段）：
 *   ① 指标层   哪一期、什么指标、变了多少
 *   ② 维度层   哪个维度值贡献最大（占变化的百分比）
 *   ③ 子维度层 那个维度值内部，哪个子维度贡献最大
 *   ④ 量价层   **笔数效应 vs 笔均效应**——见下方分解公式
 *
 * 量价分解为什么是精确的（无残差）：
 *   合计 = 笔数 × 笔均，于是
 *     Δ合计 = Δ笔数 × 笔均前 + 笔数后 × Δ笔均
 * 展开验证：(c₂−c₁)·m₁ + c₂·(m₂−m₁) = c₂m₂ − c₁m₁ = 合计₂ − 合计₁ ✓
 * 用**对数分解**会留下一个交叉残差项（ln(c₂/c₁)·ln(m₂/m₁)），
 * 那个残差没有业务含义、也没法向用户解释，所以不用它。
 * ========================================================================== */

import type { Dataset } from './dataset'
import { parseNumber } from './csv'
import { looksLikeIdColumn, summarize } from './dataset'

/** 链条的一环 */
export interface ChainLink {
  kind: 'metric' | 'dimension' | 'subdimension' | 'decompose'
  /** 这一环的标题：维度值是「华东」，量价层是「笔数」/「笔均」 */
  label: string
  /** 这一环的变化量（对合计的贡献，带符号） */
  delta: number
  /** 占起点总变化的比例（0–1；起点那环是 1） */
  share: number
  /** 这一环的算式，写到读者能复核 */
  detail: string
  /** 支撑这一环的原始行号（数据行，从 1 计；最多几条） */
  evidenceRows: number[]
}

export interface AttributionChain {
  /** 起点：被解释的那个时序突变 */
  root: {
    period: string
    previous: string
    metric: string
    before: number
    after: number
    change: number
  }
  links: ChainLink[]
  /** 量价结论：变化主要来自笔数还是笔均 */
  verdict: 'volume' | 'price' | 'both' | 'unknown'
  /** 结论的人话。**只说数据能支撑的那半句**，不做业务归因 */
  verdictText: string
}

/** 明细行最多带几条（链上每一环都给，太多会淹没正文） */
const EVIDENCE_LIMIT = 3
interface MonthBucket {
  month: string
  total: number
  count: number
  byGroup: Map<string, number>
  rows: number[]
}

function monthOf(raw: string): string | undefined {
  const text = raw.trim()
  if (text === '') return undefined
  const iso = /^((?:19|20)\d{2})[-/.年](\d{1,2})/.exec(text)
  if (iso) {
    const mon = Number(iso[2])
    if (mon >= 1 && mon <= 12) return `${iso[1]}-${String(mon).padStart(2, '0')}`
  }
  const us = /^(\d{1,2})[-/](\d{1,2})[-/]((?:19|20)\d{2})/.exec(text)
  if (us) {
    const mon = Number(us[1])
    if (mon >= 1 && mon <= 12) return `${us[3]}-${String(mon).padStart(2, '0')}`
  }
  return undefined
}

const round2 = (value: number): number => Math.round(value * 100) / 100
const fmt = (value: number): string =>
  Number.isFinite(value) ? round2(value).toLocaleString('zh-CN') : '—'

/** 月度序列 + 分组分解。一次遍历 */
function buckets(
  dataset: Dataset,
  dateIndex: number,
  valueIndex: number,
  groupIndex: number,
): MonthBucket[] {
  const map = new Map<string, MonthBucket>()
  for (let r = 0; r < dataset.rows.length; r += 1) {
    const row = dataset.rows[r]
    const month = monthOf(row[dateIndex] ?? '')
    if (month === undefined) continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const bucket = map.get(month) ?? {
      month,
      total: 0,
      count: 0,
      byGroup: new Map<string, number>(),
      rows: [] as number[],
    }
    bucket.total += value
    bucket.count += 1
    if (groupIndex >= 0 && groupIndex !== dateIndex) {
      const group = (row[groupIndex] ?? '').trim()
      if (group !== '') bucket.byGroup.set(group, (bucket.byGroup.get(group) ?? 0) + value)
    }
    if (bucket.rows.length < EVIDENCE_LIMIT) bucket.rows.push(r + 1)
    map.set(month, bucket)
  }
  return [...map.values()]
    .sort((a, b) => (a.month < b.month ? -1 : 1))
    .map((bucket) => ({
      ...bucket,
      total: round2(bucket.total),
      byGroup: new Map([...bucket.byGroup].map(([label, value]) => [label, round2(value)])),
    }))
}

/** 组内笔数（用于量价分解）：某一期某一维度值占了几行 */
function countOf(
  dataset: Dataset,
  dateIndex: number,
  groupIndex: number,
  group: string,
  month: string,
): number {
  let count = 0
  for (let r = 0; r < dataset.rows.length; r += 1) {
    if (monthOf(dataset.rows[r][dateIndex] ?? '') !== month) continue
    if ((dataset.rows[r][groupIndex] ?? '').trim() !== group) continue
    count += 1
  }
  return count
}

/**
 * 为一个时序突变构建归因链。
 *
 * `preferredGroup` 是分组维度列下标（brief / 卡片用的那个）；`preferredSub`
 * 是子维度列下标。都不传时用启发式选（第一个基数 2–24 的非 ID 文本列）。
 *
 * 返回 undefined 的三种情况（调用方要能处理）：
 *   - 找不到那个月（period 不在数据里）
 *   - 没有日期列或数值列
 *   - 起点两期里有一期不存在（缺月时算不出环比）
 */
export function buildAttributionChain(
  dataset: Dataset,
  period: string,
  preferredGroup?: number,
  preferredSub?: number,
): AttributionChain | undefined {
  const dateIndex = dataset.columns.findIndex((_name, index) => {
    if (dataset.columnTypes[index] !== 'text') return false
    return dataset.rows.some((row) => monthOf(row[index] ?? '') !== undefined)
  })
  const stats = summarize(dataset)
  const numericIndex = dataset.columns.findIndex((name) => {
    if (dataset.columnTypes[name === '' ? 0 : dataset.columns.indexOf(name)] !== 'number') return false
    return !looksLikeIdColumn(name)
  })
  if (dateIndex < 0 || numericIndex < 0) return undefined

  const groupIndex = pickDimension(dataset, preferredGroup, dateIndex, stats, [dateIndex, numericIndex])
  const subIndex = pickDimension(dataset, preferredSub, dateIndex, stats, [dateIndex, numericIndex, groupIndex])

  const metric = dataset.columns[numericIndex]
  const series = buckets(dataset, dateIndex, numericIndex, groupIndex)
  // 全量口径到了就整体替换（见 anomaly-scan 同处注释）：`monthlyByGroup` 是
  // 导入时在**截断之前**算的。不替换的后果是——大数据集上算出的"华东贡献了
  // 这次变化"其实是"前 1 万行里华东贡献的变化"，而它会作为结论进报告。
  const full = dataset.fullStats?.monthlyByGroup
  const seriesUsed =
    full !== undefined && full.metric === metric && full.points.length >= 4
      ? full.points.map((point) => ({
          month: point.label,
          total: round2(point.cells.reduce((a, b) => a + b, 0)),
          count: point.count,
          byGroup: new Map(full.groups.map((label, i) => [label, point.cells[i]])),
          rows: [] as number[],
        }))
      : series
  const current = seriesUsed.find((bucket) => bucket.month === period)
  const index = seriesUsed.findIndex((bucket) => bucket.month === period)
  if (current === undefined || index <= 0) return undefined
  const previous = seriesUsed[index - 1]
  const totalDelta = round2(current.total - previous.total)
  const change = previous.total === 0 ? Number.NaN : totalDelta / Math.abs(previous.total)

  const links: ChainLink[] = [
    {
      kind: 'metric',
      label: metric,
      delta: totalDelta,
      share: 1,
      detail:
        `${period}「${metric}」合计 ${fmt(current.total)}，相对 ${previous.month} 的 ` +
        `${fmt(previous.total)} 变化 ${fmt(totalDelta)}` +
        `${Number.isFinite(change) ? `（${(change * 100).toFixed(1)}%）` : ''}`,
      evidenceRows: current.rows,
    },
  ]

  /* ---- ② 维度层：哪个维度值贡献了这次变化 ---- */
  let focusGroup: string | undefined
  let groupDelta = 0
  if (groupIndex >= 0) {
    const labels = new Set([...previous.byGroup.keys(), ...current.byGroup.keys()])
    const deltas = [...labels]
      .map((label) => ({
        label,
        delta: round2((current.byGroup.get(label) ?? 0) - (previous.byGroup.get(label) ?? 0)),
      }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    const top = deltas[0]
    if (top !== undefined && Math.abs(top.delta) > 0) {
      focusGroup = top.label
      groupDelta = top.delta
      links.push({
        kind: 'dimension',
        label: top.label,
        delta: top.delta,
        share: totalDelta === 0 ? 0 : top.delta / totalDelta,
        detail:
          `「${dataset.columns[groupIndex]}」中「${top.label}」变化 ${fmt(top.delta)}` +
          `（${fmt(previous.byGroup.get(top.label) ?? 0)} → ${fmt(current.byGroup.get(top.label) ?? 0)}）`,
        evidenceRows: current.rows,
      })
    }
  }

  /* ---- ③ 子维度层：焦点组内部谁贡献的 ---- */
  if (focusGroup !== undefined && subIndex >= 0) {
    // 焦点组内按子维度再聚合一遍（只看焦点组那些行）
    const subPrev = subAggregate(dataset, dateIndex, numericIndex, groupIndex, focusGroup, subIndex, previous.month)
    const subCur = subAggregate(dataset, dateIndex, numericIndex, groupIndex, focusGroup, subIndex, period)
    const labels = new Set([...subPrev.keys(), ...subCur.keys()])
    const deltas = [...labels]
      .map((label) => ({ label, delta: round2((subCur.get(label) ?? 0) - (subPrev.get(label) ?? 0)) }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    const top = deltas[0]
    if (top !== undefined && Math.abs(top.delta) > 0) {
      links.push({
        kind: 'subdimension',
        label: top.label,
        delta: top.delta,
        share: groupDelta === 0 ? 0 : top.delta / groupDelta,
        detail:
          `「${focusGroup}」内部按「${dataset.columns[subIndex]}」看，「${top.label}」变化 ` +
          `${fmt(top.delta)}（${fmt(subPrev.get(top.label) ?? 0)} → ${fmt(subCur.get(top.label) ?? 0)}）`,
        evidenceRows: [],
      })
    }
  }

  /* ---- ④ 量价层：笔数效应 vs 笔均效应 ---- */
  let verdict: AttributionChain['verdict'] = 'unknown'
  let verdictText = '这份数据无法区分「笔数」与「笔均」的变化——没有分组维度或行数不足。'
  if (focusGroup !== undefined && groupIndex >= 0) {
    const countBefore = countOf(dataset, dateIndex, groupIndex, focusGroup, previous.month)
    const countAfter = countOf(dataset, dateIndex, groupIndex, focusGroup, period)
    if (countBefore > 0 && countAfter > 0) {
      const totalBefore = previous.byGroup.get(focusGroup) ?? 0
      const totalAfter = current.byGroup.get(focusGroup) ?? 0
      const meanBefore = totalBefore / countBefore
      const meanAfter = totalAfter / countAfter
      // 精确分解：Δ合计 = Δ笔数 × 笔均前 + 笔数后 × Δ笔均
      const volumeEffect = round2((countAfter - countBefore) * meanBefore)
      const priceEffect = round2(countAfter * (meanAfter - meanBefore))
      links.push({
        kind: 'decompose',
        label: '笔数',
        delta: volumeEffect,
        share: totalDelta === 0 ? 0 : volumeEffect / totalDelta,
        detail:
          `笔数效应 ${fmt(volumeEffect)}（笔数 ${countBefore} → ${countAfter}，按前一期笔均 ` +
          `${fmt(meanBefore)} 折算）`,
        evidenceRows: [],
      })
      links.push({
        kind: 'decompose',
        label: '笔均',
        delta: priceEffect,
        share: totalDelta === 0 ? 0 : priceEffect / totalDelta,
        detail:
          `笔均效应 ${fmt(priceEffect)}（笔均 ${fmt(meanBefore)} → ${fmt(meanAfter)}，按当期笔数 ` +
          `${countAfter} 折算）`,
        evidenceRows: [],
      })
      const total = Math.abs(volumeEffect) + Math.abs(priceEffect)
      // **只有两项都为 0 才是 unknown**。
      // 曾经写过"两项互相抵消 → unknown"，那是死代码：两项之和恒等于该组
      // 合计变化，若它俩互相抵消则该组 delta = 0，而 delta = 0 的组在维度层
      // 按 |delta| 排序时根本选不中当焦点（实测就是这么发现的——
      // 构造"华东笔数腰斩、笔均翻倍"的用例时焦点组选不中，链条只剩指标环）。
      // 两项非零、方向相反时正确的结论是 **both**（量价都在动，互相部分抵消），
      // 不是"分不出"——那时占比判据会给 0.5，正落在 both 区间里。
      if (total === 0) {
        verdict = 'unknown'
        verdictText = `「${focusGroup}」的合计与笔数、笔均都没有变化。`
      } else {
        const volumeShare = Math.abs(volumeEffect) / total
        // 判据用占比而不是符号相消：+10000 笔数量与 −1000 笔均相加仍是 +9000，
        // 只看净变化会把"量增价减"描述成"增长"；占比 91% 才说得出"主要来自笔数"
        if (volumeShare >= 0.7) verdict = 'volume'
        else if (volumeShare <= 0.3) verdict = 'price'
        else verdict = 'both'
        const dominant = verdict === 'volume' ? '笔数' : verdict === 'price' ? '笔均' : '笔数与笔均'
        const share = verdict === 'both'
          ? `两项各占约 ${(volumeShare * 100).toFixed(0)}% / ${((1 - volumeShare) * 100).toFixed(0)}%`
          : `${(Math.max(volumeShare, 1 - volumeShare) * 100).toFixed(0)}%`
        verdictText =
          `「${focusGroup}」的变化主要来自${dominant}（${share}）。` +
          `这只是数据层面的归因，为什么笔${verdict === 'price' ? '均' : '数'}变了需要结合业务判断。`
      }
    }
  }

  return {
    root: {
      period,
      previous: previous.month,
      metric,
      before: previous.total,
      after: current.total,
      change,
    },
    links,
    verdict,
    verdictText,
  }
}

/** 焦点组内按子维度聚合某一期的合计 */
function subAggregate(
  dataset: Dataset,
  dateIndex: number,
  valueIndex: number,
  groupIndex: number,
  group: string,
  subIndex: number,
  month: string,
): Map<string, number> {
  const result = new Map<string, number>()
  for (let r = 0; r < dataset.rows.length; r += 1) {
    if (monthOf(dataset.rows[r][dateIndex] ?? '') !== month) continue
    if (groupIndex < 0 || (dataset.rows[r][groupIndex] ?? '').trim() !== group) continue
    const value = parseNumber(dataset.rows[r][valueIndex] ?? '')
    if (value === undefined) continue
    const label = (dataset.rows[r][subIndex] ?? '').trim()
    if (label === '') continue
    result.set(label, round2((result.get(label) ?? 0) + value))
  }
  return result
}

/** 选一个维度列：优先用调用方传的，不可用则启发式 */
function pickDimension(
  dataset: Dataset,
  preferred: number | undefined,
  dateIndex: number,
  stats: ReturnType<typeof summarize>,
  exclude: number[],
): number {
  if (preferred !== undefined && preferred >= 0 && !exclude.includes(preferred)) return preferred
  return dataset.columns.findIndex((name, index) => {
    if (exclude.includes(index)) return false
    if (index === dateIndex) return false
    if (dataset.columnTypes[index] !== 'text') return false
    if (looksLikeIdColumn(name)) return false
    const distinct = stats.find((stat) => stat.name === name)?.distinct ?? 0
    return distinct >= 2 && distinct <= 24
  })
}
