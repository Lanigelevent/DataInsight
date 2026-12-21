/* =============================================================================
 * 数据摘要层：把 Dataset 压成一段给模型看的 brief。
 *
 * 从 ai-insight.ts 拆出（原文件 2509 行，五个职责挤在一起：预算 / 摘要构建 /
 * 章节规划 / prompt 装配 / 模型调用）。这里只放**不碰模型**的部分——画像、
 * 预算、各时间序列与交叉、以及 buildDatasetBrief 本体。
 *
 * 拆分的依据是"改一处要读懂多少行"：brief 的构造逻辑占原文件三分之一，
 * 而调模型的人不需要看懂年度 × 维度段怎么截断。
 *
 * ai-insight.ts 继续 re-export 这里的公开函数（93 个测试套件从那里 import），
 * 所以拆分对调用方透明。**改这里之前先跑 `npm test -- contract`**：
 * tests/baseline/brief-baseline.json 固化了 3 组偏好 × 50 样本共 150 份
 * brief 输出，那是"重构不改行为"的唯一可信证据。
 * ========================================================================== */

import type { Dataset, ColumnStat, ExtremeLocation } from './dataset'
import { parseNumber } from './csv'
import {
  aggregateBy,
  analyzeQuality,
  dimensionScore,
  computeExtremes,
  detectRowBlocks,
  pickDefaultColumns,
  correlate,
  detectAllOutliers,
  scoreQuality,
  summarize,
  looksLikeIdColumn,
} from './dataset'
import { INDUSTRIES, getIndustry } from './industries'
import { getReportType } from './report-types'
import { getReportStyle } from './report-styles'
import { DIMENSION_TIERS } from './report-chapters'
import { scanAnomalies, type AnomalyFinding, type Severity } from './anomaly-scan'
import { isSeasonal, yearOverYear } from './yoy'

const BRIEF_BUDGET_MIN = 5000
const BRIEF_BUDGET_MAX = 15000

/** 尾段预留：白名单 + 样本行 + 其他尾注还要占的字数。
 *
 * 用于扫描段的"剩余额度"判断（见 buildDatasetBrief 的 room 计算）。
 * 500 是实测值：白名单 60–200 字（listedNumbers 60–200 个、每个约 8 字），
 * 样本段 300–600 字（12–18 行 CSV）。
 *
 * 阈值取 `BRIEF_BUDGET_MAX − 1000` 而不是 MAX 本身：实测历史上 brief
 * 最大就到 13,787–14,333，14,000 是那条事实上的守门线。新段必须让额度，
 * 不能在守门线上再加码。 */
const BRIEF_HEADROOM = 1000

/** 月度环比段最多列多少条（取最近的）。
 *
 * 不限制会随 monthlyPoints 线性涨：36 点 → 35 条环比 ≈ 1,050 字，实测把
 * overflow 的 brief 推到 13,658（上限 14,000，只剩 342 字余量）。
 * 这正是上一轮超支的同一个模式——新段又是预算外的，谁也不让额度。
 *
 * 取 12 条而不是全量：报告讲趋势时最关心的是**近期**，「旺季失控」「连续两月
 * 回落」这类判断要的是最近一年；更早的变化由上面的「月度极值」行（首月 →
 * 末月）覆盖。而早期的逐月值本来就在 brief 里，模型需要时能自己对照。
 *
 * 不计入 TIME_DIM_MAX_CELLS：那个预算管的是「组 × 期」的分组时段，
 * 这里是全量序列的派生；从它出会挤掉月度 × 维度的窗口，而窗口长度
 * 是那个段的命门（见 TIME_DIM_MAX_CELLS 注释）。两处各自设上限，
 * 但都是**有上限**的——区别在于这里只影响一个段的长度。 */
const MONTHLY_MOM_MAX = 12

/** 异常自动扫描段最多列几条。
 *
 * 与 MONTHLY_MOM_MAX / TIME_DIM_MAX_CELLS 同一条纪律：**新段必须有硬上限**。
 * 上一轮超支的教训正是"新段是预算外的，谁也不让额度"——月度环比段
 * 无上限时把 brief 从 8,800 推到 13,658。
 *
 * 6 条的实测体量：detail 平均 90 字 × 6 ≈ 540 字，占 BRIEF_BUDGET_MIN
 * 的 10.8%。只列 high / medium，low 在计数里提一句——低危不影响结论，
 * 列出来只是稀释高危项（而高危项是这段存在的全部理由）。
 *
 * **这只是"有额度时"的上限**：brief 已接近 BRIEF_BUDGET_MAX 时按剩余
 * 额度收敛，最坏情况整段缩成一行（见 buildDatasetBrief 里的 room 计算）。 */
const ANOMALY_SCAN_MAX = 6
/** 每条异常按多少字估（用于算"还剩多少条的位置"）。实测 detail 平均 90 字 */
const ANOMALY_ITEM_CHARS = 90
/** 稀疏序列文案里引用的下限（与 anomaly-scan 的 MONTHLY_CREDIBLE_MIN 同值）。
 *  在这里重复而不是 import：brief 的文案要说"低于几行"，把那个常量引进来
 *  会让两个模块的耦合只为一行文字，不值当。改动时两处一起改。 */
const MONTHLY_CREDIBLE_MIN_TEXT = 20
/** 同比的最小行数（与 yoy.ts 的 MIN_ROWS 同值，文案里要引用） */
const MIN_ROWS_TEXT = 20

/** 时间 × 维度段（年度走势 + 月度走势）的**合计**条目上限（组 × 期）。
 *
 * 这两个段都是预算外的：它们回答的是「哪个组是哪一期变差的」，
 * 分层配额里没有对应的一层。共享一个上限而不是各设一个——
 * 各设上限会叠加，实测 superstore 年度 40 条 + 月度 114 条 = 154 条、
 * 2,883 字，把 brief 从预算的 8,800 推到 15,623（超支近一倍）。
 * 额度从样本层出（见 LAYER_SHARE.sample 的注释）。
 *
 * 120 条的实测分配（superstore）：年度 40 + 月度 80 → 月度给 2 个维度各 40 条，
 * Segment（3 组）拿到 13 个月窗口、Region（4 组）拿到 10 个月。
 * 窗口长度是这个段的命门：9 个月只能看"最近变差"，13 个月能看出
 * 「去年同月起差」这类季节性问题。再往上加会顶到 budget 那条 14,000 的
 * 守门线（120 条时实测最大 13,787），所以停在这里。
 *
 * 已知限制：额度按组数均分给 2 个维度，所以**组多的维度窗口更短**
 * （Region 4 组只有 10 个月）。要两个维度都拿满 18 个月得给 1 个维度，
 * 那会丢掉一个角度的月度变化——上一轮年度段的教训是维度少了用户最关心的
 * 那个排不进来，所以这里选择保维度数。 */
const TIME_DIM_MAX_CELLS = 120

/** 其他工作表段最多列几张。监测文件动辄 20+ 张，全列会把 brief 撑爆；
 *  超出的记一行「另有 N 张」，模型知道有但不必逐张讲 */
const EXTRA_SHEETS_MAX = 12

export interface DataProfile {
  /** 有效行数（剔除全空行与重复表头行） */
  validRows: number
  /** 源文件行数 */
  totalRows: number
  /** 有效列数（至少有一个非空单元格） */
  validColumns: number
  /** 源文件列数 */
  totalColumns: number
  /** 可分析数值列（非 ID） */
  numericColumns: number
  /** 可分组维度列（文本列且基数 2–12） */
  groupColumns: number
  /** 有没有时间列（决定能不能讲趋势） */
  hasTimeColumn: boolean
  /** 有效单元格占比 0–1 */
  density: number
  /** 有效单元格数 */
  validCells: number
}

/** 清洗并提取数据画像。一次遍历，成本 O(行×列)。 */
export function profileDataset(dataset: Dataset): DataProfile {
  const totalRows = dataset.rows.length
  const totalColumns = dataset.columns.length
  const totalCells = totalRows * totalColumns

  const columnNonEmpty = new Array<number>(totalColumns).fill(0)
  let validRows = 0
  let validCells = 0

  for (const row of dataset.rows) {
    let nonEmpty = 0
    for (let index = 0; index < totalColumns; index += 1) {
      if ((row[index] ?? '').trim() !== '') {
        nonEmpty += 1
        columnNonEmpty[index] += 1
      }
    }
    // 全空行：无效
    if (nonEmpty === 0) continue
    // 与表头一模一样的行：Excel 分页表头的重复，无效
    if (
      nonEmpty === totalColumns &&
      dataset.columns.every((name, index) => (row[index] ?? '').trim() === name)
    ) {
      continue
    }
    validRows += 1
    validCells += nonEmpty
  }

  const stats = summarize(dataset)
  const numericColumns = stats.filter(
    (stat) => stat.type === 'number' && !looksLikeIdColumn(stat.name),
  ).length
  const groupColumns = stats.filter(
    (stat) =>
      stat.type === 'text' &&
      !looksLikeIdColumn(stat.name) &&
      (stat.distinct ?? 0) >= 2 &&
      (stat.distinct ?? 0) <= 12,
  ).length
  // 时间列：文本列且基数接近行数（每行几乎都不一样）——日期、订单号都符合，
  // 再由 brief 里的 dateRangeOf 精确判定是不是真日期
  const hasTimeColumn = stats.some(
    (stat) => stat.type === 'text' && (stat.distinct ?? 0) > totalRows * 0.5,
  )

  return {
    validRows,
    totalRows,
    validColumns: columnNonEmpty.filter((count) => count > 0).length,
    totalColumns,
    numericColumns,
    groupColumns,
    hasTimeColumn,
    density: totalCells === 0 ? 0 : validCells / totalCells,
    validCells,
  }
}

