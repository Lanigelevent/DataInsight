package zcx.datainsight.platform.agent

import com.stragent.core.report.ReportLib
import com.stragent.core.verify.VerificationResult
import zcx.datainsight.platform.AnalysisOption

/**
 * 本地模型（4B）简略报告策略：手机上本地推理存在客观速度上限，选中本地通道时
 * 只允许一种简略报告（一页纸执行摘要 · 简要 · 高管摘要文风 · 经典引擎），
 * 并启用本地宽松门禁：未溯源数字允许 ≤ [MAX_UNSOURCED]（仍逐条列出），
 * 算术/关系/字段错误与材料不完整仍判失败；写作审计、篇幅与截断只记提示。
 */
object LocalReportPolicy {
    const val REPORT_TYPE = "executive"
    const val STYLE = "executive"
    const val DEPTH = "brief"
    const val MAX_UNSOURCED = 2
    const val NOTE = "本地模型仅支持简略报告（一页纸执行摘要 · 简要）"
    /** 传给 core 的按调用偏好键（PrefsOverlay）：本地简略文本综述走 400 字单发 + 精简 map。 */
    const val LOCAL_BRIEF_KEY = "analysis.localBrief"

    fun isLocal(channel: Channel?): Boolean = channel == Channel.LOCAL

    fun isLocalSelected(selectedModelId: String?): Boolean =
        ModelSources.channelOf(selectedModelId.orEmpty()) == Channel.LOCAL

    fun forSelection(specs: List<AnalysisOption>, selectedModelId: String?): List<AnalysisOption> =
        if (isLocalSelected(selectedModelId)) constrain(specs) else specs

    fun constrain(specs: List<AnalysisOption>): List<AnalysisOption> = specs.map { spec ->
        when (spec.name) {
            "reportType" -> pin(spec, REPORT_TYPE)
            "depth" -> pin(spec, DEPTH)
            else -> spec
        }
    }

    private fun pin(spec: AnalysisOption, value: String): AnalysisOption {
        if (value !in spec.values) return spec
        return spec.copy(
            values = listOf(value),
            defaultValue = value,
            description = "本地模型仅支持简略报告：${spec.labelOf(value)}（不可更改）",
        )
    }

    fun forceBrief(brief: Map<String, String>): Map<String, String> =
        brief + mapOf("reportType" to REPORT_TYPE, "depth" to DEPTH)

    fun forceOverrides(overrides: Map<String, String>): Map<String, String> = overrides + mapOf(
        ReportLib.TYPE_PREF_KEY to REPORT_TYPE,
        ReportLib.DEPTH_PREF_KEY to DEPTH,
        ReportLib.STYLE_PREF_KEY to STYLE,
        LOCAL_BRIEF_KEY to "1",
    )

    fun materialIncomplete(qualityNotes: List<String>): Boolean =
        qualityNotes.any { it.contains("材料不完整") || it.contains("报告章节不完整") }

    fun gateFailed(verification: VerificationResult, review: AgentReviewResult?, qualityNotes: List<String>): Boolean {
        if (materialIncomplete(qualityNotes)) return true
        val verificationHard = listOf(verification.arithmetic, verification.relations, verification.fields)
            .any { it.isNotEmpty() }
        if (verificationHard) return true
        val reviewHard = review != null &&
            listOf(review.arithmetic, review.relations, review.fields).any { it.isNotEmpty() }
        if (reviewHard) return true
        val unsourced = maxOf(verification.unsourced.size, review?.unsourced?.size ?: 0)
        return unsourced > MAX_UNSOURCED
    }

    fun gateNote(verification: VerificationResult): String? {
        if (verification.checked == 0) {
            return "本地简略报告门禁（宽松档）：正文没有可核对的数字，溯源核对 SKIPPED（不代表通过）"
        }
        val n = verification.unsourced.size
        if (n == 0 || n > MAX_UNSOURCED) return null
        return "本地简略报告门禁（宽松档）：未溯源数字 $n 条（允许 ≤$MAX_UNSOURCED）；算术/关系/字段错误仍须为 0"
    }
}
