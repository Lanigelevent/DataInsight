/* =============================================================================
 * 数据异常自动扫描：把「哪一期变差了、谁贡献的」算成**确定性事实**
 *
 * 为什么单独一个模块：此前的异常能力只有一层——`detectAllOutliers` 按 IQR
 * 找**单点离群**（第 N 行销售额 8 万，超出箱须 3 个 IQR）。它答不了
 * 「这个月为什么突然变差」，而后者才是要动手查的那类异常。
 *
 * 行业 2026 年的共识是从"人问问题"升级到"系统自己发现"（Tableau Pulse 主动
 * 推送「华东区销售较前 30 日均值下降 8.3%，主要由上海、杭州两个城市的下滑
 * 贡献」；观远的卡片智能洞察输出「数据总结 + 归因分析 + 执行建议」）。
 * 缺的正是三件事，本模块补前两件、第三件交给报告：
 *   ① 时序突变：某期相对前一期整体突变（不是某个值离群）
 *   ② 结构突变：某维度值的**占比**突变（总量没变，但构成变了）
 *   ③ 贡献度归因：一次突变里，哪些维度值贡献了主要变化
 *
 * 三条纪律（本工程的立身之本，任何一项破了这份扫描就没价值）：
 *   a) **全部确定性计算**，不调用任何模型——同一个数据集两次扫描结果必须逐字相同
 *   b) **每个数字都能回到原始行**：finding 带 evidenceRows，detail 只引用
 *      聚合得到的数，算式可复核
 *   c) **阈值自适应**：用环比序列的 MAD 定阈值，平稳数据 30% 就报、
 *      剧烈波动数据不会满屏误报（固定阈值在这两种数据上必败一种）
 * ========================================================================== */

import type { Dataset } from './dataset'
import { looksLikeIdColumn, summarize } from './dataset'
import { parseNumber } from './csv'

/** 异常类型 */
export type AnomalyKind =
  /** 月度环比突变：某期整体相对前一期大幅变化 */
  | 'shift'
  /** 结构突变：某维度值占比大幅变化（总量可能没变） */
  | 'mix'
  /** 时间缺口：月度序列缺月 */
  | 'gap'
  /** 疑似主键重复：标识列出现重复值 */
  | 'duplicate'
  /** 负值：金额 / 数量类列出现负值 */
  | 'negative'
  /** 序列塌陷：连续多期数值完全相同，疑似数据停止更新 */
  | 'flatline'

export type Severity = 'high' | 'medium' | 'low'

/** 一次突变的归因：某个维度值贡献了多少变化 */
export interface Contributor {
  label: string
  /** 该维度值的绝对变化（后一期 − 前一期） */
  delta: number
  /** |delta| 占全部 |delta| 的比例，0–1 */
  share: number
}

export interface AnomalyFinding {
  kind: AnomalyKind
  severity: Severity
  /** 主指标列名 */
  metric: string
  /** 突变发生的那一期（YYYY-MM）；gap / duplicate / negative / flatline 没有 */
  period?: string
  /** 结构突变时：占比发生变化的那个维度值 */
  dimension?: string
  /** 前一期数值（结构突变是占比，0–1） */
  before: number
  /** 当期数值 */
  after: number
  /** 变化幅度：时序突变是变化率（0.35 = +35%），结构突变是百分点变化（0.12 = +12pp） */
  change: number
  /** 贡献度归因，按 |delta| 降序，最多 3 个 */
  contributors: Contributor[]
  /** 证据行号（数据行，不含表头，从 1 计）——用于"这个结论能回到原始行" */
  evidenceRows: number[]
  /** 一句话说明。**只允许出现聚合得到的数**，不引入任何外部数 */
  detail: string
}

export interface AnomalyScan {
  findings: AnomalyFinding[]
  /** 扫描覆盖情况：为什么某些检测没跑（模型与 UI 都要能说清"没报"的原因） */
  coverage: {
    /** 有没有时间列——没有就做不了时序突变 */
    monthly: boolean
    /** 有月度序列但每月行数太少，时序结论不可信（见 MONTHLY_CREDIBLE_MIN） */
    sparse: boolean
    /** 分组维度列名，null = 没有 */
    dimension: string | null
    /** 主指标列名，null = 没有 */
    metric: string | null
    /** 月度序列的点数 */
    months: number
  }
  summary: { high: number; medium: number; low: number; total: number }
}

/* -------------------------------------------------------------------------- */
/* 内部工具                                                                    */
/* -------------------------------------------------------------------------- */

/** 与 dataset-brief 的 formatNumber 逐字一致：两位小数 + 千分位。
 *
 * 必须一致：detail 里的数字要进 brief 的 `<allowed_numbers>` 白名单
 * （白名单从 brief 全文正则提取），格式差一点就提取不到，
 * 于是模型的正当引用反而被校验器判成"未溯源"——那是误报，比漏报更伤。 */