export interface BriefBudget {
  /** 最多列多少列的统计（超出则按信息量挑，并说明略过多少） */
  maxColumns: number
  /** 列统计的详细程度：列数不多时给全分位数，宽表时压成紧凑 */
  detail: 'full' | 'compact'
  /** 分组聚合的组数 */
  groupTopN: number
  /** 除主维度外再展开几个分组维度（详细度的主要来源） */
  groupDimensions: number
  /** 维度交叉表取前几格（0 = 不做交叉） */
  crossCells: number
  /** 月度序列的点数 */
  monthlyPoints: number
  /** 异常摘要列数 */
  outlierColumns: number
  /** 样本行数 */
  sampleRows: number
  /** 白名单列出的数字个数 */
  listedNumbers: number
  /** 算出来的总预算（字），供测试与调试 */
  total: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * 行业的必答项条数：从行业 prompt 的 `<must_answer>` 里数 ①②③④⑤。
 *
 * 为什么进预算：金融 / 银行 / 证券的 must_answer 有 5 项，通用行业也有 5 项，
 * 但某些行业只有 3 项——要覆盖的问题少，篇幅自然该短。
 * 不按行业 prompt 全长算（那个受反例与口径文字影响，不代表要答几件事）。
 */
function mustAnswerCount(industryId: string): number {
  const industry = INDUSTRIES.find((item) => item.id === industryId)
  const block = /<must_answer>([\s\S]*?)<\/must_answer>/.exec(industry?.prompt ?? '')
  if (!block) return 4
  return Math.max((block[1].match(/[①②③④⑤⑥⑦⑧⑨⑩]/g) ?? []).length, 2)
}

/**
 * 按**有效数据**体量与三维偏好（行业 × 报告类型 × 报告风格）规划摘要预算。
 *
 * 与上一版的差别：
 *  ① 基数从「源文件行数」换成「有效行数 / 有效列数」（见 profileDataset）——
 *     10000 行里 8000 行是空行的文件，不再按 10000 行算；
 *  ② 数据密度进预算——大量空单元格意味着可讲的发现少，预算该收着；
 *  ③ 行业的必答项条数进预算——要覆盖 5 个问题的行业比 3 个问题的多给篇幅；
 *  ④ 报告类型与风格照旧加成，但改成正对数压缩后的因子（见 compress）。
 */
/** 各层占预算的比例（合计 1.0）。
 *
 * sample 的份额从 0.22 降到 0.13：让出的额度给**预算外**的时间 × 维度段
 * （年度 / 月度走势，见 buildDatasetBrief 末尾的 TIME_DIM_MAX_CELLS）。
 * 为什么从样本行出、不是上调 BRIEF_BUDGET_MAX：样本行的用途是"看字段长什么样"，
 * 18 行与 12 行对这个目的没有差别；而月度拐点直接决定报告能不能回答
 * 「哪个月开始变差」。同一份额度给后者，产出高得多。 */
const LAYER_SHARE = {
  columns: 0.4, // 列统计：必保，模型引用的数字大多来自这里
  aggregate: 0.24, // 分组 / 月度 / 相关性：最有价值的可引用事实
  outlier: 0.1, // 异常摘要
  sample: 0.13,
  whitelist: 0.04, // 数字白名单
} as const

export function planBriefBudget(dataset: Dataset): BriefBudget {
  const profile = profileDataset(dataset)
  // 基数全部用有效数据
  const rows = Math.max(profile.validRows, 1)
  const cols = Math.max(profile.validColumns, 1)

  const total = Math.round(
    clamp(
      BRIEF_BUDGET_MIN + cols * 80 + Math.log10(rows) * 400,
      BRIEF_BUDGET_MIN,
      BRIEF_BUDGET_MAX,
    ),
  )

  // 数据密度折扣：有效单元格不足 60% 时线性压低预算（空表撑不起长摘要）
  const densityFactor = profile.density >= 0.85 ? 1 : clamp(profile.density / 0.85, 0.5, 1)
  // 行业必答项：3 项 ×0.9、4 项 ×1.0、5 项 ×1.1
  const answerFactor = 0.8 + mustAnswerCount(getIndustry().id) * 0.06
  // 报告类型
  const typeId = getReportType().id
  const typeFactor =
    typeId === 'deepdive'
      ? 1.5
      : typeId === 'trend' || typeId === 'compare' || typeId === 'anomaly'
        ? 1.3
        : typeId === 'quality'
          ? 1.2
          : typeId === 'executive' || typeId === 'bulletin'
            ? 0.75
            : 1

  // 三个因子各自对数压缩后相乘——保留排序，不指数爆炸
  const scale = compress(densityFactor * answerFactor) * compress(typeFactor)
  // compress 的产物可能略大于 1（例如密度满、必答 5 项、深挖叠加），所以这里也要 clamp
  const scaled = Math.round(clamp(total * scale, BRIEF_BUDGET_MIN, BRIEF_BUDGET_MAX))

  // ① 列统计：每列一行约 90 字（完整）或 65 字（紧凑）
  const columnBudget = scaled * LAYER_SHARE.columns
  const affordable = Math.floor(columnBudget / 90)
  const detail: 'full' | 'compact' = cols <= affordable ? 'full' : 'compact'
  const maxColumns = Math.min(cols, Math.max(Math.floor(columnBudget / (detail === 'full' ? 90 : 65)), 12))

  // ② 聚合层
  const aggregateBudget = scaled * LAYER_SHARE.aggregate
  const groupTopN = aggregateBudget > 1800 ? 10 : aggregateBudget > 1300 ? 8 : aggregateBudget > 900 ? 6 : 4
  const monthlyPoints =
    aggregateBudget > 2400 ? 36 : aggregateBudget > 1800 ? 24 : aggregateBudget > 1300 ? 18 : 12

  // ③ 异常层
  const outlierColumns = aggregateBudget > 1000 ? 3 : 2

  // ④ 样本层：成本按列数缩放（每格约 7 字），行数只是上限
  const sampleBudget = scaled * LAYER_SHARE.sample
  const perRow = Math.max(cols * 7, 40)
  const sampleRows = clamp(Math.floor(sampleBudget / perRow), 3, Math.min(rows, 30))

  // ④ 分组维度数：除主维度外再展开几个。
  // 每个维度约占 groupTopN 行 × 45 字，所以按 aggregate 层的余量算。
  // 下限 0（小数据 / 紧凑预算时不额外展开），上限 4——再多就把列统计挤掉了。
  // 这是"报告能不能写详细"的主要开关：只给一个分组维度时，
  // 模型手里只有一组对比，写不出参照报告那种多维度各自的结论。
  const perDimension = Math.max(groupTopN * 45, 120)
  const groupDimensions = clamp(Math.floor(aggregateBudget / perDimension) - 1, 0, 4)

  // ⑤ 维度交叉：预算够且真有多个维度时才做。每格一行约 30 字，
  // 取 aggregate 层的零头，不挤占分组与月度。
  // 阈值 2000 是实测调下来的：superstore 的 aggregate 预算是 2556，
  // 原阈值 2600 差 44 点不触发，而那时 brief 才 10547 字、离上限还远——
  // 阈值定成"刚好差一点"等于把功能关掉了。
  const crossCells = aggregateBudget > 2000 && cols >= 4 ? 12 : 0

  // ⑥ 白名单层
  const listedNumbers = clamp(Math.floor((scaled * LAYER_SHARE.whitelist) / 2.5), 60, 200)

  return {
    maxColumns,
    detail,
    groupTopN,
    groupDimensions,
    crossCells,
    monthlyPoints,
    outlierColumns,
    sampleRows,
    listedNumbers,
    total: scaled,
  }
}

/**
 * 公共认知层：思维链引导 + 反例约束 + 置信度声明 + 自检清单。
 * 放在这里而不是塞进 63 段偏好提示词，是为了让每个选项只描述"自己这一维的要求"，
 * 认知纪律全局只有一份——重复 63 遍只会把 system 撑爆、还会互相覆盖。
 *
 * 依据（2026-10 调研的业界做法）：
 *  - Anthropic 提示工程指南：思维链必须**输出**思考过程才生效，否则模型不会真正思考；
 *    用通用指令优于细化步骤；"告诉它做什么"比"告诉它别做什么"有效
 *  - Julius AI / 数据分析 prompt 工程：反例约束（否定样本锚定边界）、
 *    推理链显式化（前提→推导→结论）、置信度声明三级制
 */
/**
 * 反例免责声明。**必须放在所有反例之前**：63 段偏好提示词里各带一个 ❌/✅ 对照，
 * 模型对最早出现的具体数字锚定最强；声明放在它们后面等于没声明。
 */
function compress(factor: number): number {
  if (factor <= 0) return 1
  return 1 + Math.log2(factor) * 0.38
}

/**
 * 年度汇总：按日期列里的四位年份分桶求和。
 *
 * 为什么不用 monthlySeries 的首尾相减：那个只覆盖最近 24 个月，
 * 四年数据只能看到后两年；而"哪年是峰值年"要全期才说得准。
 * 年份从单元格里正则抽（`\\b(19|20)\\d{2}\\b`）——数据里的日期写法
 * 五花八门（`1/3/2015`、`2020-07-12`、`2015年3月`），抽四位年份比解析整个日期稳。
 */
export function yearlySeries(
  dataset: Dataset,
  dateIndex: number,
  valueIndex: number,
): { label: string; value: number; count: number }[] {
  const buckets = new Map<string, { total: number; count: number }>()
  for (const row of dataset.rows) {
    const raw = (row[dateIndex] ?? '').trim()
    const year = /\b(?:19|20)\d{2}\b/.exec(raw)?.[0]
    if (year === undefined) continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const bucket = buckets.get(year) ?? { total: 0, count: 0 }
    bucket.total += value
    bucket.count += 1
    buckets.set(year, bucket)
  }
  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([label, bucket]) => ({ label, value: bucket.total, count: bucket.count }))
}

/**
 * **年度 × 维度**交叉：每个分组维度，按年给主指标合计。
 *
 * 为什么必须有：分组合计是全期的，答不了「这个组是长期如此，还是某一段时间变差」。
 * 而这是最影响处置方式的一个区分——某一年变差与年年如此，该做的动作完全不同。
 * 实测第 9 章自己把这条列进了「答不了的问题」：「Furniture 是长期如此还是某段时间
 * 变差？本章的合计是全期的，没有时间维度。需要按年 × 品类的利润汇总。」
 *
 * 形态选「每组一行、行内各年」而不是「每年一行、行内各组」：
 * 行首是组名，校验器才能提取「组·年」这一对；且天然支持「2015 → 2018 降了多少」
 * 这类跨年对比（同一行里就是一组的时间序列）。
 */
export function yearByDimension(
  dataset: Dataset,
  dateIndex: number,
  groupIndex: number,
  valueIndex: number,
): { label: string; years: { year: string; value: number }[] }[] {
  const buckets = new Map<string, Map<string, number>>()
  for (const row of dataset.rows) {
    const raw = (row[dateIndex] ?? '').trim()
    const year = /\b(?:19|20)\d{2}\b/.exec(raw)?.[0]
    if (year === undefined) continue
    const group = (row[groupIndex] ?? '').trim()
    if (group === '') continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const byYear = buckets.get(group) ?? new Map<string, number>()
    byYear.set(year, (byYear.get(year) ?? 0) + value)
    buckets.set(group, byYear)
  }
  return [...buckets.entries()]
    .map(([label, byYear]) => ({
      label,
      years: [...byYear.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([year, value]) => ({ year, value })),
    }))
    // 至少两年才有"变化"可讲，一年的组不进这段（它只是分组段的重复）
    .filter((item) => item.years.length >= 2)
    .sort((a, b) => {
      const sum = (item: { years: { value: number }[] }) => item.years.reduce((total, y) => total + y.value, 0)
      return sum(b) - sum(a)
    })
}

/**
 * 把 `YYYY-MM` 往回推 n 个月（n 可为负 = 往前）。
 *
 * 用在这里而不是 Date：月份窗口只比字符串大小，`2024-01` 减一个月必须落在
 * `2023-12`（月份进位），用毫秒算会被时区与月末天数带偏。
 */
/**
 * 把 `YYYY-MM` 往回推 n 个月（n 可为负 = 往前）。
 *
 * 用在这里而不是 Date：月份窗口只比字符串大小，`2024-01` 减一个月必须落在
 * `2023-12`（月份进位），用毫秒算会被时区与月末天数带偏。
 *
 * **为什么还是模块内私有**：`group-yoy.ts` 需要同一能力，但它不能 import 这里——
 * 本模块已经 import 了 yoy.ts，而 yoy 又要找日期列，再绕回来就是环。
 * 抽一个公共 `month-key.ts` 是对的做法（现在仓库里已有四份同构实现：
 * 这里、yoy.ts、anomaly-scan.ts、group-yoy.ts），但统一三处正则会改变
 * 边界行为，进而改动 `tests/baseline/brief-baseline.json` 的 150 份输出。
 * 那是拿契约基线换代码整洁，本轮不做；要做就单独一轮，带基线 diff 一起验。
 */
function shiftMonth(month: string, delta: number): string {
  const match = /^((?:19|20)\d{2})-(\d{2})$/.exec(month)
  if (match === null) return month
  const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta
  const year = Math.floor(total / 12)
  const mon = (total % 12) + 1
  return `${year}-${String(mon).padStart(2, '0')}`
}

/**
 * **月度 × 维度**交叉：每个分组维度，按月给主指标合计。
 *
 * 与年度 × 维度的分工：年度回答「这个组是哪一年变差的」，月度回答「是哪个月
 * 开始变差的」。后者才指向动作——「今年差」和「3 月起差"要查的东西完全不同。
 *
 * brief 里已有的「按月汇总」段是**全量**月度序列，没有分组；本节补的正是
 * 「分组 × 月」这一层。
 *
 * 体量比年度段危险得多：24 个月 × 3 组 = 72 个条目（年度同规模只有 12 个），
 * 所以上限更紧，且只给 1 个维度（见 buildDatasetBrief 的调用处）。
 */
export function monthByDimension(
  dataset: Dataset,
  dateIndex: number,
  groupIndex: number,
  valueIndex: number,
): { label: string; months: { month: string; value: number }[] }[] {
  const buckets = new Map<string, Map<string, number>>()
  for (const row of dataset.rows) {
    // 月份解析必须复用 dateParts：它同时认 `2017-11`、`2017/11/8` 与美式 `11/8/2017`
    // （superstore 就是后者）。自己写一个 \d{4}[-/]\d{1,2} 的正则会让整段静默为空——
    // 实测就是这样：段没出现，但没有任何报错，只是「月度走势」这条再也答不了。
    const parts = dateParts(row[dateIndex] ?? '')
    if (parts === undefined) continue
    const key = `${parts.year}-${String(parts.month).padStart(2, '0')}`
    const group = (row[groupIndex] ?? '').trim()
    if (group === '') continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const byMonth = buckets.get(group) ?? new Map<string, number>()
    byMonth.set(key, (byMonth.get(key) ?? 0) + value)
    buckets.set(group, byMonth)
  }
  return [...buckets.entries()]
    .map(([label, byMonth]) => ({
      label,
      months: [...byMonth.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([month, value]) => ({ month, value })),
    }))
    .filter((item) => item.months.length >= 3)
    .sort((a, b) => {
      const sum = (item: { months: { value: number }[] }) => item.months.reduce((total, m) => total + m.value, 0)
      return sum(b) - sum(a)
    })
}

export interface CrossCell {
  a: string
  b: string
  value: number
  count: number
}

/**
 * 维度交叉：两个维度同时分组的求和，按行数取前 N 格。
 *
 * 为什么按行数取而不是按金额：金额取前 N 会被极端值主导
 * （一两笔大单占满前几名），行数取的是"最常出现的组合"，
 * 那才是结构性格局。要讲头部金额，模型可以自己从两组分组数据推。
 */
