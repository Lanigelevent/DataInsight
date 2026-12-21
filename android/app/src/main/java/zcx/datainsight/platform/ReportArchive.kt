package zcx.datainsight.platform

import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.SemanticContext
import zcx.datainsight.platform.evidence.ReportEvidenceWording
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 一份归档的报告（P1-1）：**Markdown 全文 + 可列出的元信息**。
 *
 * 为什么存 Markdown 而不是把整个 AgentReport 序列化：历史的第一用途是"回头看 / 发给别人"，
 * Markdown 是带走之后在电脑上也能读的形状；同时它包含要点、质量维度、图、正文与口径，
 * 重新打开时不依赖引擎、不依赖旧版本解析器。
 */
data class ArchivedReport(
    val id: String,
    val savedAt: Long,
    /** 一行标题（智能体 · 数据集）。 */
    val title: String,
    /** 一行副标题（由谁生成 + 生成时间）。 */
    val subtitle: String,
    val markdown: String,
    /** 执行口径、提示词、轨迹与诊断；默认折叠，不进入复制/分享/导出正文。 */
    val auxiliary: String = "",
    /** 关联数据集；旧归档没有这一格时留空，界面不猜。 */
    val datasetId: String = "",
    /** 报告生成时刻；旧归档没有时留空。 */
    val generatedAt: String = "",
) {
    /** 列表里的时间说法（本地时区，秒级）。 */
    val savedLabel: String
        get() = SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(Date(savedAt))

    fun belongsTo(datasetId: String): Boolean =
        if (this.datasetId.isNotBlank()) this.datasetId == datasetId else id.split('|').getOrNull(1) == datasetId

    /**
     * R7：由谁生成那一截（副标题是"由谁生成 · 生成时间"）。
     * 列表行只念"保存时间 · 由谁生成"，完整生成时间留在预览/导出的正文里——
     * 原来一行里两个时间（savedLabel 与副标题里的 generatedAt）重复占位。
     *
     * 切法：**只有末段看起来是时间（以数字起头）才切**，否则整串就是由谁生成。
     * 这样由谁生成自己含 " · "（如"模型 · 轻量档"）不会被截断。
     */
    val executorLabel: String
        get() {
            val idx = subtitle.lastIndexOf(" · ")
            if (idx < 0) return subtitle
            val tail = subtitle.substring(idx + 3)
            val looksLikeTime = tail.firstOrNull()?.isDigit() == true
            return if (looksLikeTime) subtitle.substring(0, idx) else subtitle
        }
}

/** 把一份报告拆成可带走的正文与默认折叠的辅助信息；复制 / 分享 / 导出只取正文。 */
object ReportExport {
    /** 最终响应只包含报告正文；旧报告没有 reportBody 时回落全文。 */
    fun markdown(report: AgentReport): String {
        if (report.agentId == AnalysisPaths.IN_PROCESS_AGENT_ID) SemanticReportGate.require(report)
        return report.reportBody.ifBlank { report.report }
    }

    /** 执行口径、要点、质量、图、提示词与诊断原样保留，但只供折叠查看或归档恢复。 */
    fun auxiliary(report: AgentReport): String {
        if (report.agentId == AnalysisPaths.IN_PROCESS_AGENT_ID) SemanticReportGate.require(report)
        val lines = mutableListOf<String>()
        lines += "# ${report.headline} · 过程与口径"
        lines += ""
        lines += metaLines(report)
        appendSemanticContext(lines, report.semanticContext)
        appendHighlights(lines, report.highlights)
        appendQuality(lines, report.quality)
        appendCharts(lines, report.charts)
        if (report.reportHeader.isNotBlank()) {
            lines += ""
            lines += "## 口径与依据"
            lines += ""
            lines += report.reportHeader
        }
        if (report.prompt.isNotBlank()) {
            lines += ""
            lines += "## 提示词"
            lines += ""
            lines += report.prompt
        }
        if (report.diagnostics.isNotBlank()) {
            lines += ""
            lines += "## 过程与调试信息"
            lines += ""
            lines += report.diagnostics
        }
        if (report.steps.isNotEmpty()) {
            lines += ""
            lines += "## 调用轨迹"
            for (step in report.steps) {
                lines += "- ${step.index}. ${step.method} · ${step.label} · ${if (step.ok) "成功" else "失败"}"
            }
        }
        return lines.joinToString("\n")
    }

    /** 头部元信息：目标 / 生成时间 / 由谁生成 / 降级说明 / 分析设定。 */
    private fun metaLines(report: AgentReport): List<String> {
        val lines = mutableListOf<String>()
        if (report.goal.isNotBlank()) lines += "- 分析目标：${report.goal}"
        lines += "- 生成时间：${report.generatedAt}"
        lines += "- 由谁生成：${report.engine?.label ?: "未标注由谁生成"}"
        val fallback = report.engine?.fallbackLabel ?: ""
        if (fallback.isNotBlank()) lines += "- $fallback"
        // 溯源档位是"这份报告的数能不能回溯"的记录：没交过就不写这行，写了也不许把缺位读成通过。
        report.provenance?.let { lines += "- 数字回溯：${it.words}" }
        report.evidence?.let {
            lines += "- 数字证据：${ReportEvidenceWording.line(it)}"
            val reason = ReportEvidenceWording.reason(it.reasonCode)
            if (reason.isNotBlank()) lines += "- 证据说明：$reason"
        }
        if (report.brief.isNotEmpty()) {
            lines += "- 分析设定：" + report.brief.entries.joinToString("｜") { "${it.key}=${it.value}" }
        }
        return lines
    }