function fmt(value: number): string {
  if (!Number.isFinite(value)) return '-'
  const rounded = Math.round(value * 100) / 100
  return rounded.toLocaleString('zh-CN')
}

function pct(ratio: number): string {
  const sign = ratio > 0 ? '+' : ratio < 0 ? '−' : ''
  return `${sign}${(Math.abs(ratio) * 100).toFixed(1)}%`
}

/**
 * 月份解析：认 `2017-11`、`2017/11/8` 与美式 `11/8/2017`。
 *
 * 为什么不复用 dataset-brief 的 dateParts：那是模块内私有函数，而本模块
 * 要能被 brief、UI、测试三方独立 import（brief 引 anomaly-scan，反向再引
 * brief 的私有函数会成环）。**正则不能简化**成 `\d{4}[-/]\d{1,2}`——
 * superstore 的 Order Date 就是美式 `11/8/2017`，简化后月度段会静默为空，
 * 而"段没出现"不报错，只是趋势这条再也答不了。
 */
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

/** 把 `YYYY-MM` 回推 n 个月。只比字符串与算术，不用 Date——月份进位
 * （`2024-01` 减一月必须落 `2023-12`）用毫秒算会被时区与月末天数带偏。 */
function shiftMonth(month: string, delta: number): string {
  const match = /^((?:19|20)\d{2})-(\d{2})$/.exec(month)
  if (match === null) return month
  const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

/** 负值检测的列名特征：金额 / 数量 / 库存类。不含"率 / 比 / 指数"——
 *  那些列本就可以为负（增长率、价差），报出来是噪声。 */
const AMOUNT_WORD = /金额|额|价|款|收入|成本|利润|数量|销量|库存|余|数|量|值/

/* -------------------------------------------------------------------------- */
/* 月度序列（含维度分解）                                                       */
/* -------------------------------------------------------------------------- */

interface MonthlyPoint {
  month: string
  total: number
  count: number
  /** 维度值 → 该期合计 */
  byGroup: Map<string, number>
  /** 该期的数据行号（取前几条做证据，不全给） */
  rows: number[]
}

/**
 * 月度序列 + 维度分解。一次遍历，O(行)。
 *
 * 只认 `dataset.rows` 里当前保存的行——导入时可能截断到前 10000 行，
 * 这是已知口径（brief 的规模行会说明），扫描结论同样基于它。
 */
function monthlySeries(
  dataset: Dataset,
  dateIndex: number,
  valueIndex: number,
  groupIndex: number,
): MonthlyPoint[] {
  const buckets = new Map<string, MonthlyPoint>()
  for (let r = 0; r < dataset.rows.length; r += 1) {
    const row = dataset.rows[r]
    const month = monthOf(row[dateIndex] ?? '')
    if (month === undefined) continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const point = buckets.get(month) ?? {
      month,
      total: 0,
      count: 0,
      byGroup: new Map<string, number>(),
      rows: [] as number[],
    }
    // **不在这里舍入**：每次累加都 round 会把 131.666666 舍成 131.666667，
    // 三次累加变成 395.000001（实测）。统一在返回前按两位小数收口——
    // 与 fmt 的精度一致，detail、before/after、share 三者因此对得上。
    point.total += value
    point.count += 1
    // 维度列与时间列相同时不分解：byGroup 的 key 会变成月份，
    // 于是"占比"永远是 100%↔0%，结构突变每个月都误报一对
    if (groupIndex >= 0 && groupIndex !== dateIndex) {
      const group = (row[groupIndex] ?? '').trim()
      if (group !== '') point.byGroup.set(group, (point.byGroup.get(group) ?? 0) + value)
    }
    if (point.rows.length < 3) point.rows.push(r + 1)
    buckets.set(month, point)
  }
  const round2 = (value: number): number => Math.round(value * 100) / 100
  return [...buckets.values()]
    .sort((a, b) => (a.month < b.month ? -1 : 1))
    .map((point) => ({
      ...point,
      total: round2(point.total),
      byGroup: new Map([...point.byGroup].map(([label, value]) => [label, round2(value)])),
    }))
}

/* -------------------------------------------------------------------------- */
/* 各项检测                                                                    */
/* -------------------------------------------------------------------------- */

/** 分位数（线性插值）。入参必须已升序排序 */
function quartile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0
  const pos = (sorted.length - 1) * q
  const base = Math.floor(pos)
  const rest = pos - base
  const next = sorted[base + 1]
  return next === undefined ? sorted[base] : sorted[base] + rest * (next - sorted[base])
}