export function crossTabulate(
  dataset: Dataset,
  aIndex: number,
  bIndex: number,
  valueIndex: number,
  topN: number,
): CrossCell[] {
  const cells = new Map<string, { a: string; b: string; total: number; count: number }>()
  for (const row of dataset.rows) {
    const a = (row[aIndex] ?? '').trim() || '（空）'
    const b = (row[bIndex] ?? '').trim() || '（空）'
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const key = `${a}\u0000${b}`
    const cell = cells.get(key) ?? { a, b, total: 0, count: 0 }
    cell.total += value
    cell.count += 1
    cells.set(key, cell)
  }
  return [...cells.values()]
    .sort((x, y) => y.count - x.count)
    .slice(0, Math.max(1, topN))
    .map((cell) => ({ a: cell.a, b: cell.b, value: cell.total, count: cell.count }))
}

/**
 * 除主维度外，再挑几个值得展开的分组维度。
 *
 * 挑法沿用 pickDefaultColumns 的口径（非 ID、基数 2–40、业务维度词加分），
 * 但**按基数从小到大排**：基数 3 的 Segment 每組一行就三行，基数 40 的维度
 * 一行就四十行——同样的预算下，低基数维度能讲清的对比更多。
 * 主维度自己可能基数很高（32 个监测点），所以不参与这个排序，单独由调用方处理。
 */
/**
 * 按**值**判断一列是不是数值列——类型标签可能脱节。
 *
 * 为什么需要它：监测宽表里「变化速率」「本次变量」这些列大部分是数字、
 * 少数几行是备注或空值，`inferTypes` 据此判成了 text。于是它被选成分组维度，
 * 聚出「-11.4285714285712：合计 22.29，2 行」这种**标签是浮点数**的分组——
 * 实测 79 个分组标签里 32 个是纯数字，既读不了也没有业务含义，
 * 还挤掉了真正的维度（点号、备注）。
 *
 * 抽样前若干行，过半能解析成数字就判定为数值列。与 `looksLikeIdColumn`
 * "按名字判不按类型判"是同一类兜底：标签会说谎，取值不会。
 */
/**
 * 按**标签**判断一列适不适合当分组维度：distinct 值里过半是数字的，
 * 分组出来的标签就是一串浮点——「-11.4285714285712：合计 22.29，2 行」。
 *
 * 与 looksNumericByValue 互补：那个看"这列是不是数值列"（过半取值是数字），
 * 这个看"拿它分组读不读得懂"（distinct 标签过半是数字）。监测宽表的
 * 「变化速率 / 本次变量」只有 53% 的单元格是数字、逃过前一个判据，
 * 但它的 15 个 distinct 值全是浮点——实测聚出 48 个纯数字标签。
 */
function labelsLookNumeric(dataset: Dataset, index: number): boolean {
  const values = new Set<string>()
  for (const row of dataset.rows) {
    const cell = (row[index] ?? '').trim()
    if (cell !== '') values.add(cell)
    if (values.size > 200) break
  }
  if (values.size < 2) return false
  let numeric = 0
  for (const value of values) if (parseNumber(value) !== undefined) numeric += 1
  return numeric / values.size > 0.5
}

/** 列的取值签名（前若干行拼接）：宽表重复列靠它认出来 */
function columnSignature(dataset: Dataset, index: number, rows = 40): string {
  return dataset.rows
    .slice(0, rows)
    .map((row) => (row[index] ?? '').trim())
    .join('\u0001')
}

function looksNumericByValue(dataset: Dataset, index: number, sample = 200): boolean {
  let numeric = 0
  let total = 0
  for (const row of dataset.rows.slice(0, sample)) {
    const cell = (row[index] ?? '').trim()
    if (cell === '') continue
    total += 1
    if (parseNumber(cell) !== undefined) numeric += 1
  }
  return total >= 5 && numeric / total > 0.7
}