    private fun appendSemanticContext(lines: MutableList<String>, context: SemanticContext?) {
        context ?: return
        lines += ""
        lines += "## 语义口径"
        lines += context.summaryLines()
    }

    private fun appendHighlights(lines: MutableList<String>, highlights: List<ReportHighlight>) {
        if (highlights.isEmpty()) return
        lines += ""
        lines += "## 分析要点"
        for (highlight in highlights) {
            lines += "- **${highlight.title}**：${highlight.detail}"
        }
    }

    private fun appendQuality(lines: MutableList<String>, quality: List<QualityDimension>) {
        if (quality.isEmpty()) return
        lines += ""
        lines += "## 质量维度"
        for (dimension in quality) {
            lines += "- ${dimension.label}：${dimension.statusLabel} — ${dimension.detail}"
        }
    }

    private fun appendCharts(lines: MutableList<String>, charts: List<ReportChart>) {
        if (charts.isEmpty()) return
        lines += ""
        lines += "## 图表"
        for (chart in charts) {
            val series = chart.series
            val points = series.points.joinToString(" / ") { "${it.label} ${it.display}" }
            /* 单位与"少画了几个点"一起带走（挂账批 B 第二条）：屏幕上图下有那句说明、值那一格带百分号，
             * 复制/分享的 Markdown 却两样都没有——同一张图出了应用就变成一堆没有口径的裸数字。
             * 写法收在 ChartSeries 一处，界面与导出各拼一次迟早分叉。 */
            lines += "- ${chart.title}${series.unitSuffix}：$points${series.skippedSuffix}"
        }
    }
}

/**
 * 报告历史（P1-1）：新的在前，不设硬上限；达到 [WarningThreshold] 份只在界面提醒。
 *
 * 落盘格式由 [TextCodec] 编码；第一行是版本标记，认不出的标记整份丢弃（宁可空着，
 * 也不按错的格式解析出半份报告）。纯 Kotlin，JVM 单测直接钉裁剪与转义。
 */
object ReportArchive {
    /** 达到 20 份只提醒，不自动淘汰；用户可单条删除或清空。 */
    const val WarningThreshold = 20
    private const val HeaderV1 = "DIH1"
    private const val HeaderV2 = "DIH2"

    /** 从一轮分析产出一份归档。id 含生成时间与保存时间：同一轮重复保存也不会串。 */
    fun entryOf(report: AgentReport, savedAt: Long): ArchivedReport {
        val subtitle = buildString {
            append(report.engine?.label ?: "未标注由谁生成")
            if (report.generatedAt.isNotBlank()) append(" · ${report.generatedAt}")
        }
        return ArchivedReport(
            id = "${report.agentId}|${report.datasetId}|${report.generatedAt}|$savedAt",
            savedAt = savedAt,
            title = report.headline,
            subtitle = subtitle,
            markdown = ReportExport.markdown(report),
            auxiliary = ReportExport.auxiliary(report),
            datasetId = report.datasetId,
            generatedAt = report.generatedAt,
        )
    }

    /** 新的在前、同 id 覆盖；报告历史不设硬上限，达到 [WarningThreshold] 由界面提醒。 */
    fun remember(entries: List<ArchivedReport>, entry: ArchivedReport): List<ArchivedReport> =
        listOf(entry) + entries.filter { it.id != entry.id }

    /**
     * 删掉一条归档（按 id）。
     *
     * 为什么把它放在这里而不是留在 ViewModel 里写 `filter { it.id != id }`（D12 EX-11 第 7 步）：
     * "删除"是用户看得见的产品语义——删一条不许带走别的条目、更不许把正文改半个字节。
     * 长在动作行文里的写法只能上设备才验得动，而 CI 与本机单测都没有设备。
     * 现在语义住在这把纯函数里，JVM 直接钉；ViewModel 只剩"取新清单 → 落盘 → 换状态"三步。
     *
     * id 含保存时刻（[entryOf]），所以同一轮存两次是两条，删哪条就清哪条。
     */
    fun forget(entries: List<ArchivedReport>, id: String): List<ArchivedReport> =
        entries.filter { it.id != id }

    fun encode(entries: List<ArchivedReport>): String = TextCodec.encodeRows(
        listOf(listOf(HeaderV2)) +
            entries.map {
                listOf(
                    it.id,
                    it.savedAt.toString(),
                    it.title,
                    it.subtitle,
                    it.markdown,
                    it.auxiliary,
                    it.datasetId,
                    it.generatedAt,
                )
            },
    )

    fun decode(text: String): List<ArchivedReport> {
        val rows = TextCodec.decodeRows(text)
        if (rows.isEmpty()) return emptyList()
        val header = rows.first().firstOrNull()
        if (header != HeaderV1 && header != HeaderV2) return emptyList()
        return rows.drop(1).mapNotNull { row ->
            if (row.size < 5 || row[0].isBlank()) return@mapNotNull null
            ArchivedReport(
                id = row[0],
                savedAt = row[1].toLongOrNull() ?: 0L,
                title = row[2],
                subtitle = row[3],
                markdown = row[4],
                auxiliary = row.getOrNull(5).orEmpty(),
                datasetId = row.getOrNull(6).orEmpty(),
                generatedAt = row.getOrNull(7).orEmpty(),
            )
        }
    }
}