/** 时序突变阈值：环比序列的**离散尺度**（MAD 与 IQR 取大者）× 2.5。
 *
 * 为什么不是固定 30%：两份数据——一份月度销售平稳（环比 ±3%），一份促销
 * 驱动的零售（环比 ±60%）。固定 30% 在前者满屏误报、在后者一个都报不出。
 *
 * 为什么 MAD 单独不够：**强周期数据上 MAD 会退化成 0**。促销型零售的环比
 * 是 −55%、+55%、−55%… 一半以上取值相同，中位数就是其中之一，于是
 * `median(|r − 中位数|)` = 0，阈值掉回下限 0.3，11 个环比全报（实测）。
 * IQR 不受"多数值相同"影响——它看两侧四分位，交替序列上仍有 1.1 的跨度。
 *
 * 下限 0.3：数据再平稳，单月 ±30% 也值得人看一眼。
 * 上限 1.0：超过 100% 才算突变，会把真正的翻倍漏掉。 */
function shiftThreshold(ratios: number[]): number {
  if (ratios.length === 0) return 0.3
  const sorted = [...ratios].sort((a, b) => a - b)
  const mad = median(ratios.map((ratio) => Math.abs(ratio - median(sorted))))
  const iqr = quartile(sorted, 0.75) - quartile(sorted, 0.25)
  const scale = Math.max(mad, iqr / 1.349)
  return Math.min(Math.max(0.3, 2.5 * scale), 1)
}

/** 每期样本量下限：序列 count 中位数的 **50%**，最少 2 行。
 *
 * 为什么必须**自适应**而不是一个绝对值：写死"至少 20 行"会误杀小数据集
 * （一份 6 个月的表每月只有 2 行，那就是它的全部数据，突变照旧要报）；
 * 而**完全没有下限**会把"半个月对整月"当成突变——superstore 从 2015-02
 * 起才有数据，2015-03 相对它 +1132%，那不是业务突变，是数据集的开头
 * （实测就是这么误报的，且它还占着高危，把真正的异常挤出配额）。
 *
 * 同一判据也挡结构突变：某期只有 12 行时，"占比从 79% 掉到 31%"只是
 * 抽样噪声，不是客户结构换了——这正是行业说的"伪结论风险"。
 *
 * 为什么是 50% 而不是 30%：实测 salary（647 个月、中位数 10 行）用 30%
 * 时下限只有 3 行，于是 1961-12 那 4 行被放过，报出「age 合计 848 相对
 * 162 变化 +423.5%」——那是 4 条记录对 10 条记录的比值，不是业务突变。
 * 50%（"半个月不与整月比"）是数据质量上的公认界线。 */
function periodRowFloor(series: MonthlyPoint[]): number {
  return Math.max(2, Math.floor(median(series.map((point) => point.count)) * 0.5))
}

/** 月度序列的**可信**下限：每月行数中位数低于它，时序类检测整体不跑。
 *
 * 为什么 periodRowFloor 挡不住：那是**相对**判据（中位数的 50%），
 * 对每月 10 行的序列只给 5 行——于是"环比"比的是五条记录，
 * 「age 合计 848 相对 162 变化 +423.5%」就是这么来的（实测 salary）。
 *
 * 为什么是 20：月度合计要有业务意义，得覆盖大半个月的交易。
 * 实测两类数据的界线很清楚——
 *   superstore 48 个月 9,994 行 → 中位数 208 行/月（真时间序列）
 *   salary     647 个月 6,284 行 → 中位数 10 行/月（横截面抽样，
 *              生日跨 80 年，每月几条记录；它的"月度趋势"是噪声）
 * 20 行把后者挡在外面，前者不受影响。**横截面数据被当成时间序列分析**
 * 比漏报危害大得多——它会产出"1947 年 8 月 Victoria 占 age 的 80%"
 * 这种听起来是结论、实际是 5 条记录占比的废话。 */
const MONTHLY_CREDIBLE_MIN = 20

function detectShifts(series: MonthlyPoint[], metric: string, groupName: string | null): AnomalyFinding[] {
  if (series.length < 4) return []
  const rowFloor = periodRowFloor(series)
  // 环比变化率。**前一期绝对值太小的一律跳过**：分母接近 0 时变化率会爆炸
  // （上月 0.5 元、本月 500 元 = +99900%），那不是突变，是业务从零起步。
  // 判据用序列中位数的 5%——低于它说明这一期本身就可忽略。
  const scale = median(series.map((point) => Math.abs(point.total)))
  const floor = Math.abs(scale) * 0.05
  const ratios: number[] = []
  for (let i = 1; i < series.length; i += 1) {
    const before = series[i - 1].total
    if (Math.abs(before) < floor) continue
    if (series[i - 1].count < rowFloor || series[i].count < rowFloor) continue
    ratios.push((series[i].total - before) / Math.abs(before))
  }
  const threshold = shiftThreshold(ratios)

  const findings: AnomalyFinding[] = []
  for (let i = 1; i < series.length; i += 1) {
    const prev = series[i - 1]
    const cur = series[i]
    if (Math.abs(prev.total) < floor) continue
    // 样本量不足的两期不比：见 periodRowFloor
    if (prev.count < rowFloor || cur.count < rowFloor) continue
    const ratio = (cur.total - prev.total) / Math.abs(prev.total)
    if (Math.abs(ratio) < threshold) continue

    // 贡献度归因：这次突变里谁贡献的。按维度值的 delta 降序取前 3。
    const contributors = attribute(prev.byGroup, cur.byGroup)
    const magnitude = Math.abs(ratio)
    const severity: Severity = magnitude >= threshold * 2.5 ? 'high' : magnitude >= threshold * 1.5 ? 'medium' : 'low'
    const head = contributors.length > 0 && groupName
      ? `，主要来自${contributors
          .slice(0, 2)
          .map((item) => `${item.label}（${fmt(item.delta)}，占 ${(item.share * 100).toFixed(0)}%）`)
          .join('、')}`
      : ''
    findings.push({
      kind: 'shift',
      severity,
      metric,
      period: cur.month,
      before: prev.total,
      after: cur.total,
      change: ratio,
      contributors,
      evidenceRows: [...prev.rows, ...cur.rows],
      detail:
        `${cur.month}「${metric}」合计 ${fmt(cur.total)}，相对 ${prev.month} 的 ${fmt(prev.total)} ` +
        `变化 ${pct(ratio)}（阈值 ${pct(threshold)}）${head}`,
    })
  }
  return findings
}