function pickExtraDimensions(dataset: Dataset, primaryIndex: number, limit: number): number[] {
  if (limit <= 0) return []
  const upper = Math.min(50, Math.max(2, dataset.rows.length))
  // 已选列的取值签名：宽表把同一组字段重复多遍（每组测点一份「点号 / 深度 /
  // 本次」），后面的组列名带 _2 / _3 后缀。取值完全相同的列要跳过——
  // 否则会聚出几段一字不差的分组，还占掉附加维度的名额。
  const taken = new Set<string>([columnSignature(dataset, primaryIndex)])
  const picked: number[] = []
  const candidates = dataset.columns
    .map((name, index) => ({ name, index }))
    .filter((item) => {
      if (item.index === primaryIndex) return false
      if (dataset.columnTypes[item.index] !== 'text') return false
      if (looksLikeIdColumn(item.name)) return false
      // 类型标签判成 text 但取值大半是数字的，也不是分组维度（见 looksNumericByValue）
      if (looksNumericByValue(dataset, item.index)) return false
      // 标签过半是数字的：分组出来是一串浮点，读不了（见 labelsLookNumeric）
      if (labelsLookNumeric(dataset, item.index)) return false
      const distinct = new Set(
        dataset.rows.map((row) => (row[item.index] ?? '').trim()).filter((value) => value !== ''),
      ).size
      return distinct >= 2 && distinct <= upper
    })
    // 排序按**打分降序**，与 pickDefaultColumns 同口径。
    // 旧实现按基数**升序**排，于是「备注」（2 个值）排在最前——拿它分组等于
    // 没分组，还把基数合理的维度（点号 32 组、区域 4 组）挤出了附加维度名额。
    .map((item) => {
      const distinct = new Set(
        dataset.rows.map((row) => (row[item.index] ?? '').trim()).filter((value) => value !== ''),
      ).size
      return { ...item, score: dimensionScore(item.name, distinct) }
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
  for (const item of candidates) {
    if (picked.length >= limit) break
    const signature = columnSignature(dataset, item.index)
    if (taken.has(signature)) continue
    taken.add(signature)
    picked.push(item.index)
  }
  return picked
}

/**
 * 目标篇幅上限（字）。
 *
 * 120,000 而不是 24,000：分章 + 并发之后，长度上限由**章节数 × 每章字数**定，
 * 而章节数已提到 32（MAX_CHAPTERS），每章平均约 4,000 字 → 约 12.8 万字，
 * 与参照的人工监测总结报告（12.3 万字）同量级。
 *
 * 注意：超过 SINGLE_SHOT_CHARS（9,000）才会走分章，所以这个上限只对
 * 事实密集的数据生效——一份 4 个数值列的单表算到 7,393 字，仍走单次，不为长而长。
 * 真正能摸到这个上限的是「多数值列 × 多分组维度 × 有月度序列 × 深挖 × 深度长文」。
 *
 * brief 也已扩容支撑它：每个分组维度给两个指标、加年度汇总、加维度交叉
 * （见 buildDatasetBrief），否则章越多越只能重复同样的数。
 */
const TARGET_CHARS_MAX = 120000
function sumPrimaryGroupSizes(brief: string): number {
  const seen = new Set<string>()
  const lines = brief.split('\n')
  let total = 0
  for (let index = 0; index < lines.length; index += 1) {
    const header = /^按「([^」]+)」分组求和（.*单组均值.*）：$/.exec(lines[index])
    if (header === null || seen.has(header[1])) continue
    seen.add(header[1])
    // 组数 = 标题行之后连续的 `- ` 列表行
    let count = 0
    for (let next = index + 1; next < lines.length; next += 1) {
      if (!lines[next].startsWith('- ')) break
      count += 1
    }
    total += count
  }
  return total
}

/**
 * 目标篇幅：按**这份数据实际供给多少可引用事实**算基数，
 * 报告类型加成、文风倾斜、信息密度微调，最后 clamp。
 *
 * 为什么不能再拿风格字数当基数（旧实现 `styleChars × 因子`）：
 * 风格定的是文风（句法、语气），定不了"这份数据有多少话可说"。
 * 于是「专业严谨」的 600 字上限会去挤 prompt 明令要求的速览表 / 适用范围 /
 * 待办清单三节——实测模型只能在「违反字数」和「砍掉章节」之间二选一，
 * 两条路都是错的。而 9994 行 × 21 列的数据与 12 行 × 4 列的数据
 * 拿到的是同一个 600 字基数，前者被压得讲不透。
 *
 * 与 <target_length> 的分工：本函数算出的值由 insightMessages 显式告诉模型，
 * 并声明它优先于风格块里的孤立字数（见 stylePromptBlock 的 <length>）。
 */
export function targetLengthFor(dataset: Dataset, brief: string): { chars: number; scale: string } {
  const stats = summarize(dataset)
  const numericColumns = stats.filter((stat) => stat.type === 'number' && !looksLikeIdColumn(stat.name)).length
  const groupColumns = stats.filter(
    (stat) => stat.type === 'text' && !looksLikeIdColumn(stat.name) && (stat.distinct ?? 0) >= 2 && (stat.distinct ?? 0) <= 40,
  ).length
  const rows = dataset.rows.length

  // 风格字数：只用来算**倾斜**，不当基数（见下方 ③）
  const styleChars = Number(/(\d[\d,]*)\s*字/.exec(getReportStyle().length)?.[1] ?? 800)

  const typeId = getReportType().id

  // 一页纸与数据快讯的铁律是「一屏读完」：篇幅由类型自己定，不按数据规模放大。
  // 它们的提示词里有硬性的 400 / 300 字上限，放大目标只会让指令自相矛盾。
  if (typeId === 'executive' || typeId === 'bulletin') {
    return {
      chars: styleChars,
      scale: `${rows.toLocaleString('zh-CN')} 行 × ${dataset.columns.length} 列（短体型，按类型上限）`,
    }
  }

  // ① 可引用事实数：brief 实际供给的、每条能撑起一段结论的条目。
  //    这是目标篇幅的**主基数**——参照实测：一份 3,264 字的报告对应约 43 条事实，
  //    合 76 字/事实（一句话结论 + 依据 + 一句解读），取 90 字留出余量。
  const monthlyPoints = Math.min((brief.match(/\d{4}-\d{2} [\d,.]+/g) ?? []).length, 24)
  const extremeColumns = (brief.match(/：最大 .+；最小 /g) ?? []).length
  const outlierColumns = (brief.match(/：\d+ 个，最极端/g) ?? []).length
  const correlations = (brief.match(/：r=-?[\d.]+（n=/g) ?? []).length
  // 新增的三类段落也要计数，否则 brief 扩容不会反映到目标篇幅——那就白扩了。
  // 判据都用"段标题的形态"而不是内容，避免与正文字面相撞：
  //  · 第二指标分组段的标题不带「单组均值」（主指标段带），正好区分
  //  · 年度段的行以「YYYY 年：合计」开头
  //  · 交叉格的行是「A × B：合计」
  const secondGroups = (brief.match(/^按「[^」]+」分组求和（[^）]*，全量数据）：$/gm) ?? []).length
  const yearlyPoints = (brief.match(/^- \d{4} 年：合计/gm) ?? []).length
  const crossCells = Math.floor(((brief.match(/^- .+ × .+：合计 /gm) ?? []).length) / 2)
  // 年度 × 维度：每年每组的双指标合计。
  //
  // **这个正则错了很久，而且没有任何样本能发现它**：原写法
  // `/^- \d{4} 年 .+：Sales /` 匹配的行形如「- 2015 年 Technology：Sales …」，
  // 而 buildDatasetBrief 实际产出的是 `- Technology：2015 年 123、2016 年 234`
  // （**组名开头、行内各年并列**，见 dataset-brief.ts 的「按 X 分组的年度走势」段）。
  // 两种格式从不存在过——正则与它上面那句注释一样，都是照着想象写的。
  // 后果：yearlyCrossPoints 恒为 0，年度 × 维度这一整段的信息量**从没被算进
  // 目标篇幅**，brief 扩了、目标不涨。
  //
  // 是 2026-10-23 扩大样本集时发现的：加进来的样本让「facts 的各分项到底有没有
  // 被触发过」变成可查的问题，一查就是这条。**一条从没为正的正则，比没有正则更糟**——
  // 它让人以为那段信息已经计过费了。
  //
  // 按**条目**计而不是按行计：一行内含多个年份，每个年份都是一个可引用事实
  // （「Technology 2017 年比 2016 年掉三成」用的就是其中一个）。
  const yearlyCrossPoints = [...brief.matchAll(/^- .+：\d{4} 年 [\d,.]+/gm)].reduce(
    (total, line) => total + (line[0].match(/\d{4} 年 [\d,.]+/g) ?? []).length,
    0,
  )
  // 其他工作表：每张是一份独立可讲的数据（行形如「- 「表名」：N 行 × M 列（…）」）。
  // 不计数的话 brief 扩了、目标不涨——多 sheet 的信息就等于白喂。
  const extraSheetPoints = (brief.match(/^- 「[^」]+」：\d+ 行 × \d+ 列/gm) ?? []).length
  // 样本量加成：行数决定统计稳不稳、能不能讲尾部——4 个分组维度的 244 行小表
  // 与同样维度的 10,000 行大表，可讲的话不是一个量
  const rowBonus = rows >= 5000 ? 6 : rows >= 1000 ? 3 : rows >= 200 ? 1 : 0

  // 分组维度按**组数**计，不按维度数计。这是上限空转的根因：
  // 17 组的 Sub-Category 与 3 组的 Category 曾被同样算成 `groupColumns × 2 = 1`，
  // 于是组数多的维度章分不到字数，只能拿组数少的维度反复讲——上限设到
  // 12 万字也摸不到，因为基数里根本没有"那个维度有话可说"这件事。
  //
  // 还要乘**角度数**：分章后同一份分组数据被多个 tier 章从不同角度讲
  // （格局 / 单均 / 两指标 / 极值归属），每个 tier 都是新的可引用事实——
  // 这是分章独有的信息增量，单次生成时一个分组数据只讲一次。
  // 只有拿到第二指标分组段才有后面的层（否则第二层之后无数据可切）。
  // 组数必须按**样本量**折价，否则小数据会被算出天价目标。
  //
  // 实测 50 个样本暴露的问题：glue（64 行、18 组）与 superstore（9,994 行、21 组）
  // 的组数接近，按纯组数算都得到约 4 万字目标——合到每行是 357 字 vs 4 字。
  // 前者只能注水：64 行数据撑不起"总量排名 + 单均反转 + 两指标比值 + 极值归属"
  // 四层拆分，每组就那么几行。
  //
  // 折价按行数分档：样本越少，能从一组里讲出的东西越少。
  const volumeFactor =
    rows >= 5000 ? 1 : rows >= 1000 ? 0.7 : rows >= 300 ? 0.45 : rows >= 100 ? 0.25 : 0.1
  // 规模描述显示**原始组数**（折价前）：折价后的 1.8 组读不懂，
  // 而「18 组、按样本量折价」才是事实
  const rawGroups = Math.round(sumPrimaryGroupSizes(brief))
  const groupFacts = rawGroups * volumeFactor
  const tierDepth = secondGroups > 0 ? DIMENSION_TIERS.length : 1
  // 交叉格与年度 × 维度**同样要折价**——它们和 groupFacts 是同源的分组派生事实，
  // 漏掉它们是第二次被同一块石头绊倒：
  //
  // 实测 60 行的 superstore 子集（shuffled）仍按 48 个月份点、51 个交叉格全额计数，
  // 算出 7,740 字目标——合到每行 129 字，而全量 superstore（9,994 行）是 4 字/行。
  // 同一份数据的 1/166 子集，每行的"话"多出 32 倍：那 51 个格子平均每格 1.2 行，
  // 讲不出 51 段结论。groupFacts 折了价、格子没折，等于把原则写在门口、
  // 落实在半个院子里。
  const crossFacts = crossCells * volumeFactor
  const yearlyCrossFacts = yearlyCrossPoints * volumeFactor
  // **月份点也要折价**——同一个遗漏的第三次，也是最后一次。
  //
  // 上一轮特意把 monthlyPoints 排除在折价之外，理由写的是"月份点是真实的时间序列，
  // 60 行跨 48 个月仍是 48 个真实数值点，每个月都有得讲"。这个理由**只对了一半**：
  // 数值是真的，但"每期只有 2.5 行"的月份点撑不起 90 字——90 字/事实的定额来自
  // "一句话结论 + 依据 + 一句解读"，而 2.5 行给不出"依据"。
  //
  // 实测（indepth 偏好）：shuffled 60 行按 24 个月份点全额计，目标 10,725 字
  // = 170 字/行，是 glue 注水事件（357 字/行）的一半。折价后回到 134 字/行。
  // 大样本不受影响（volumeFactor = 1 时三项都不变），所以这不是"调参让测试过"，
  // 是把同一条原则贯彻到漏掉的那几项上。
  //
  // **折价不归零**：volumeFactor 最小 0.1，24 个月份点仍留 2.4 条——
  // 小样本的趋势仍在，只是不再按 24 段话计价。
  const monthlyFacts = monthlyPoints * volumeFactor
  const facts =
    numericColumns +
    groupFacts * 3 * tierDepth +
    monthlyFacts +
    extremeColumns +
    outlierColumns +
    correlations * 2 +
    rowBonus +
    secondGroups +
    yearlyPoints +
    crossFacts +
    yearlyCrossFacts +
    // 每张附加表算 4 条事实（行数 / 列结构 / 数值量级 / 分组结构），
    // 与分组维度同级：一张 128 行的测斜表本身就是一章的内容
    extraSheetPoints * 4
  // facts 可能是小数（组数按样本量折价），取整后再用——否则规模描述会写出
  // 「共 1.8 组可引用事实」这种读不懂的数
  const factCount = Math.round(facts)
  const base = 400 + factCount * 90

  // ② 报告形态：深挖把少数几条写透（每条更长），一页纸只要三句话
  const typeFactor =
    typeId === 'deepdive'
      ? 1.5
      : typeId === 'trend' || typeId === 'compare' || typeId === 'anomaly'
        ? 1.3
        : typeId === 'quality'
          ? 1.2
          : 1.1

  // ③ 文风倾斜：只调松紧，不改变量级。
  //    刻意不用 informationDensity 再乘一次——它与 facts 数衡量的是同一件事
  //    （"有多少话可说"），两个一起乘等于把信息量算两遍：
  //    实测 tips（244 行、11 条事实）被算出 4,337 字，即 394 字/事实，只能注水。
  const styleTilt = clamp(styleChars / 600, 0.7, 1.3)

  const scale =
    `${rows.toLocaleString('zh-CN')} 行 × ${dataset.columns.length} 列，` +
    `可分析数值列 ${numericColumns} 个、可分组维度 ${groupColumns} 个（共 ${rawGroups} 组）` +
    `、月度点 ${monthlyPoints} 个、维度可拆 ${tierDepth} 层，共约 ${factCount} 条可引用事实`

  return { chars: clamp(Math.round(base * typeFactor * styleTilt), 300, TARGET_CHARS_MAX), scale }
}

/**
 * 输出天花板：给模型的 max_tokens，带**上下文保险**。
 *
 * 它**不是**篇幅控制器——篇幅由 <target_length> 告诉模型。这里回答两件事：
 *  ① 别把话切断：按目标篇幅的 3 倍给（中文 1 字 ≈ 0.67 token，3 倍留足推导与算式）；
 *  ② 别超过模型上下文：输入（system + 数据摘要）与输出之和必须留在上下文窗口内，
 *     否则请求直接被拒——那比截断更糟，用户连报告都拿不到。
 *
 * 上下文窗口取保守值 100K：本工程接入的服务商主力模型都在 128K–1M，
 * 但用户可以用「自定义模型」填任意 ID，其中不乏 32K / 64K 的老模型。
 * 按 100K 算，最坏情况（宽表摘要 1.5 万字 + system 7 千字 ≈ 1.5 万 token 输入）
 * 仍留得出 3.2 万 token 的输出；真被压到更低时，续写会分多次把报告补全。
 */
function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '-'
  const rounded = Math.round(value * 100) / 100
  return rounded.toLocaleString('zh-CN')
}

/** 把表格切成紧凑的 CSV 片段（样本行） */
function sampleCsv(dataset: Dataset, columnNames: string[] | undefined, rowLimit: number): string {
  const picked =
    columnNames === undefined
      ? dataset.columns.map((_, index) => index)
      : columnNames.map((name) => dataset.columns.indexOf(name)).filter((index) => index >= 0)
  const use = picked.length > 0 ? picked : dataset.columns.map((_, index) => index)
  const lines = [use.map((index) => dataset.columns[index]).join(dataset.delimiter)]
  for (const row of dataset.rows.slice(0, rowLimit)) {
    lines.push(
      use
        .map((index) => {
          const cell = row[index] ?? ''
          return cell.includes(dataset.delimiter) ? `"${cell}"` : cell
        })
        .join(dataset.delimiter),
    )
  }
  return lines.join('\n')
}

/** 列清单上限：超过这个列数就只列「能分析的」列（见 buildDatasetBrief） */
/**
 * 宽表里挑进 prompt 的列：非 ID 的数值列 + 分组特征文本列，按预算分配额。
 *
 * 数值列与文本列按 6:4 分——数值列承载可引用的统计，文本列提供分组维度，
 * 但分组维度超过 6 个对模型没有额外价值（它最多按两三个维度交叉）。
 */
function pickBriefColumns(stats: ColumnStat[], limit: number): ColumnStat[] {
  const numericQuota = Math.max(Math.floor(limit * 0.6), 4)
  const textQuota = Math.max(limit - numericQuota, 4)
  const numeric = stats
    .filter((stat) => stat.type === 'number' && !looksLikeIdColumn(stat.name))
    .slice(0, numericQuota)
  const text = stats
    .filter((stat) => stat.type === 'text' && !looksLikeIdColumn(stat.name))
    .slice(0, textQuota)
  // 保序：按原表列序输出，模型读起来才是数据本来的样子
  const keep = new Set([...numeric, ...text].map((stat) => stat.name))
  return stats.filter((stat) => keep.has(stat.name))
}

/**
 * 日期解析：支持两种常见写法（都允许带时分）
 *  - ISO / 中文习惯：`2024-01-15`、`2024/1/15`、`2024.01.15`、`2024-01`
 *  - 美式短日期：`9/5/2017`（M/D/YYYY）——Excel / 美国数据导出的默认形态，
 *    旧实现只认第一种，整列都识别不到时间轴，趋势与季节性分析直接失去依据。
 * 歧义写法（`5/6/2017`）按美式的月/日处理：粒度只到月，互换影响有限。
 */
/**
 * 解析日期单元格，取年 / 月 / 日。
 *
 * 认三种写法：`YYYY-MM-DD`、`YYYY/M/D`、美式 `M/D/YYYY`（superstore 的
 * Order Date 就是最后一种）。仍是模块内私有——理由见 shiftMonth 的注释
 * （抽公共模块会动 brief 契约基线）。
 */
function dateParts(raw: string): { year: number; month: number; day: number } | undefined {
  const text = raw.trim()
  let match = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?:[ T].*)?$/.exec(text)
  let year: number, month: number, day: number
  if (match) {
    year = Number(match[1])
    month = Number(match[2])
    day = match[3] ? Number(match[3]) : 1
  } else {
    match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T].*)?$/.exec(text)
    if (!match) return undefined
    month = Number(match[1])
    day = Number(match[2])
    year = Number(match[3])
  }
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2200) return undefined
  return { year, month, day }
}

function dateValue(raw: string): number | undefined {
  const parts = dateParts(raw)
  if (!parts) return undefined
  return Date.UTC(parts.year, parts.month - 1, parts.day)
}

interface DateRange {
  min: string
  max: string
  count: number
}

/**
 * 一列是否整列都是日期、以及它的时间范围。
 * 里面有一个非空值不像日期就返回 undefined——宁可不给时间轴，
 * 也不要把订单号（20240101）当成时间序列。
 */
function dateRangeOf(dataset: Dataset, index: number): DateRange | undefined {
  let minTime = Infinity
  let maxTime = -Infinity
  let minRaw = ''
  let maxRaw = ''
  let matched = 0
  for (const row of dataset.rows) {
    const raw = (row[index] ?? '').trim()
    if (raw === '') continue
    const time = dateValue(raw)
    if (time === undefined) return undefined
    matched += 1
    if (time < minTime) {
      minTime = time
      minRaw = raw
    }
    if (time > maxTime) {
      maxTime = time
      maxRaw = raw
    }
  }
  if (matched < 2) return undefined
  return { min: minRaw, max: maxRaw, count: matched }
}

/**
 * 按月汇总（只取最近 24 个点）：趋势 / 季节性分析的基础。
 * 没有这个，模型只能对着前 15 行样本说"数据在涨"。
 */
function monthlySeries(
  dataset: Dataset,
  dateIndex: number,
  valueIndex: number,
  pointLimit: number,
): { label: string; sum: number; count: number }[] | undefined {
  const buckets = new Map<string, { sum: number; count: number }>()
  for (const row of dataset.rows) {
    const raw = (row[dateIndex] ?? '').trim()
    if (raw === '') continue
    const parts = dateParts(raw)
    if (!parts) continue
    const value = parseNumber(row[valueIndex] ?? '')
    if (value === undefined) continue
    const key = `${parts.year}-${String(parts.month).padStart(2, '0')}`
    const bucket = buckets.get(key) ?? { sum: 0, count: 0 }
    bucket.sum += value
    bucket.count += 1
    buckets.set(key, bucket)
  }
  if (buckets.size < 3) return undefined
  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .slice(-pointLimit)
    .map(([label, bucket]) => ({ label, sum: bucket.sum, count: bucket.count }))
}

