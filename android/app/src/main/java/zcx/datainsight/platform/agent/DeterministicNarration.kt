package zcx.datainsight.platform.agent

import com.stragent.core.dataset.Dataset
import com.stragent.core.report.AnomalySeverity
import com.stragent.core.verify.verifyReport
import zcx.datainsight.platform.text.ExtractivePoints
import zcx.datainsight.platform.text.TextStats

/**
 * 不调模型也能交出的一份事实报告（阶段 F · 决策 S1）。
 *
 * 为什么需要它：`ChannelPlan.Deterministic` 那条分支**根本没有 `InsightResult` 可映射**——没叫模型
 * 就没有上游正文。此时界面上若是空的，"通道接好了"就是空话；若是随手拼一句"整体平稳"，那就是本仓最忌
 * 的**编**。所以这一层只把事实账本已经算出来的东西按固定结构写出来，每个数字都在账本里，
 * 可被同一把 `verifyReport` 尺子回溯。
 *
 * 三条纪律：① 只取现读得到的字段（`datasetName / rows / aggregates / anomalies / trend / brief`），
 * 不在此层做推断或措辞美化；② 交不出可核对的数那一档必须是 `SKIPPED`，不是 `PASSED`（C-040）；
 * ③ "为什么这份没有模型结论"写进正文，读者不用去设置页反推。
 */
data class DeterministicReport(
    val markdown: String,
    val provenance: ProvenanceVerdict,
    /** 为什么没有模型结论；只供折叠查看，不进入报告正文。 */
    val diagnostics: String = "",
)

object DeterministicNarration {
    private const val MAX_ITEMS = 6

    fun of(ledger: FactLedger, reason: String?): DeterministicReport {
        val markdown = buildString {
            appendHeader(ledger)
            appendFacts(ledger)
            appendAnomalies(ledger)
            appendTrend(ledger)
        }.trimEnd()
        return DeterministicReport(
            markdown,
            provenanceVerdict(verifyReport(markdown, ledger.brief)),
            reason?.takeIf { it.isNotBlank() } ?: "这一轮没有选择模型通道，因此没有模型结论。",
        )
    }

    /** 统一材料入口：纯正文用原文抽取，混合材料同时保留表格事实与正文要点。 */
    fun forMaterial(dataset: Dataset, reason: String?): DeterministicReport {
        val ledger = FactLedgerBuilder.build(dataset)
        val markdown = buildString {
            if (dataset.rows.isEmpty()) {
                appendLine("## 材料概况")
                appendLine()
                appendLine("本材料为正文或文字型内容，共 ${dataset.text?.totalChars ?: 0} 字；以下要点为原文抽取，不代表模型语义判断。")
                appendLine()
            } else {
                appendHeader(ledger)
                appendFacts(ledger)
                appendAnomalies(ledger)
                appendTrend(ledger)
            }
            dataset.text?.let { appendProse(it) }
        }.trimEnd()
        val verdict = if (dataset.rows.isEmpty()) ProvenanceVerdict.SKIPPED
            else provenanceVerdict(verifyReport(markdown, ledger.brief))
        return DeterministicReport(
            markdown,
            verdict,
            reason?.takeIf { it.isNotBlank() } ?: "这一轮没有选择模型通道，因此没有模型结论。",
        )
    }

    private fun StringBuilder.appendProse(content: com.stragent.core.dataset.TextContent) {
        val stats = TextStats.of(content)
        appendLine("## 正文材料")
        appendLine()
        appendLine("正文共 ${stats.chars} 字、${stats.segmentCount} 段、${stats.sentenceCount} 句。")
        appendLine()
        val points = ExtractivePoints.of(content, limit = 5)
        if (points.isEmpty()) {
            appendLine("本轮没有抽取到长度适宜的原文句子，不补写观点。")
            appendLine()
            return
        }
        appendLine("### 原文要点")
        appendLine()
        for (point in points) {
            appendLine("- 段 ${point.segmentIndex}：${point.quote}")
        }
        appendLine()
    }

    /**
     * T-AMOO-NARRATE-1（2026-12-05）：同版式、模型叙述段替换——概览由 AMOO 撰写，关键数字/异常/趋势
     * 仍由本仓事实账本直接给出；provenance 用同一把 `verifyReport` 核对模型叙述里的数字。
     */
    fun withAmooNarration(ledger: FactLedger, narration: String): DeterministicReport {
        val markdown = buildString {
            appendLine("## 概览")
            appendLine()
            appendLine(narration.trim())
            appendLine()
            appendLine("> 以上概览由手机系统助手 AMOO 撰写；下面的关键数字、异常与趋势来自本仓事实账本，未经模型改写。")
            appendLine()
            appendFacts(ledger)
            appendAnomalies(ledger)
            appendTrend(ledger)
        }.trimEnd()
        return DeterministicReport(markdown, provenanceVerdict(verifyReport(markdown, ledger.brief)))
    }

    private fun StringBuilder.appendHeader(ledger: FactLedger) {
        appendLine("## 概览")
        appendLine()
        appendLine("数据集「${ledger.datasetName}」共 ${ledger.rows} 行，这份报告由本仓事实账本直接给出，未经模型撰写。")
        appendLine()
    }

    private fun StringBuilder.appendFacts(ledger: FactLedger) {
        appendLine("## 关键数字")
        appendLine()
        if (ledger.aggregates.isEmpty()) {
            appendLine("这一轮没有可给的聚合结果（数据为空或列角色没认出），不编数。")
        } else {
            ledger.aggregates.take(MAX_ITEMS).forEach { item ->
                appendLine("- ${item.label} = ${item.value}（${item.count} 行）")
            }
        }
        appendLine()
    }

    private fun StringBuilder.appendAnomalies(ledger: FactLedger) {
        val findings = ledger.anomalies.findings.filter { it.severity != AnomalySeverity.LOW }.take(MAX_ITEMS)
        if (findings.isEmpty()) return
        appendLine("## 异常提示")
        appendLine()
        findings.forEach { appendLine("- ${it.severity}/${it.kind} ${it.metric}：${it.detail}") }
        appendLine()
    }

    private fun StringBuilder.appendTrend(ledger: FactLedger) {
        if (ledger.trend != null) return
        appendLine("## 趋势")
        appendLine()
        appendLine("这一轮没有算出分组趋势（缺日期列或分组维度不足），所以不写趋势结论。")
        appendLine()
    }
}