/** 贡献度归因：两期之间每个维度值的 delta，按 |delta| 降序取前 3。
 *
 *  为什么用 delta 而不是占比：占比小的组也可能贡献大绝对量（Pulse 的
 *  「主要由上海、杭州贡献」讲的正是绝对量）。占比留给结构突变那条。 */
function attribute(before: Map<string, number>, after: Map<string, number>): Contributor[] {
  const labels = new Set([...before.keys(), ...after.keys()])
  const deltas = [...labels].map((label) => ({
    label,
    delta: (after.get(label) ?? 0) - (before.get(label) ?? 0),
  }))
  const total = deltas.reduce((sum, item) => sum + Math.abs(item.delta), 0)
  if (total === 0) return []
  return deltas
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 3)
    .map((item) => ({ label: item.label, delta: item.delta, share: Math.abs(item.delta) / total }))
}

/** 结构突变：某维度值的占比相对上一期变化超过自适应阈值。
 *
 *  为什么单独立项：总量不变而构成剧变，是"客户结构换了""渠道迁移了"的
 *  信号——这类变化在合计上与环比两条线上都看不见，只有占比能暴露。
 *
 *  当期占比下限 5%：低于它的组本身就是噪声，占比翻三倍也没有业务含义。
 *
 *  **阈值必须自适应，不能固定 10 个百分点**：实测 superstore 的 Ship Mode
 *  占比天然在 42%–75% 之间逐月摆动，相邻月差经常超过 10pp——固定阈值下
 *  11 个月全是"高危结构突变"，brief 的异常段与异常卡被它一家占满，
 *  而真正值得看的合计突变反而排不进去。占比的"正常波动幅度"因数据集而异
 *  （有的维度常年稳在 ±2pp，有的天生 ±15pp），得让数据自己说。
 *
 *  夹取区间 [MIX_MIN, MIX_MAX]：
 *    下限 5pp  占比变动比这更小没有业务含义，自适应再低也不该报
 *    上限 20pp 超过它一定是突变，不该被自适应吃掉（否则"某区域从 40%
 *             掉到 2%"在这种数据上反而可能不报） */
const MIX_MIN = 0.05
const MIX_MAX = 0.2
/** 样本量不足时退回的固定阈值（与旧行为一致，保证老数据上不失灵） */
const MIX_FALLBACK = 0.1
const MIX_FLOOR = 0.05

/**
 * mix 的自适应阈值。算法与 shiftThreshold 逐行同构（MAD 与 IQR 取大者 × 2.5），
 * 只换夹取区间——占比变化以百分点计，与环比变化率的尺度不同。
 *
 *  **没有直接复用 shiftThreshold**：那个函数的夹取区间 [0.3, 1] 是按
 *  环比变化率定的（30%~100%），搬到占比上会把所有突变都判成"正常"。
 *  两条曲线形状相同、尺度不同，抽成一个带 min/max 参数的公共函数更实在，
 *  但那是另一处改动，本轮不动它（改 shift 的阈值会牵动 brief 基线与
 *  一批既有断言）。
 */
function mixThreshold(deltas: number[]): number {
  const magnitudes = deltas.map(Math.abs).filter((value) => Number.isFinite(value))
  if (magnitudes.length < 4) return MIX_FALLBACK
  const mid = median(magnitudes)
  const mad = median(magnitudes.map((value) => Math.abs(value - mid)))
  const sorted = [...magnitudes].sort((a, b) => a - b)
  const iqr =
    (sorted[Math.floor(sorted.length * 0.75)] ?? 0) - (sorted[Math.floor(sorted.length * 0.25)] ?? 0)
  const scale = Math.max(mad, iqr / 1.349)
  return Math.min(Math.max(MIX_MIN, 2.5 * scale), MIX_MAX)
}