/**
 * 数据摘要。设计原则：**模型能引用的数字必须来自这里**。
 *
 * 旧摘要只给列级 min/max/mean/median 和前 15 行样本，而报告类型要求
 * "按月找拐点""按渠道排序""箱须之外几个 IQR"——模型只能拿 15 行样本硬算，
 * 或者照抄反例里的数字。现在补上：分位数与合计、文本列基数、时间范围、
 * 一个主分组维度的全量聚合、月度序列、数值列相关性。
 */
/**
 * 列名即时间轴的月度序列：**转置宽表**专用。
 *
 * 工程监测数据常见这种形态：时间是列名（`2020-07-12`、`2020-07-21`…），
 * 一行一个监测点，一列一个日期的水位值。monthlySeries 只在**单元格**里找日期列，
 * 对这种表完全失效——而趋势恰恰是这类数据最核心的信息（实测一份 787 列的
 * 「地下空间水位汇总表」就是这样，旧逻辑下 monthly 直接为空）。
 *
 * 判定：≥12 个列名是日期形态。同月的列并成一个月度点（取**均值**——
 * 每日水位求和无意义），避免 30 个日序列把摘要撑爆。
 */
export function monthlyFromColumnNames(
  dataset: Dataset,
  pointLimit: number,
): { label: string; sum: number; count: number }[] | undefined {
  const DATE_COL = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/
  const dateCols: { index: number; month: string }[] = []
  for (let index = 0; index < dataset.columns.length; index += 1) {
    const match = DATE_COL.exec(dataset.columns[index].trim())
    if (!match) continue
    const month = Number(match[2])
    if (month < 1 || month > 12) continue
    dateCols.push({ index, month: `${match[1]}-${String(month).padStart(2, '0')}` })
  }
  if (dateCols.length < 12) return undefined

  const buckets = new Map<string, { total: number; days: number }>()
  for (const row of dataset.rows) {
    for (const col of dateCols) {
      const value = parseNumber(row[col.index] ?? '')
      if (value === undefined) continue
      const bucket = buckets.get(col.month) ?? { total: 0, days: 0 }
      bucket.total += value
      bucket.days += 1
      buckets.set(col.month, bucket)
    }
  }
  if (buckets.size < 3) return undefined
  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .slice(-pointLimit)
    .map(([label, bucket]) => ({
      label,
      sum: bucket.days > 0 ? bucket.total / bucket.days : 0,
      count: bucket.days,
    }))
}

