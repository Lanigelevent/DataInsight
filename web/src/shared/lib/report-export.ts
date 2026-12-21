/* =============================================================================
 * 报告导出：把本机统计分析（+ AI 洞察）组装成一份 Markdown 文本。
 *
 * 为什么是纯文本 Markdown：移动端没有可靠的本地文件写入能力，而用户的
 * 下一步动作几乎都是「粘到笔记 / 发到聊天 / 存进邮件」——Markdown 在这些
 * 场景里都是可读的，比私有格式通用。分享走壳的 shareText（系统分享面板）。
 *
 * 报告内容与「分析」页展示的一致：数据质量 → 列统计 → 异常 → 相关性 →
 * AI 洞察（若已生成）。没生成 AI 洞察时导出的就是纯本机分析，同样完整。
 * ========================================================================== */

import {
  analyzeQuality,
  computeExtremes,
  correlate,
  detectAllOutliers,
  detectRowBlocks,
  formatImportTime,
  pickDefaultColumns,
  summarize,
  type ColumnStat,
  type CorrelationItem,
  type Dataset,
  type OutlierReport,
  type QualityReport,
} from './dataset'
import { getIndustry } from './industries'
import { getReportType } from './report-types'
import { getReportStyle } from './report-styles'

export interface ExportInput {
  dataset: Dataset
  /** 已生成的 AI 洞察（Markdown）；没有就不导出这一节 */
  insight?: string
  /** AI 洞察附带的参考来源 */
  sources?: { title: string; url: string }[]
  /** 项目名（导出头部标注，便于分享时认出是哪次分析） */
  projectName?: string
  /** 追问对话（首轮报告之后的问答）；没有就不导出这一节 */
  conversation?: { role: 'user' | 'assistant'; content: string }[]
  /** 这份报告是**用什么偏好**生成的。导出历史版本时必须传——头部那行
   *  「分析口径」默认读当前偏好，会把旧版的风格写成用户现在的选择 */
  preferenceNote?: string
}