function detectMix(series: MonthlyPoint[], metric: string): AnomalyFinding[] {
  if (series.length < 4) return []
  const rowFloor = periodRowFloor(series)
  // 先按行数下限筛出可比的相邻期，再从中收占比变化——阈值要由**参与了比较的
  // 那些期**算出来，不是全序列。否则稀疏期的巨大抖动会把阈值顶高，
  // 把真正该报的突变一起吞掉。
  const comparable: { prev: MonthlyPoint; cur: MonthlyPoint }[] = []
  for (let i = 1; i < series.length; i += 1) {
    const prev = series[i - 1]
    const cur = series[i]
    if (prev.total === 0 || cur.total === 0) continue
    // 两期样本量不足就不比占比：12 行算出来的"占比从 79% 掉到 31%"
    // 是抽样噪声（superstore 的 2017-01 就是这种，实测报成了高危）
    if (prev.count < rowFloor || cur.count < rowFloor) continue
    comparable.push({ prev, cur })
  }

  const threshold = mixThreshold(
    comparable.flatMap(({ prev, cur }) => {
      const labels = new Set([...prev.byGroup.keys(), ...cur.byGroup.keys()])
      return [...labels].map((label) => {
        const before = (prev.byGroup.get(label) ?? 0) / prev.total
        const after = (cur.byGroup.get(label) ?? 0) / cur.total
        return after - before
      })
    }),
  )

  const findings: AnomalyFinding[] = []
  for (const { prev, cur } of comparable) {
    const labels = new Set([...prev.byGroup.keys(), ...cur.byGroup.keys()])
    for (const label of labels) {
      const shareBefore = (prev.byGroup.get(label) ?? 0) / prev.total
      const shareAfter = (cur.byGroup.get(label) ?? 0) / cur.total
      if (shareAfter < MIX_FLOOR && shareBefore < MIX_FLOOR) continue
      const delta = shareAfter - shareBefore
      if (Math.abs(delta) < threshold) continue
      findings.push({
        kind: 'mix',
        severity: Math.abs(delta) >= threshold * 2.5 ? 'high' : 'medium',
        metric,
        dimension: label,
        period: cur.month,
        before: shareBefore,
        after: shareAfter,
        change: delta,
        contributors: [],
        evidenceRows: cur.rows,
        detail:
          `${cur.month}「${label}」占「${metric}」的比例 ${(shareAfter * 100).toFixed(1)}%，` +
          `相对 ${prev.month} 的 ${(shareBefore * 100).toFixed(1)}% 变化 ${(delta * 100).toFixed(1)} 个百分点` +
          `（阈值 ${(threshold * 100).toFixed(1)} 个百分点）`,
      })
    }
  }
  return findings
}

/** 时间缺口：首月到尾月之间缺失的月份。
 *
 *  为什么是异常：讲趋势的前提是序列连续。缺月会让"环比下降"变成假的
 *  （1 月 → 3 月的下降里可能藏着整个 2 月），而缺月本身常意味着
 *  数据没导全——这两件事都必须在报告开口前说明。 */
function detectGaps(series: MonthlyPoint[], metric: string): AnomalyFinding[] {
  if (series.length < 3) return []
  const first = series[0].month
  const last = series[series.length - 1].month
  const present = new Set(series.map((point) => point.month))
  const missing: string[] = []
  for (let m = first; m <= last; m = shiftMonth(m, 1)) {
    if (!present.has(m)) missing.push(m)
  }
  if (missing.length === 0) return []
  const severity: Severity = missing.length >= 3 ? 'high' : missing.length >= 2 ? 'medium' : 'low'
  return [
    {
      kind: 'gap',
      severity,
      metric,
      before: series.length,
      after: series.length + missing.length,
      change: missing.length / series.length,
      contributors: [],
      evidenceRows: [],
      detail:
        `「${metric}」的月度序列从 ${first} 到 ${last} 缺 ${missing.length} 个月：${missing.join('、')}。` +
        `跨缺月的对比不是环比，不能直接说"下降"`,
    },
  ]
}

/** 序列塌陷：连续多期数值完全相同。
 *
 *  为什么是异常：业务数据极少逐月一模一样。连续 3 期同值通常意味着
 *  数据源停止更新、或这一列被填了常量（备份值 / 默认值 / 公式填充）。
 *  它会静默污染一切趋势结论——"连续三个月持平"其实可能是"三个月没更新"。 */
const FLATLINE_RUN = 3