export function buildDatasetBrief(dataset: Dataset): string {
  // 统计口径：有全量统计就用它（代表源文件全部行），否则退回当前行。
  // 导入时为了塞进 localStorage 只留前 10000 行，直接用 summarize(dataset)
  // 会让 100 万行的文件只反映出前 1 万行——那不是"全量结论"，是失真的结论。
  const full = dataset.fullStats
  const stats = full ? full.columns : summarize(dataset)
  // 摘要预算：所有截断点都按它来，不再用一排硬编码常量
  const budget = planBriefBudget(dataset)
  const numeric = stats.filter((stat) => stat.type === 'number')
  const text = stats.filter((stat) => stat.type === 'text')

  // 日期列只扫一次：列循环、分组维度选择、月度序列都要用
  const dateRanges = new Map<number, DateRange>()
  for (let index = 0; index < dataset.columns.length; index += 1) {
    if (dataset.columnTypes[index] !== 'text') continue
    const range = dateRangeOf(dataset, index)
    if (range) dateRanges.set(index, range)
  }
  // 日期列与分组维度提前定：极值定位要把「哪一行」翻译成「哪个对象、哪一期」。
  // 分组维度是日期列时不能当维度用（每个日期只出现一次，分组等于没分组）
  const defaultCategory = pickDefaultColumns(dataset).category
  const groupIndex = dateRanges.has(defaultCategory) ? -1 : defaultCategory
  const dateIndex = [...dateRanges.keys()][0] ?? -1

  // 规模行要说清"统计基于多少行"：截断过的文件，统计基于全量而行本只留了一部分
  const statsRows = full ? full.validRows : dataset.rows.length
  const sourceRows = full ? full.totalRows : dataset.rows.length
  const scopeNote =
    full && full.totalRows > dataset.rows.length
      ? `（源文件 ${sourceRows.toLocaleString('zh-CN')} 行，已截断至 ${dataset.rows.length.toLocaleString('zh-CN')} 行保存；下列统计基于**全部 ${statsRows.toLocaleString('zh-CN')} 个有效行**，样本只展示前若干行）`
      : ''
  const lines: string[] = [
    `数据来源：${dataset.name}`,
    `规模：${dataset.rows.length} 行 × ${dataset.columns.length} 列（数值列 ${numeric.length} 个，文本列 ${text.length} 个）${scopeNote}`,
    '',
    '列清单：',
  ]

  // 宽表保护：疫情表那种 300 列的宽表逐列罗列会把 prompt 撑到几万字——
  // 既烧 token 又把真正该看的列淹掉。列数超限时优先保留「能分析的」：
  // 非 ID 的数值列 + 分组特征文本列，ID / 索引列只在计数里提一句。
  const listed = stats.length > budget.maxColumns ? pickBriefColumns(stats, budget.maxColumns) : stats
  if (listed.length < stats.length) {
    lines.push(
      `（共 ${stats.length} 列，下面列 ${listed.length} 列——优先列数值列与分类列，` +
        `${stats.length - listed.length} 个 ID / 索引 / 编号类列略过）`,
    )
  }
  const indexOf = new Map(stats.map((stat, index) => [stat, index]))
  for (const stat of listed) {
    // ID / 索引列：保留"有这一列"的信息，但不给详细统计——
    // 自增行号、订单号对模型没有分析价值，逐列罗列只是白烧 token
    if (looksLikeIdColumn(stat.name)) {
      lines.push(`- ${stat.name}（${stat.type === 'number' ? '数值' : '文本'}，标识列，略过统计）`)
      continue
    }
    if (stat.type === 'number') {
      // 分位数与合计都要给：报告类型会要求"箱须之外几个 IQR""合计多少"，
      // 只给 min/max 的话模型只能编
      // compact 模式省略 P25/P75：宽表时每列省 12 字，几十列就是几百字
      const quartiles =
        budget.detail === 'full'
          ? `，P25 ${formatNumber(stat.p25 ?? 0)}，中位数 ${formatNumber(stat.median ?? 0)}，P75 ${formatNumber(stat.p75 ?? 0)}，`
          : `，中位数 ${formatNumber(stat.median ?? 0)}，`
      lines.push(
        `- ${stat.name}（数值）：有效样本 ${stat.count}${stat.missing > 0 ? `（${stat.missing} 个空值或不可解析）` : ''}，` +
          `最小 ${formatNumber(stat.min ?? 0)}${quartiles}` +
          `最大 ${formatNumber(stat.max ?? 0)}，均值 ${formatNumber(stat.mean ?? 0)}，` +
          `合计 ${formatNumber(stat.sum ?? 0)}`,
      )
    } else {
      const top = (stat.topValues ?? [])
        .slice(0, 3)
        .map((item) => `${item.value}(${item.count})`)
        .join('、')
      const distinct = stat.distinct === undefined ? '' : `，${stat.distinct} 个不同值`
      lines.push(
        `- ${stat.name}（文本）：非空 ${stat.count}${stat.missing > 0 ? `（${stat.missing} 个空值）` : ''}${distinct}，高频值：${top || '无'}`,
      )
      const columnIndex = indexOf.get(stat)
      const range = columnIndex === undefined ? undefined : dateRanges.get(columnIndex)
      // 时间范围是趋势 / 季节性分析的前提：不给的话模型会猜年份
      if (range) lines.push(`  时间范围：${range.min} ~ ${range.max}（${range.count} 个非空值）`)
    }
  }

  // 极值定位：把「哪一列的哪个数最大」升级成「最大的是哪个对象、在哪一期、第几行」。
  //
  // 为什么单独一段而不是塞进列清单：列清单已经很长（宽表几十行），
  // 塞进去模型会读漏；而定位信息是**跨列**的可引用事实——
  // 对比评估要「头部是谁」、异常排查要「出现在哪一行」、监测总结要「历史最大发生在何时」，
  // 三类报告类型都要它。放在一起也便于统一声明口径。
  //
  // 口径优先级：导入时算好的全量定位 > 未截断时现场算 > 截断但没有全量定位时**不给**。
  // 第三种情况不能拿截断后的行去定位——那会指向一个不是真正极值的行，
  // 与列统计里的全量最大值直接矛盾（自相矛盾比没有信息更糟）。
  // 多块拼接提示：必须放在极值定位**之前**——后者只统计主块，
  // 不先说明"这张表有两组数据"，读者（和模型）无法理解为什么统计口径少了一半行。
  const blocks = detectRowBlocks(dataset, groupIndex)
  if (blocks) {
    lines.push(
      '',
      `数据结构提示：「${blocks.labelColumn}」列有 ${blocks.labeled} 行有对象名，另有 ${blocks.shifted} 行该列为空、` +
        `对象名写在了相邻列「${dataset.columns[groupIndex + 1]}」里。这是**拼进同一张表的另一组数据**，` +
        `两组共用后面的列但口径可能不同（例如一组存绝对量、一组存变化量）。` +
        `做统计、极值比较、分组对比时必须**分开说明**，不要把两组混成一个总数或一个最大值；` +
        `下面的极值定位只统计「${blocks.labelColumn}」列非空的那 ${blocks.labeled} 行。`,
    )
  }

  const truncatedWithoutLocations = full !== undefined && full.totalRows > dataset.rows.length
  const extremes =
    full?.extremes ??
    (truncatedWithoutLocations
      ? undefined
      : computeExtremes(dataset, groupIndex >= 0 ? groupIndex : -1, dateIndex))
  if (extremes && extremes.length > 0) {
    lines.push(
      '',
      '关键数值列的极值定位（全量口径，行号按数据行计、不含表头；与上面的列统计同口径）：',
    )
    for (const pair of extremes) {
      const where = (spot: ExtremeLocation) => {
        const parts = [`第 ${spot.row} 行`]
        if (spot.group !== undefined) parts.push(spot.group)
        // 宽表：列名就是观测日；普通表：日期在单元格里。两者都给出，读的人自己认
        if (spot.column !== undefined) parts.push(spot.column)
        if (spot.date !== undefined) parts.push(spot.date)
        return `${formatNumber(spot.value)}（${parts.join('，')}）`
      }
      const high = pair.max === undefined ? '' : `最大 ${where(pair.max)}`
      const low = pair.min === undefined ? '' : `最小 ${where(pair.min)}`
      lines.push(`- ${pair.column}：${[high, low].filter(Boolean).join('；')}`)
      // 宽表的「量值较大点位清单」：专业监测报告的核心一张表
      if (pair.top && pair.top.length > 1) {
        lines.push(
          `  量值最大的前 ${pair.top.length} 个观测：` +
            pair.top.map((spot) => where(spot)).join('、'),
        )
      }
    }
  }

  const valueIndex = numeric.findIndex((stat) => !looksLikeIdColumn(stat.name))
  const resolvedValue = valueIndex >= 0 ? stats.indexOf(numeric[valueIndex]) : -1

  // 月度序列：有日期列就按「YYYY-MM」汇总主数值列（最多 24 个点）。
  // 趋势 / 季节性判断全靠它；没有的话模型会拿前 15 行样本当时间序列。
  // 时间轴优先从单元格找；找不到再试「列名即时间轴」（转置宽表）
  const cellSeries =
    dateIndex >= 0 && resolvedValue >= 0
      ? monthlySeries(dataset, dateIndex, resolvedValue, budget.monthlyPoints)
      : undefined
  const columnSeries = cellSeries ? undefined : monthlyFromColumnNames(dataset, budget.monthlyPoints)
  const series = cellSeries ?? columnSeries
  if (series) {
    const points = series
      .map((point) => `${point.label} ${formatNumber(point.sum)}`)
      .join('、')
    // 列名时间轴给的是月度**均值**，标题必须说清，别让模型当成月度合计
    const label = columnSeries
      ? '按月均值（列名即日期的宽表，取当月各日均值）'
      : `按月汇总（${dataset.columns[resolvedValue]}，最近 ${series.length} 个月）`
    lines.push('', `${label}：${points}`)

    // 峰值 / 谷值 / 首尾：趋势报告的「拐点在哪」全靠这几个定位。
    // 不给的话模型只能从一长串月份里目测，实测目测错过真实峰值月。
    // 口径必须写清——这一行与上面的逐月值是同一个口径（月度汇总或月度均值），
    // 与「列统计的最大值」不是一回事（后者是单行极值，前者是整月合计）。
    if (series.length >= 3) {
      const peak = series.reduce((best, point) => (point.sum > best.sum ? point : best))
      const trough = series.reduce((worst, point) => (point.sum < worst.sum ? point : worst))
      const total = series.reduce((sum, point) => sum + point.sum, 0)
      const first = series[0]
      const last = series[series.length - 1]
      const share = total !== 0 ? `（占这 ${series.length} 个月合计的 ${((peak.sum / total) * 100).toFixed(1)}%）` : ''
      const change =
        first.sum !== 0
          ? `首月 ${first.label} ${formatNumber(first.sum)} → 末月 ${last.label} ${formatNumber(last.sum)}，` +
            `${last.sum >= first.sum ? '+' : ''}${(((last.sum - first.sum) / Math.abs(first.sum)) * 100).toFixed(1)}%`
          : `首月 ${first.label} ${formatNumber(first.sum)} → 末月 ${last.label} ${formatNumber(last.sum)}`
      lines.push(
        `月度极值（与上面同口径）：峰值 ${peak.label} ${formatNumber(peak.sum)}${share}，` +
          `谷值 ${trough.label} ${formatNumber(trough.sum)}；${change}`,
      )
    }

    // **月度环比**：相邻两个月的变化率。
    //
    // 为什么必须有：report-cases 的医疗范式明确要求「环比看短期波动是否异常，
    // 同比排除季节因素看真实变化，只用当月汇总判断不出变化是趋势还是偶然」，
    // 物流范式要求「用全年均值讲履约时效会掩盖旺季失控」。而 DERIVED_NOUN
    // 早就把「环比」认作派生词——设计上预期报告会写它，brief 却从未供给。
    // 实测后果是**双向失效**：报告写「2018-12 环比下降 29.2%」（真实方向反过来说）
    // 关系校验抓不到；写「环比上升 99.9%」（完全编造）数字溯源也抓不到。
    //
    // 与「月度极值」行的分工：那行只给首尾两点，中间怎么走的没有——
    // 而「旺季失控」「连续两月回落」这类判断要的正是中间过程。
    //
    // 体量：每点一行约 30 字，monthlyPoints 最多 36 → 约 1,000 字。
    // 不计入 TIME_DIM_MAX_CELLS：那个预算管的是「组 × 期」的分组时段，
    // 这里是全量序列的派生；从它出会挤掉月度 × 维度的窗口，而窗口长度
    // 是那个段的命门（见 TIME_DIM_MAX_CELLS 注释）。
    if (series.length >= 3) {
      // 只取最近 MONTHLY_MOM_MAX 条（见常量注释：全量会随 monthlyPoints 线性涨）
      const momStart = Math.max(1, series.length - MONTHLY_MOM_MAX)
      lines.push(
        '',
        `月度环比（与上面同口径；本月 = (本月 - 上月) ÷ |上月|，符号表示方向；` +
          `只列最近 ${series.length - momStart} 个月，更早的对照上面的逐月值）：`,
      )
      for (let index = momStart; index < series.length; index += 1) {
        const previous = series[index - 1]
        const current = series[index]
        if (previous.sum === 0) continue
        const change = ((current.sum - previous.sum) / Math.abs(previous.sum)) * 100
        lines.push(
          `  ${current.label} 环比：${change >= 0 ? '+' : ''}${change.toFixed(1)}%` +
            `（${formatNumber(previous.sum)} → ${formatNumber(current.sum)}）`,
        )
      }
    }
  }

  // 数据质量：数据质量报告类型要求"总体评分 + 分类问题"，摘要不给分数，
  // 模型只能编一个（测试里就编出过 91.9 分）。
  const quality = analyzeQuality(dataset)
  const score = scoreQuality(dataset)
  const problems: string[] = []
  if (quality.duplicateRows > 0) problems.push(`重复行 ${quality.duplicateRows} 行`)
  for (const item of quality.worstColumns) {
    problems.push(`${item.column} 空值 ${(item.emptyRate * 100).toFixed(1)}%`)
  }
  // "不可解析"不进入空值率（它不等于空），但会让统计分母变小，必须单独说
  const unparsable = stats
    .filter((stat) => stat.type === 'number' && stat.missing > 0)
    .sort((a, b) => b.missing - a.missing)
    .slice(0, 3)
  if (unparsable.length > 0) {
    problems.push('数值列有无法解析的单元格：' + unparsable.map((stat) => `${stat.name} ${stat.missing} 个`).join('、'))
  }
  // 一致性与常量列：质量报告类型的「一致性 / 分布合理性」两维要的就是这些
  if (quality.consistency.length > 0) {
    for (const issue of quality.consistency) {
      const forms = issue.forms.map((form) => `${form.shape} ${form.count} 个`).join('、')
      problems.push(`${issue.column} 书写形态不统一（${forms}）`)
    }
  }
  if (quality.constantColumns.length > 0) {
    problems.push(`常量列（全表同一取值，分组无效）：${quality.constantColumns.join('、')}`)
  }
  lines.push(
    '',
    `数据质量（全量）：完整性 ${score.dimensions[0].value} / 100，唯一性 ${score.dimensions[1].value} / 100，` +
      `综合 ${score.average} / 100；${problems.length > 0 ? problems.join('；') : '无空值、无重复行'}`,
  )

  // 异常值：异常排查类型要求"超出箱须几个 IQR、出现在哪一行"，摘要此前只有 P25/P75，
  // 行号完全没有——模型只能编。这里直接给可引用的检测结果。
  // 按"最极端那个值偏离多少 IQR"排序，而不是按列顺序：
  // 右偏的销售额列会一次标出上千个轻微出界值，把真正值得看的列挤出前 3。
  const outliers = detectAllOutliers(dataset)
    .sort((a, b) => b.outliers[0].deviation - a.outliers[0].deviation)
    .slice(0, budget.outlierColumns)
  if (outliers.length > 0) {
    lines.push(
      '',
      '异常值（IQR 1.5 倍口径，全量；行号按数据行计，不含表头。注意：右偏分布下 IQR 会标出较多高值，' +
        '"异常个数多"不等于数据有问题，要结合业务判断）：',
    )
    for (const report of outliers) {
      const first = report.outliers[0]
      lines.push(
        `- ${report.column}：${report.outliers.length} 个，最极端 ${formatNumber(first.value)}` +
          `（${first.bound === 'high' ? '偏高' : '偏低'} ${first.deviation.toFixed(1)} 个 IQR，第 ${first.rowIndex + 1} 行）；` +
          `正常区间 ${formatNumber(report.lower)} ~ ${formatNumber(report.upper)}`,
      )
    }
  } else {
    lines.push('', '异常值（IQR 1.5 倍口径，全量）：未发现异常值。')
  }

  // 数据异常自动扫描：把「哪一期变差了、谁贡献的」算成**确定性事实**，
  // 不再让模型从列统计里自己猜哪里不正常。
  //
  // 为什么单独一段、不并进上面的 IQR 异常值：后者是**单点离群**
  // （第 N 行 8 万，超出箱须 3 个 IQR），这里是**时序与结构突变**
  // （这个月为什么突然变差、构成怎么换的）。前者答不了后者，
  // 而后者才指向要动手查的东西——Tableau Pulse 的「华东区较前 30 日
  // 均值下降 8.3%，主要由上海、杭州贡献」正是这一层。
  //
  // 位置必须在白名单**之前**：detail 里的每个数字都要能被
  // `<allowed_numbers>` 收进去，否则模型的正当引用会被校验器判成
  // "未溯源"——那是误报，比漏报更伤（白名单从上方全部统计文本正则提取）。
  //
  // 高危项写成**必须回应**：这段的产出如果不能改变报告内容，它就只是
  // 一段漂亮的说明文字。要求"要么写进正文、要么说明为什么不写"，
  // 把它从"可选信息"变成"待办事项"。
  // 分组聚合：报告类型普遍要求"分渠道 / 分区域对比"，只给列级统计是答不了的。
  //
  // 维度选择直接复用 pickDefaultColumns 的打分口径（不再另写一套）：
  // 早先这里用「基数 2–12 + 业务词加分」，实测一份 67 行 × 787 列的地下空间监测表，
  // 32 个监测点的 `点号` 因 32 > 12 被排除，最后选中只有 2 个取值的 `757`——
  // 分组等于没分组。现在与默认列选择同源（groupIndex 在函数开头算好），两边不会打架。
  //
  // **给多个维度**：只给一个分组维度是"报告写不详细"的直接原因。
  // 参照一份 16 章的人工监测总结报告，它的表 3-1 是 18 个监测项目 × 9 列指标——
  // 详细度来自"多个维度各自都有数"，不是来自把少数几个数说得很长。
  // 现在按信息量取前几个维度（主维度优先），每个都给主数值列的求和 + 单组均值。
  // 单组均值必须给：总量排名与单均排名经常相反（实测 superstore 的 Consumer
  // 占 50.6% 但单均最低），只给总和会让模型永远讲不出这个反转。
  if (groupIndex >= 0 && resolvedValue >= 0) {
    const extraDims = pickExtraDimensions(dataset, groupIndex, budget.groupDimensions)
    // 第二指标：只给主指标分组，报告就永远答不了「哪个品类赚钱」——
    // 实测 superstore 只能讲 Sales 排名，讲不了利润率，因为 Profit 没有分组数据。
    //
    // 挑法不是"列序第二个"：那会拿到 Quantity（件数）这类附属量，它只能算单均件数，
    // 而 Profit 才能算利润率，价值高一档。改成在**可用样本接近主指标的非 ID 数值列**
    // 里取列序最后一个—— Profit 缺 65 行（99.35%）仍算可用，因此能被选上；
    // 缺一半的列取不到，避免了"第二指标只有三分之一组有数据"的尴尬。
    const mainStat = numeric[valueIndex]
    const usableSecond = numeric.filter(
      (stat) =>
        !looksLikeIdColumn(stat.name) &&
        stats.indexOf(stat) !== resolvedValue &&
        (stat.count ?? 0) >= (mainStat?.count ?? 0) * 0.9,
    )
    const secondValue =
      usableSecond.length > 0 ? stats.indexOf(usableSecond[usableSecond.length - 1]) : -1

    for (const dim of [groupIndex, ...extraDims]) {
      const grouped = aggregateBy(dataset, dim, resolvedValue, 'sum', budget.groupTopN)
      if (grouped.length < 2) continue
      lines.push(
        '',
        `按「${dataset.columns[dim]}」分组求和（${dataset.columns[resolvedValue]}，全量数据；` +
          `末列为单组均值＝该组合计 ÷ 该组行数）：`,
      )
      for (const item of grouped) {
        const share = Number.isFinite(item.share) ? `（${(item.share * 100).toFixed(1)}%）` : ''
        // 每组行数必须给：对比评估类型要求"各组样本量"，8 行与 3,200 行的占比不能同等对待
        lines.push(
          `- ${item.label}：合计 ${formatNumber(item.value)}${share}，${item.count} 行` +
            `，单组均值 ${formatNumber(item.count > 0 ? item.value / item.count : 0)}`,
        )
      }

      // 同一维度的第二指标：有了它才能算各组利润率（利润 ÷ 销售额），
      // 而"卖得最多的品类赚不赚钱"是这类数据最常被问到的下一个问题
      if (secondValue >= 0) {
        const second = aggregateBy(dataset, dim, secondValue, 'sum', budget.groupTopN)
        // 只列**主指标里也出现过**的标签：第二指标可能因缺失值少几组，
        // 硬凑会把没有数据的组也列出来，模型照着写就是编造
        const byLabel = new Map(second.map((item) => [item.label, item]))
        const matched = grouped.flatMap((item) => {
          const found = byLabel.get(item.label)
          return found === undefined ? [] : [{ label: found.label, value: found.value, count: found.count }]
        })
        if (matched.length >= 2) {
          lines.push('', `按「${dataset.columns[dim]}」分组求和（${dataset.columns[secondValue]}，全量数据）：`)
          for (const item of matched) {
            lines.push(`- ${item.label}：合计 ${formatNumber(item.value)}，${item.count} 行`)
          }
        }
      }

      // **双指标派生段**：把同一维度的两个指标合成一组可直接引用的派生值。
      //
      // 为什么必须有：只有两段独立的分组求和时，"各组利润率"要模型自己拿两个段的
      // 数相除才能得到——它经常不算，于是报告只能罗列"销售额 X、利润 Y"，
      // 答不了最常被问的那句"哪个组更赚钱"。而程序这边也因为摘要里没有利润率，
      // 无法校验「A 的利润率高于 B」这类断言的方向（上一轮实测踩过：方向写反了，
      // 三个校验器全部放行）。
      //
      // 这里把派生值**算好喂进去**，两边同时解决：模型能直接引用，校验器能提取
      // 「标签·利润率」验方向。
      if (secondValue >= 0) {
        const second = aggregateBy(dataset, dim, secondValue, 'sum', budget.groupTopN)
        const secondByLabel = new Map(second.map((item) => [item.label, item]))
        const derived = grouped.flatMap((item) => {
          const other = secondByLabel.get(item.label)
          if (other === undefined || other.value === 0) return []
          return [{ label: item.label, primary: item.value, second: other.value, rows: item.count }]
        })
        if (derived.length >= 2) {
          lines.push(
            '',
            `按「${dataset.columns[dim]}」分组的双指标派生` +
              `（${dataset.columns[resolvedValue]} 与 ${dataset.columns[secondValue]}，全量数据）：`,
          )
          for (const item of derived) {
            const ratio = (item.second / item.primary) * 100
            const primaryMean = item.rows > 0 ? item.primary / item.rows : 0
            const secondMean = item.rows > 0 ? item.second / item.rows : 0
            lines.push(
              `- ${item.label}：利润率 ${ratio.toFixed(1)}%` +
                `（${formatNumber(item.second)} ÷ ${formatNumber(item.primary)}）` +
                `，主指标单均 ${formatNumber(primaryMean)}，第二指标单均 ${formatNumber(secondMean)}` +
                `，${item.rows} 行`,
            )
          }
        }
      }
    }
  }

  // **年度 × 维度**：每个分组维度按年给主指标合计。
  //
  // 分组合计是全期的，答不了「这个组是长期如此，还是某一段时间变差」——而这是最影响
  // 处置方式的区分。实测第 9 章自己把这条列进了「答不了的问题」：
  // 「Furniture 是长期如此还是某段时间变差？本章的合计是全期的，没有时间维度。
  //  若它是某一年变差的，处置方式完全不同。需要按年 × 品类的利润汇总。」
  //
  // 给前 3 个维度。2 个不够——实测第一版只给 2 个时，Segment 与 Region 占了名额，
  // 而参照报告与用户最关心的「品类」维度排不进来，第 9 章那条「Furniture 是长期如此
  // 还是某段时间变差」仍然答不了。
  //
  // **必须按体量筛**：实测某样本（组多 × 年多）这段独自涨到 3 万字，把整份 brief
  // 撑爆——它绕过了 planBriefBudget 的分层配额。两个上限：单维度组数（行太长读不了）
  // 与「组 × 年」条目数（约 900 字封顶）。
  // 单维度 60 是过宽的：上限按「组 × 年」条目数算，3 个维度各 60 就是 180 条。
  // 年度段本来就便宜（4 年 × 3 组 = 12 条/维度），30 对真实数据没有影响，
  // 只是把极端情形（15 组 × 10 年）从 150 条压到 30 条。
  const YEAR_DIM_MAX_GROUPS = 12
  const YEAR_DIM_MAX_CELLS = 30
  let timeCells = 0
  if (dateIndex >= 0 && resolvedValue >= 0) {
    const yearDims = [groupIndex, ...pickExtraDimensions(dataset, groupIndex, budget.groupDimensions)]
      .map((dim) => ({ dim, rows: yearByDimension(dataset, dateIndex, dim, resolvedValue) }))
      .filter((item) => item.rows.length >= 2 && item.rows.length <= YEAR_DIM_MAX_GROUPS)
      .filter((item) => item.rows.length * item.rows[0].years.length <= YEAR_DIM_MAX_CELLS)
      .slice(0, 3)
    for (const item of yearDims) {
      lines.push(
        '',
        `按「${dataset.columns[item.dim]}」分组的年度走势` +
          `（${dataset.columns[resolvedValue]} 合计，全量数据；每组一行、行内各年）：`,
      )
      for (const row of item.rows) {
        const years = row.years.map((y) => `${y.year} 年 ${formatNumber(y.value)}`).join('、')
        lines.push(`- ${row.label}：${years}`)
        timeCells += row.years.length
      }
    }
  }

  // **月度 × 维度**：每个分组维度按月给主指标合计。
  //
  // 与年度 × 维度的分工：年度回答「这个组是哪一年变差的」，月度回答「是哪个月
  // 开始变差的」。后者才指向动作——「今年差」和「3 月起差"要查的东西完全不同
  // （是促销节奏、是某批货、还是季节性）。brief 里已有的「按月汇总」段是全量
  // 月度序列，没有分组，答不了这个问题。
  //
  // 体量比年度段危险得多：24 个月 × 3 组 = 72 个条目，年度同规模只有 12 个。
  // 所以三重上限——组数、月数、以及**条目数**（组 × 月）。条目数超限时不砍组，
  // 而是把月份收到最近若干个月：「最近变差」比「三年前变差」更常是要动手的那件，
  // 且趋势类报告讲的是当下该做什么。
  const MONTH_DIM_MAX_GROUPS = 8
  const MONTH_DIM_MAX_MONTHS = 18
  if (dateIndex >= 0 && resolvedValue >= 0) {
    const candidates = [groupIndex, ...pickExtraDimensions(dataset, groupIndex, budget.groupDimensions)]
      .map((dim) => {
        const rows = monthByDimension(dataset, dateIndex, dim, resolvedValue)
        const months = Math.max(...rows.map((row) => row.months.length), 0)
        return { dim, rows, months }
      })
      .filter((item) => item.rows.length >= 2 && item.rows.length <= MONTH_DIM_MAX_GROUPS)
    if (candidates.length > 0) {
      // **额度按剩下的给**：两个时间维度段共享 TIME_DIM_MAX_CELLS，年度段先用，
      // 月度拿剩余的。各设上限会叠加——实测那样 superstore 年度 40 条 + 月度 114 条
      // = 154 条、2,883 字，把 brief 推过预算近一倍。
      // 维度数也随额度退：额度不够两个维度各拿 12 条时，只给一个维度、把窗口留长。
      // 窗口长度是这个段的命门——只给 4 个月的话，「哪个月开始变差」照样答不了。
      const left = Math.max(0, TIME_DIM_MAX_CELLS - timeCells)
      const dims = left >= 24 ? 2 : 1
      const perDim = Math.floor(left / dims)
      const monthDims = candidates
        .slice(0, dims)
        .map((item) => {
          // perDim 是**条目**额度（组 × 月），keep 是**月数**，两者差一个组数。
          // 漏除会静默超标：3 组拿 18 个月 = 54 条，而额度只有 28——
          // 实测那样总条目冲到 166、时间段 3,091 字，共享预算形同没设。
          const keep = Math.min(
            item.months,
            MONTH_DIM_MAX_MONTHS,
            Math.max(3, Math.floor(perDim / item.rows.length)),
          )
        // 截到最近的 keep 个月：以全部月份里最晚的那个月为终点回退，
        // 免得各组按自己的最后一个月截（那样组与组的月份窗口不一致，读表会读错）。
        const last = item.rows.reduce((max, row) => {
          const tail = row.months[row.months.length - 1]?.month ?? ''
          return tail > max ? tail : max
        }, '')
        const windowStart = shiftMonth(last, -(keep - 1))
        const rows = item.rows.map((row) => ({
          label: row.label,
          months: row.months.filter((m) => m.month >= windowStart),
        }))
        return { dim: item.dim, rows, keep }
      })
      for (const item of monthDims) {
        lines.push(
          '',
          `按「${dataset.columns[item.dim]}」分组的月度走势` +
            `（${dataset.columns[resolvedValue]} 合计，全量数据；每组一行、行内各月，` +
            `取最近 ${item.keep} 个月）：`,
        )
        for (const row of item.rows) {
          const months = row.months.map((m) => `${m.month} ${formatNumber(m.value)}`).join('、')
          lines.push(`- ${row.label}：${months}`)
        }
      }
    }
  }

  // 年度汇总：月度序列只覆盖最近 24 个月，跨年度的总量对比讲不了。
  // 「哪一年是峰值年、同比差多少」是趋势类报告的基本盘，没有它就得上探到
  // 更长的历史或者用样本行猜——两者都是错的。
  if (dateIndex >= 0 && resolvedValue >= 0) {
    const yearly = yearlySeries(dataset, dateIndex, resolvedValue)
    if (yearly.length >= 2) {
      lines.push('', `按年汇总（${dataset.columns[resolvedValue]}，全量数据）：`)
      const total = yearly.reduce((sum, item) => sum + item.value, 0)
      for (const item of yearly) {
        const share = total !== 0 ? `（${((item.value / total) * 100).toFixed(1)}%）` : ''
        lines.push(`- ${item.label} 年：合计 ${formatNumber(item.value)}${share}，${item.count} 行`)
      }
      // 相邻年同比：趋势章要的"变化前后差多少"在这里。
      // 「同比」二字必须写出来——与下面的月度环比对仗，模型才知道这两个是
      // 一对（同比排季节、环比看短期）。此前只写「2015 → 2016：+9.2%」，
      // 没有词面可抓，校验器也就无从提取（实测年度同比一个都提不到）。
      for (let index = 1; index < yearly.length; index += 1) {
        const previous = yearly[index - 1]
        const current = yearly[index]
        if (previous.value === 0) continue
        const change = ((current.value - previous.value) / Math.abs(previous.value)) * 100
        lines.push(
          `  ${current.label} 年同比：${change >= 0 ? '+' : ''}${change.toFixed(1)}%` +
            `（${formatNumber(previous.value)} → ${formatNumber(current.value)}）`,
        )
      }
    }
  }

  // 其余工作表：同一文件里的其他监测项 / 明细表。这是多 sheet 文件的信息主体——
  // 参照的 12.3 万字监测报告来自 21 张表，旧实现只读第一张，其余 20 张连提都没提。
  // 概要里给的是「行数 + 列清单 + 数值列量级 + 文本列分组结构」，够每张表独立成章。
  if (dataset.extraSheets !== undefined && dataset.extraSheets.length > 0) {
    lines.push('', `其他工作表（同一文件共 ${dataset.extraSheets.length + 1} 张，此处为除主表外的概要）：`)
    // 表数与每表长度都要限：监测文件动辄 20+ 张、单张上千列，不限会把 brief
    // 撑到十几万字——那不是"信息多"，是直接把上下文撑爆（实测 19 张 = 14.8 万字）。
    const listed = dataset.extraSheets.slice(0, EXTRA_SHEETS_MAX)
    for (const sheet of listed) {
      // 宽表（测点 × 观测日期）换个说法：讲"多少个测点、多少个观测日期、跨度多久"，
      // 而不是把上千个日期列名列出来——那对模型没有任何信息量。
      const shape =
        sheet.dateColumns > sheet.columns.length
          ? `${sheet.rows} 个测点 × ${sheet.dateColumns} 个观测日期` +
            (sheet.dateRange !== undefined ? `（${sheet.dateRange[0]} ~ ${sheet.dateRange[1]}）` : '')
          : `${sheet.rows} 行 × ${sheet.columns.length} 列（${sheet.columns.join('、')}）`
      const numeric = sheet.numeric
        .map((item) => `${item.name} 均值 ${formatNumber(item.mean)}、范围 ${formatNumber(item.min)} ~ ${formatNumber(item.max)}`)
        .join('；')
      const groups = sheet.groups
        .map((item) => `${item.column} 前几位 ${item.top.map((top) => `${top.label} ${top.count} 行`).join('、')}`)
        .join('；')
      lines.push(
        `- 「${sheet.name}」：${shape}` +
          (numeric !== '' ? `；${numeric}` : '') +
          (groups !== '' ? `；${groups}` : ''),
      )
    }
    if (dataset.extraSheets.length > listed.length) {
      lines.push(`- …另有 ${dataset.extraSheets.length - listed.length} 张表未列出（结构类似或信息量较低）`)
    }
    lines.push(
      '（这些表与主表是同一份监测 / 业务记录的不同切面：可以各自独立成章，' +
        '也可以与主表做交叉印证。引用时只能引用上面给出的数，不要推测没给的行级明细。）',
    )
  }

  // 维度交叉：两个维度各自分组只能讲单维度的结论，
  // 而"哪个区域卖得多"和"哪个区域卖得好"往往不是同一批格子。
  // 取行数最多的前若干格，够模型讲出结构性差异即可（全交叉表会爆预算）。
  if (groupIndex >= 0 && resolvedValue >= 0 && budget.crossCells > 0) {
    const secondDim = pickExtraDimensions(dataset, groupIndex, 1)[0]
    if (secondDim !== undefined) {
      const cells = crossTabulate(dataset, groupIndex, secondDim, resolvedValue, budget.crossCells)
      if (cells.length >= 4) {
        lines.push(
          '',
          `维度交叉（「${dataset.columns[groupIndex]}」×「${dataset.columns[secondDim]}」，` +
            `${dataset.columns[resolvedValue]} 合计，取行数最多的前 ${cells.length} 格）：`,
        )
        for (const cell of cells) {
          lines.push(
            `- ${cell.a} × ${cell.b}：合计 ${formatNumber(cell.value)}，${cell.count} 行`,
          )
        }
      }
    }
  }

  // 相关性：报告要求"至少一条跨字段发现"，没有 r 就只能编一个。
  // 自增序号 / 订单号与任何列都"完全相关"，必须排除；列数 / 行数设上限防卡顿。
  if (numeric.length >= 2 && numeric.length <= 10 && dataset.rows.length <= 20000) {
    const strong = correlate(dataset)
      .filter(
        (item) =>
          !looksLikeIdColumn(item.a) &&
          !looksLikeIdColumn(item.b) &&
          Math.abs(item.r) >= 0.3 &&
          item.n >= 30,
      )
      .slice(0, 3)
    if (strong.length > 0) {
      lines.push('', '数值列相关性（皮尔逊 r，可直接引用；只能说明同向或反向，不能说明因果）：')
      for (const item of strong) {
        lines.push(`- ${item.a} × ${item.b}：r=${item.r.toFixed(2)}（n=${item.n}）`)
      }
    }
  }

  // 数字白名单：把**统计部分**出现过的所有数字收成一个封闭集合，明确告知"只准用这些"。
  // 摘要本身也是这些数字，但散落在长文里——模型可能看漏、也可能把别处的数字误当数据。
  // 一份显式的清单把"可用"变成"只准用"，取不到时只能写算式或承认数据里没有。
  //
  // 注意：白名单**绝不能包含样本行的数字**。样本只是用来看字段形态的，
  // 把 261.96 这种具体值放进清单，等于允许模型引用它并当成全量结论。
  // 样本行数会被扫描段扣减（见下面"从样本行数里出"的说明）。
  // 声明在**函数作用域**：样本段在函数末尾，读的是这个值。
  const sampleRowChars = Math.max(60, dataset.columns.length * 15)
  let sampleRowsUsed = budget.sampleRows
  {
    // 把 brief 自己选的分组维度传进去：扫描的归因与结构突变必须与
    // 全文的分组对比同一个维度，否则模型会看到两套"维度"
    const anomaly = scanAnomalies(dataset, groupIndex)
    // 同比：给时序突变补一句"去年同月如何"。**只在有得比时给**——
    // 数据第一年的突变没有去年同月，此时必须说清"没有同比可对照"，
    // 而不是默默留白让模型以为那是季节性（实测 superstore 2015-09
    // 环比 +193% 就落在第一年，而 2018-08 同比 +103% 说明它是真增长）。
    const yoy = yearOverYear(dataset)
    const yoyPoint = (month: string | undefined) =>
      month === undefined ? undefined : yoy?.points.find((point) => point.month === month)
    const yoySuffix = (finding: AnomalyFinding): string => {
      if (finding.kind !== 'shift' || finding.period === undefined) return ''
      const point = yoyPoint(finding.period)
      if (point === undefined) return ''
      if (point.change === undefined) {
        // 两种"不可比"分开说：数据只覆盖一年 vs 去年那个月样本量不足。
        // 混成一句会让用户以为"导更长的数据就行"，而后者要补的是那个月的样本
        if (point.lastYear === undefined) {
          return '（**没有同比可对照**：数据里不存在去年同月，无法判断这是季节性还是真变化）'
        }
        const rows = point.lastYearCount ?? 0
        return `（**同比不可比**：去年同月 ${point.lastYear} 只有 ${rows} 行，样本量不足` +
          `（低于 ${MIN_ROWS_TEXT} 行），无法判断这是季节性还是真变化）`
      }
      const pct = (value: number): string => {
        const sign = value > 0 ? '+' : value < 0 ? '−' : ''
        return `${sign}${(Math.abs(value) * 100).toFixed(1)}%`
      }
      // tail 里**不再重复那个百分比**——第一版写成「同比 +125%——去年同期
      // +125%」，同一个数字说两遍，读者会以为在讲两件事
      const tail = isSeasonal(point)
        ? '——去年同期基本持平，**这很可能是季节性波动**，不要当作异常写进结论'
        : '——去年同期同样在变，说明这不是季节性，是真实变化'
      return `（同比 ${pct(point.change)}${tail}）`
    }
    const label = (severity: Severity): string =>
      severity === 'high' ? '高危' : severity === 'medium' ? '中危' : '低危'
    const notable = anomaly.findings.filter((item) => item.severity !== 'low')
    // 稀疏序列优先说明：它的"没报"与"数据干净"是两件事，说混了会让模型
    // 得出「这份数据没有异常」的结论——而事实是**没资格判断**
    // （实测 superstore-subset 每月 3–5 行，报出 6 条「高危 +839%」全是抖动）。
    const reason = anomaly.coverage.sparse
      ? `有 ${anomaly.coverage.months} 个月度点，但每月样本量太少（中位数低于 ` +
        `${MONTHLY_CREDIBLE_MIN_TEXT} 行），环比与占比都是抽样抖动——时序突变 / 结构突变 / ` +
        `时间缺口 / 序列塌陷**不运行**，不要基于月度变化下任何结论`
      : anomaly.coverage.monthly
        ? anomaly.findings.length > 0
          ? `仅 ${anomaly.findings.length} 项低危，不影响结论`
          : '六类检测均未触发（数据形态正常）'
        : '没有可识别的日期列与数值列的组合，时序类检测（时序突变 / 结构突变 / 时间缺口 / 序列塌陷）未运行'
    if (notable.length === 0 || anomaly.coverage.sparse) {
      lines.push('', `数据异常自动扫描：${reason}。`)
    } else {
      // **按剩余额度收敛**：brief 已接近上限时，这段整体缩成一行。
      //
      // 为什么必须有这一步：MONTHLY_MOM_MAX 的教训正是"新段是预算外的，
      // 谁也不让额度"——那段无上限时把 brief 从 8,800 推到 13,658。
      // 扫描段第一版无条件给 6 条，实测把 superstore-subset 从 13,827
      // 顶到 14,806（越过 14,000 守门线），而那份 brief 的样本层与
      // 分组层本来就该占那些额度。
      //
      // 收敛成一行而不是硬砍到 1 条：模型仍然知道"有 N 项高危、其中 M 项高危"，
      // 可以去问用户或看数据；彻底不给等于把已经算出来的事实扔掉。
      const usedSoFar = lines.join('\n').length
      // 尾段按 budget **实估**，不写死常量：白名单每个数字约 10 字
      // （上限 200 个）；样本段每行 ≈ 列数 × 15 字（superstore 21 列实测
      // 每行约 315 字，含 Product Name 长文本）。
      // 写死一个常量是错的——superstore-subset 实测尾段 3,205 字，
      // 而一份 5 列小表只要 700 字；用错的预留会让收敛判断失效，
      // 扫描段照样把 brief 顶过守门线（第一版就是这么漏的）。
      const tailEstimate = budget.listedNumbers * 10 + budget.sampleRows * sampleRowChars
      const room = BRIEF_BUDGET_MAX - BRIEF_HEADROOM - usedSoFar - tailEstimate
      // **有高危至少给 1 条**：这段存在的理由就是高危项，一条都不给等于
      // 白算一遍（实测地下空间监测表的 brief 已满，收敛分支一条不给，
      // 模型因此完全不知道"检出了 12 项高危"是什么）。
      // 1 条的代价是 90 字 + 少 1 行样本，比"知道有异常但不知道是什么"划算。
      // **有任何中高危异常至少给 1 条**：这段存在的理由就是把算出来的
      // 异常告诉模型，一条都不给等于白算一遍（实测 superstore 的 mix 全是
      // 中危、高危为 0 时，这条判据只看 high，于是 12 条异常一行都不列，
      // 模型完全不知道检出了什么——报告里一个字都不会提）。
      // 1 条的代价是 90 字 + 少 1 行样本，比"知道有异常但不知道是什么"划算。
      const afford = Math.max(
        notable.length > 0 ? 1 : 0,
        Math.min(ANOMALY_SCAN_MAX, Math.floor(room / ANOMALY_ITEM_CHARS)),
      )
      // 扫描段占的空间**从样本行数里扣**，不是从扫描段自己出。
      //
      // 为什么：两者冲突时该让的是样本段。LAYER_SHARE.sample 已经把份额从
      // 0.22 压到 0.13，理由正是"样本行的用途只是看字段长什么样，
      // 18 行与 12 行没差别"；而扫描段给的是已经算出来的事实，
      // 少一行它就可能不完整。让样本少 3 行换 6 条高危异常，明显划算。
      //
      // 兜底 4 行：再少就看不全字段形态了（日期格式、单位、编号样式）。
      const anomalyChars = afford > 0 ? afford * ANOMALY_ITEM_CHARS + 200 : 60
      sampleRowsUsed = Math.max(
        4,
        Math.min(budget.sampleRows, budget.sampleRows - Math.ceil(anomalyChars / sampleRowChars)),
      )
      const high = anomaly.summary.high
      if (afford === 0) {
        lines.push(
          '',
          `数据异常自动扫描：检出 ${notable.length} 项中高危异常（含 ${high} 项高危）。` +
            `本份摘要篇幅已满，未逐条列出。`,
        )
      } else {
        lines.push(
          '',
          '数据异常自动扫描（六类检测：时序突变 / 结构突变 / 时间缺口 / 主键重复 / 负值 / 序列塌陷；' +
            '全部是确定性计算结果，不是模型判断，已按严重程度排序）：',
        )
        for (const finding of notable.slice(0, afford)) {
          lines.push(`- [${label(finding.severity)}] ${finding.detail}${yoySuffix(finding)}`)
        }
        const hidden = notable.length - afford
        if (hidden > 0) lines.push(`- （另有 ${hidden} 项中高危异常因篇幅未列出）`)
        if (anomaly.summary.low > 0) {
          lines.push(`- （另有 ${anomaly.summary.low} 项低危异常，不影响结论，未列出）`)
        }
        lines.push(
          '  → 上面标「高危」的项**必须在报告里回应**：写进正文，或明确说明为什么不写。' +
            '不许整段跳过——这些是已经算出来的事实，不是待验证的猜测。',
        )
      }
    }
  }

  const statsText = lines.join('\n')
  lines.push('', allowedNumbersBlock(statsText, budget.listedNumbers))

  lines.push(
    '',
    `前 ${Math.min(sampleRowsUsed, dataset.rows.length)} 行样本：`,
    '（样本只用于看字段形态与取值样式。任何占比、均值、合计、排名都必须引用上面的统计与分组数据；' +
      '禁止用这几十行样本自行聚合成"全量"结论。）',
    '```',
    sampleCsv(dataset, listed.map((stat) => stat.name), sampleRowsUsed),
    '```',
  )
  return lines.join('\n')
}