function fmt(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`
}

function qualitySection(quality: QualityReport): string[] {
  const lines = ['## 数据质量', '']
  lines.push(
    `- 共 ${quality.rows} 行 × ${quality.columns} 列（数值列 ${quality.numericColumns}，文本列 ${quality.textColumns}）`,
    `- 重复行 ${quality.duplicateRows} 行；空单元格占比 ${pct(quality.emptyRate)}`,
  )
  if (quality.worstColumns.length > 0) {
    const worst = quality.worstColumns
      .map((item) => `${item.column} ${pct(item.emptyRate)}`)
      .join('、')
    lines.push(`- 空值最多的列：${worst}`)
  }
  lines.push('')
  return lines
}

function statsSection(stats: ColumnStat[]): string[] {
  const lines = ['## 列统计', '', '| 列名 | 类型 | 非空 | 均值 | 中位数 | P25 | P75 | 范围 |', '| --- | --- | --- | --- | --- | --- | --- | --- |']
  for (const stat of stats) {
    if (stat.type === 'number') {
      lines.push(
        `| ${stat.name} | 数值 | ${stat.count} | ${fmt(stat.mean)} | ${fmt(stat.median)} | ${fmt(stat.p25)} | ${fmt(stat.p75)} | ${fmt(stat.min)} ~ ${fmt(stat.max)} |`,
      )
    } else {
      const top = (stat.topValues ?? [])
        .slice(0, 3)
        .map((item) => `${item.value}(${item.count})`)
        .join('、')
      lines.push(`| ${stat.name} | 文本 | ${stat.count} | 高频：${top || '—'} | — | — | — | — |`)
    }
  }
  lines.push('')
  return lines
}

function outlierSection(reports: OutlierReport[]): string[] {
  const lines = ['## 异常检测（IQR 盒须法）', '']
  if (reports.length === 0) {
    lines.push('各数值列均未发现超出 Q1 − 1.5×IQR / Q3 + 1.5×IQR 范围的异常值。')
    lines.push('')
    return lines
  }
  for (const report of reports) {
    lines.push(
      `**${report.column}**：检出 ${report.outliers.length} 个异常值` +
        `（正常区间 ${fmt(report.lower)} ~ ${fmt(report.upper)}，Q1 ${fmt(report.q1)} / Q3 ${fmt(report.q3)}）`,
    )
    // 最多列 5 个，避免异常值过多时报告失控
    for (const outlier of report.outliers.slice(0, 5)) {
      const bound = outlier.bound === 'high' ? '高于上界' : '低于下界'
      lines.push(
        `- 第 ${outlier.rowIndex + 1} 行：${fmt(outlier.value)}（${bound} ${outlier.deviation.toFixed(1)} 个 IQR）`,
      )
    }
    if (report.outliers.length > 5) {
      lines.push(`- …另有 ${report.outliers.length - 5} 个异常值未列出`)
    }
    lines.push('')
  }
  return lines
}

function correlationSection(items: CorrelationItem[]): string[] {
  const lines = ['## 相关性（数值列两两）', '']
  if (items.length === 0) {
    lines.push('数值列不足两列，或列间无可计算的相关性。')
    lines.push('')
    return lines
  }
  lines.push('| 列 A | 列 B | 相关系数 r | 强度 | 方向 |', '| --- | --- | --- | --- | --- |')
  for (const item of items) {
    lines.push(
      `| ${item.a} | ${item.b} | ${item.r.toFixed(2)} | ${item.strength} | ${item.r >= 0 ? '正相关' : '负相关'} |`,
    )
  }
  lines.push('')
  return lines
}

/**
 * 极值定位与数据结构两节。
 *
 * 为什么导出也要有：这是全量口径下最有信息量的一段——「最大 36.8 mm，
 * KNSY-02，2021-10-15」一句话顶半页描述。此前只在 AI 摘要里，用户导出
 * 纯本机分析时反而拿不到。口径与 AI 摘要一致（有全量统计就用全量的）。
 */
function extremesSection(dataset: Dataset): string[] {
  const full = dataset.fullStats
  const statsSource = full ? { ...dataset, rows: dataset.rows } : dataset
  const groupIndex = pickDefaultColumns(statsSource).category
  const pairs = full?.extremes ?? computeExtremes(statsSource, groupIndex, -1)
  if (pairs.length === 0) return []

  const lines = ['## 关键数值列的极值定位', '']
  for (const pair of pairs) {
    const where = (spot: { value: number; row: number; group?: string; date?: string; column?: string }) => {
      const parts = [`第 ${spot.row} 行`]
      if (spot.group !== undefined) parts.push(spot.group)
      if (spot.column !== undefined) parts.push(spot.column)
      if (spot.date !== undefined) parts.push(spot.date)
      return `${fmt(spot.value)}（${parts.join('，')}）`
    }
    const cells = [
      pair.max === undefined ? '—' : where(pair.max),
      pair.min === undefined ? '—' : where(pair.min),
    ]
    lines.push(`| ${pair.column} | ${cells[0]} | ${cells[1]} |`)
  }
  lines.unshift('| 范围 | 最大 | 最小 |', '| --- | --- | --- |')
  lines.push('')

  // 多块拼接：不说明的话，上表的"最大"会被误读成全表统一口径的最大
  const blocks = detectRowBlocks(statsSource, groupIndex)
  if (blocks) {
    lines.push(
      `> 数据结构提示：「${blocks.labelColumn}」列有 ${blocks.labeled} 行有对象名，另有 ${blocks.shifted} 行该列为空、` +
        `对象名写在相邻列「${statsSource.columns[groupIndex + 1]}」里——这是拼进同一张表的另一组数据，` +
        `两组口径可能不同，上表仅统计「${blocks.labelColumn}」列非空的那 ${blocks.labeled} 行。`,
      '',
    )
  }
  return lines
}

/** 组装完整导出报告（Markdown） */
export function buildExportReport(input: ExportInput): string {
  const { dataset } = input
  const stats = summarize(dataset)
  const lines: string[] = [
    `# 数读 · 数据分析报告`,
    '',
    `> 数据来源：${dataset.name}（${dataset.rows.length} 行 × ${dataset.columns.length} 列，导入于 ${formatImportTime(dataset.importedAt)}）`,
    `> 分析口径：${
      input.preferenceNote ??
      `${getIndustry().label} · ${getReportType().label} · ${getReportStyle().label}`
    }`,
    ...(input.projectName ? [`> 分析项目：${input.projectName}`] : []),
    '',
  ]
  lines.push(...qualitySection(analyzeQuality(dataset)))
  lines.push(...extremesSection(dataset))
  lines.push(...statsSection(stats))
  lines.push(...outlierSection(detectAllOutliers(dataset)))
  lines.push(...correlationSection(correlate(dataset)))

  if (input.insight && input.insight.trim() !== '') {
    lines.push('## AI 洞察', '', input.insight.trim(), '')
    const sources = input.sources ?? []
    if (sources.length > 0) {
      lines.push('### 参考来源', '')
      sources.forEach((source, index) => {
        lines.push(`${index + 1}. ${source.title || source.url}（${source.url}）`)
      })
      lines.push('')
    }
  }

  // 追问记录：一次分析不只有首轮报告，后来的问答同样是产出
  const conversation = (input.conversation ?? []).filter((turn) => turn.content.trim() !== '')
  if (conversation.length > 0) {
    lines.push('## 追问记录', '')
    let questionIndex = 0
    for (const turn of conversation) {
      if (turn.role === 'user') {
        questionIndex += 1
        lines.push(`**问 ${questionIndex}：** ${turn.content.trim()}`, '')
      } else {
        lines.push(turn.content.trim(), '')
      }
    }
  }

  lines.push('---', '由「数读」生成：数据只在本机分析，报告内容可自由分享。')
  return lines.join('\n')
}