function detectFlatline(series: MonthlyPoint[], metric: string): AnomalyFinding[] {
  if (series.length < FLATLINE_RUN + 1) return []
  const findings: AnomalyFinding[] = []
  let run = 1

  /** 结算一段连续同值。**在段的终点结算**，不在过程中——
   *  边跑边报会把"连续 4 期"报成 3 期 + 4 期两条，同一段说两遍。 */
  const flush = (endIndex: number, length: number) => {
    if (length < FLATLINE_RUN) return
    const startIndex = endIndex - length + 1
    // 起点**之前一期**必须有波动：从头到尾一条直线是常量列，不是突变。
    // （第一版把"之前有波动"写在循环里当增长条件，结果是同一段里第二期
    //  之后 same 恒真而 hadVariation 恒假，run 卡在 2——一条都报不出。）
    if (startIndex < 1) return
    if (Math.abs(series[startIndex].total - series[startIndex - 1].total) < 0.005) return
    const start = series[startIndex]
    const end = series[endIndex]
    findings.push({
      kind: 'flatline',
      severity: length >= 4 ? 'high' : 'medium',
      metric,
      period: end.month,
      before: start.total,
      after: end.total,
      change: 0,
      contributors: [],
      evidenceRows: end.rows,
      detail:
        `「${metric}」从 ${start.month} 到 ${end.month} 连续 ${length} 期都是 ${fmt(end.total)}。` +
        `完全相同不是业务常态，先确认数据源是否还在更新`,
    })
  }

  for (let i = 1; i < series.length; i += 1) {
    const same = Math.abs(series[i].total - series[i - 1].total) < 0.005
    if (same) {
      run += 1
      continue
    }
    flush(i - 1, run)
    run = 1
  }
  flush(series.length - 1, run)
  return findings
}

/** 疑似主键重复：标识列出现重复值。
 *
 *  为什么是异常：订单号 / 编号重复意味着要么有重复录入（合计会算重），
 *  要么这一列不是唯一键（那它就不能当主键用）。两种都要在人写结论前知道。 */
/** 疑似主键的**唯一值比例下限**。
 *
 *  为什么需要它：`looksLikeIdColumn` 只看了列名（含 ID / 编号 / 号），
 *  而列名带 ID 的列分两种，语义完全相反：
 *    主键     一行一个唯一值（订单明细的"明细行号"）
 *    实体 ID  一个实体出现多次（Product ID 一个商品卖多次、
 *             Customer ID 一个客户下多单、Order ID 一个订单多个商品）
 *  实测 superstore：Product ID 有 1,771 个重复值就被报成"主键重复"，
 *  而一个商品卖多次天经地义——这不是异常，是噪声。
 *
 *  判据用**唯一值数 / 非空值数**：主键接近 1，实体 ID 远小于 1
 *  （superstore 的 Product ID 只有 18.6%，Order ID 50.1%）。
 *  0.95 的含义是"最多 5% 的行能共享一个值"——真主键偶发录重也报得出，
 *  而实体 ID 那种成规模的重复不会被当成异常。 */
const PRIMARY_KEY_MIN_UNIQUE = 0.95

function detectDuplicates(dataset: Dataset): AnomalyFinding[] {
  const findings: AnomalyFinding[] = []
  for (let index = 0; index < dataset.columns.length; index += 1) {
    if (dataset.columnTypes[index] !== 'text') continue
    if (!looksLikeIdColumn(dataset.columns[index])) continue
    const seen = new Map<string, number>()
    const dupRows: number[] = []
    let total = 0
    for (let r = 0; r < dataset.rows.length; r += 1) {
      const value = (dataset.rows[r][index] ?? '').trim()
      if (value === '') continue
      total += 1
      const count = seen.get(value) ?? 0
      seen.set(value, count + 1)
      if (count >= 1 && dupRows.length < 3) dupRows.push(r + 1)
    }
    const duplicated = [...seen.values()].filter((count) => count > 1).length
    if (duplicated === 0) continue
    // **唯一值比例不达标就不是疑似主键**，是实体 ID——见 PRIMARY_KEY_MIN_UNIQUE。
    // 这道闸必须放在 `duplicated === 0` 之后：先看有没有重复，再看重复得像不像
    // 主键。反了的话每一列都要白算一遍比例。
    if (seen.size / Math.max(total, 1) < PRIMARY_KEY_MIN_UNIQUE) continue
    findings.push({
      kind: 'duplicate',
      severity: duplicated > total * 0.05 ? 'high' : 'medium',
      metric: dataset.columns[index],
      before: total,
      after: seen.size,
      change: duplicated / Math.max(total, 1),
      contributors: [],
      evidenceRows: dupRows,
      detail:
        `标识列「${dataset.columns[index]}」${total} 个非空值里有 ${duplicated} 个重复值，` +
        `去重后只剩 ${seen.size} 个。合计类指标会把这些行算重`,
    })
  }
  return findings
}

/** 负值：金额 / 数量类列出现负值。
 *
 *  为什么是异常：销售额、库存为负几乎总是退款冲正、录入符号错误或
 *  格式污染。它不是"坏数据"的同义词（退款就是负的），但它必须被显式
 *  说明——否则"总销售额"这个数会被静默拉低，而报告不会提。 */