/**
 * 白名单上限：超过这个个数只列前 N 个、其余一句带过。
 *
 * 代价权衡：白名单本身约占 1,000 字（≈700 token）。换来的是一条硬约束——
 * 模型只能从这个封闭集合取数。宽表（100+ 列）会产生上千个数字，
 * 全列会把摘要撑到 1 万字，所以封顶 160 个，超出部分明确告知"以上统计中的其余 N 个"，
 * 规则仍然覆盖它们（不许出现清单外数字），只是不再逐个列出。
 */
/**
 * 生成数字白名单段。从摘要正文里收集所有数字（去重、排序），
 * 拼成一段明确的封闭清单。
 */
function allowedNumbersBlock(briefText: string, limit: number): string {
  const seen = new Set<string>()
  const order: string[] = []
  const collect = (text: string): void => {
    for (const match of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
      const raw = match[0]
      if (!seen.has(raw)) {
        seen.add(raw)
        order.push(raw)
      }
    }
  }
  // **附加表段的数字优先收集**。它们只在那一段出现，被 limit 挤掉后就彻底没了——
  // 而「工作表深挖」章的切片里明写着「范围 -22.05 ~ 44,878」，白名单却说
  // "只能用清单里的数"。两处直接矛盾，模型只能二选一：不用它（漏掉关键数）
  // 或用它（触发未溯源告警）。实测 44,878 正是这么被挤出去的。
  const extraMatch = /其他工作表[\s\S]*$/.exec(briefText)
  if (extraMatch !== null) collect(extraMatch[0])
  collect(briefText)
  if (order.length === 0) return '<allowed_numbers>这份数据里没有可用的数值。</allowed_numbers>'
  const head = order.slice(0, limit)
  const tail = order.length > limit ? `\n（以及上面统计中出现的其余 ${order.length - limit} 个数值）` : ''
  return (
    '<allowed_numbers>**本报告只允许使用下面这些数字**（共 ' +
    order.length +
    ' 个，全部来自上面的统计）：\n' +
    head.join('、') +
    tail +
    '\n规则：① 清单外的数字一个都不许出现——包括看起来合理的外推、估算、"约"值；' +
    '② 要用清单里的数做派生（占比、倍数、变化率），必须**就近写出算式**；' +
    '③ 需要的信息清单里没有，就写"这份数据里没有这个信息"，不要编一个数顶上。</allowed_numbers>'
  )
}