function detectNegatives(dataset: Dataset): AnomalyFinding[] {
  const stats = summarize(dataset)
  const findings: AnomalyFinding[] = []
  for (const stat of stats) {
    if (stat.type !== 'number') continue
    if (looksLikeIdColumn(stat.name)) continue
    if (!AMOUNT_WORD.test(stat.name)) continue
    if (stat.min === undefined || stat.min >= 0) continue
    const index = dataset.columns.indexOf(stat.name)
    const rows: number[] = []
    if (index >= 0) {
      for (let r = 0; r < dataset.rows.length && rows.length < 3; r += 1) {
        const value = parseNumber(dataset.rows[r][index] ?? '')
        if (value !== undefined && value < 0) rows.push(r + 1)
      }
    }
    // 负值的绝对值超过最大值 = 这不是零星冲正，是整列口径可能反了
    const severity: Severity = Math.abs(stat.min) > Math.abs(stat.max ?? 0) ? 'high' : 'medium'
    findings.push({
      kind: 'negative',
      severity,
      metric: stat.name,
      before: 0,
      after: stat.min,
      change: stat.min,
      contributors: [],
      evidenceRows: rows,
      detail:
        `「${stat.name}」出现负值，最小 ${fmt(stat.min)}（最大 ${fmt(stat.max ?? 0)}）。` +
        `负值会拉低合计，报告给总数时要说明是否含负值`,
    })
  }
  return findings
}

/* -------------------------------------------------------------------------- */
/* 入口                                                                        */
/* -------------------------------------------------------------------------- */

const SEVERITY_WEIGHT: Record<Severity, number> = { high: 3, medium: 2, low: 1 }
/** 最多返回多少条。brief 要控制篇幅，UI 一屏也读不下 40 条 */
const MAX_FINDINGS = 12

/** 每类检测的保底名额。
 *
 *  为什么不能纯按 severity 排：实测 superstore 上 mix（结构突变）一类产出
 *  10 条 high，把 12 条配额全占满，而 shift（时序突变）的 5 条全是 medium /
 *  low——一条都进不了结果。用户看到的是「结构突变 ×10」，而
 *  「2015-09 销售额环比 +193%」这个更该看的发现被静默挤掉了。
 *  排序层的职责是"哪条更重要"，不是"哪一类更会生"。
 *
 *  保底 1 条而不是按比例分：名额总数只有 12，比例分下来每类摊不到 1 个。
 *  保底之后剩余名额仍按 severity 排——该让位时照样让位。 */
const TYPE_FLOOR = 1

/**
 * 配额分配：先给每类检测保底 TYPE_FLOOR 条（各组内 severity 最高的那条），
 * 剩余名额按 severity → 幅度排。最后整体再排一次，输出顺序与纯排序一致。
 */
function rankFindings(findings: AnomalyFinding[]): AnomalyFinding[] {
  const bySeverity = (a: AnomalyFinding, b: AnomalyFinding) => {
    const weight = SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity]
    return weight !== 0 ? weight : Math.abs(b.change) - Math.abs(a.change)
  }

  if (findings.length <= MAX_FINDINGS) return findings.sort(bySeverity)

  // ① 保底：每类取 severity 最高的 TYPE_FLOOR 条
  const floored = new Set<AnomalyFinding>()
  const kinds = [...new Set(findings.map((finding) => finding.kind))]
  for (const kind of kinds) {
    const best = findings
      .filter((finding) => finding.kind === kind)
      .sort(bySeverity)
      .slice(0, TYPE_FLOOR)
    best.forEach((finding) => floored.add(finding))
  }

  // ② 剩余名额按 severity 排，保底的优先占位（它们已经在集合里，
  //    这里用 filter 排除，避免同一条被算两次）
  const rest = findings.filter((finding) => !floored.has(finding)).sort(bySeverity)
  const room = Math.max(0, MAX_FINDINGS - floored.size)

  return [...floored, ...rest.slice(0, room)].sort(bySeverity)
}

/**
 * 扫描一份数据集的异常。
 *
 * `preferredGroup` 由调用方传入**已经选好的分组维度**（brief 用
 * `pickDefaultColumns` 选的那个）。不传时用本模块的启发式。
 *
 * 为什么要有这个参数：启发式取"第一个基数 2–24 的文本列"，superstore
 * 上会选中 Ship Mode（Standard Class / Second Class），而 brief 全文的
 * 分组对比用的是 Segment——同一份报告里两套维度，模型要么困惑、要么
 * 把 Ship Mode 的占比波动当成客户结构变化报出来（实测就是这么报的）。
 * 让选维度的人定，扫描只负责算。
 *
 * **确定性**：同一个 dataset 两次调用结果逐字相同（无随机、无时钟、
 * 无模型）。测试因此可以逐字段断言。
 */
export function scanAnomalies(dataset: Dataset, preferredGroup?: number): AnomalyScan {
  const stats = summarize(dataset)
  const numeric = stats.filter((stat) => stat.type === 'number' && !looksLikeIdColumn(stat.name))

  // 时间列先定：维度选择要**排除它**。顺序反了会选中日期列当维度——
  // 日期列也是 text、基数也落在 2–24，实测就是这么把「月份」选成分组维度的：
  // 归因的 label 变成月份、结构突变每个月都报一对（占比 100%↔0%），
  // 12 条配额被它一家占满，真正的塌陷与缺口全被挤出去。
  const dateIndex = dataset.columns.findIndex((_name, index) => {
    if (dataset.columnTypes[index] !== 'text') return false
    return dataset.rows.some((row) => monthOf(row[index] ?? '') !== undefined)
  })

  // 调用方传的维度不可用（越界 / 就是时间列）时**回退到启发式**，不置 -1。
  //
  // 为什么不能静默置 -1：实测组件侧直接传 `pickDefaultColumns().category`，
  // 而那份数据的分类列恰好是日期列——置 -1 之后 contributors 全空、
  // 结构突变一条不报，而调用方以为自己传对了。**静默丢掉归因比选错维度
  // 更糟**：选错维度至少还报得出东西，丢归因是整层能力消失且无任何提示。
  const groupIndex =
    preferredGroup !== undefined && preferredGroup >= 0 && preferredGroup !== dateIndex
      ? preferredGroup
      : // 启发式：基数 2–24 的文本列，且不是时间列。上限比 pickDefaultColumns
        // 的 50 宽——这里只要"能分解贡献"，32 个监测点也有意义；下限 2 是分组底线。
        dataset.columns.findIndex((_name, index) => {
          if (index === dateIndex) return false
          if (dataset.columnTypes[index] !== 'text') return false
          const name = dataset.columns[index]
          if (looksLikeIdColumn(name)) return false
          const distinct = stats.find((stat) => stat.name === name)?.distinct ?? 0
          return distinct >= 2 && distinct <= 24
        })
  const valueIndex = dataset.columns.findIndex(
    (name) => numeric.find((stat) => stat.name === name) !== undefined,
  )

  const coverage: AnomalyScan['coverage'] = {
    monthly: false,
    sparse: false,
    dimension: groupIndex >= 0 ? dataset.columns[groupIndex] : null,
    metric: valueIndex >= 0 ? dataset.columns[valueIndex] : null,
    months: 0,
  }

  const findings: AnomalyFinding[] = []

  if (dateIndex >= 0 && valueIndex >= 0) {
    const metric = dataset.columns[valueIndex]
    const series = monthlySeries(dataset, dateIndex, valueIndex, groupIndex)
    // 全量口径到了就整体替换：`fullStats.monthlyByGroup` 是导入时在
    // **截断之前**算的（10 万行 × 20 列一次遍历，几十毫秒）。
    // 不替换的后果是——大数据集上报出的"这个月变了"其实是
    // "前 1 万行里这个月变了"，而用户会把它当成全量结论。
    // 用全量时维度分解也来自全量（cells），不是截断行。
    const full = dataset.fullStats?.monthlyByGroup
    const seriesUsed =
      full !== undefined && full.metric === metric && full.points.length >= 4
        ? full.points.map((point) => ({
            month: point.label,
            total: point.cells.reduce((a, b) => a + b, 0),
            count: point.count,
            byGroup: new Map(full.groups.map((label, i) => [label, point.cells[i]])),
            rows: [] as number[],
          }))
        : series
    // **coverage 必须反映实际用的那个序列**。第一版在替换前就设了
    // coverage.months = series.length（截断行的），于是行本只剩 1 个月时
    // 它报"1 个月度点"，而检测跑的是全量的 6 个月——覆盖情况与事实不符，
    // UI 会拿它去解释"为什么没报"（实测就是这么对不上的）。
    coverage.months = seriesUsed.length
    // 序列存在还不够——每月得**够行**。稀疏序列上的环比是抽样抖动，
    // 而抖动最会装成"高危突变"（幅度大、方向确定），危害比漏报大得多。
    const medianRows = median(seriesUsed.map((point) => point.count))
    coverage.monthly = seriesUsed.length >= 4 && medianRows >= MONTHLY_CREDIBLE_MIN
    coverage.sparse = seriesUsed.length >= 4 && medianRows < MONTHLY_CREDIBLE_MIN
    if (coverage.monthly) {
      findings.push(...detectShifts(seriesUsed, metric, coverage.dimension))
      findings.push(...detectGaps(seriesUsed, metric))
      findings.push(...detectFlatline(seriesUsed, metric))
      if (groupIndex >= 0) findings.push(...detectMix(seriesUsed, metric))
    }
  }

  findings.push(...detectDuplicates(dataset))
  findings.push(...detectNegatives(dataset))

  const ranked = rankFindings(findings)

  return {
    findings: ranked,
    coverage,
    summary: {
      high: ranked.filter((item) => item.severity === 'high').length,
      medium: ranked.filter((item) => item.severity === 'medium').length,
      low: ranked.filter((item) => item.severity === 'low').length,
      total: ranked.length,
    },
  }
}
