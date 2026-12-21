package zcx.datainsight.platform.evidence

object ReportEvidenceWording {
    fun state(state: ReportEvidenceState): String = when (state) {
        ReportEvidenceState.VERIFIED -> "Verified（已核实）"
        ReportEvidenceState.PARTIAL -> "Partial（部分可核对）"
        ReportEvidenceState.INSUFFICIENT -> "Insufficient（证据不足）"
    }

    fun line(summary: ReportEvidenceSummary): String {
        val verified = summary.claims.count { it.verified }
        val total = summary.claims.size
        return if (total == 0) state(summary.state) else "${state(summary.state)} · $verified/$total 个数字绑定成功"
    }

    fun reason(reasonCode: String?): String = when (reasonCode) {
        "MODEL_UNSTRUCTURED" -> "模型正文没有结构化数字主张，不能按字面出现冒充已核实"
        "FOLLOWUP_UNSTRUCTURED" -> "这次追问没有结构化数字主张，引用仍指向原报告"
        "PARTIAL_BINDINGS" -> "部分数字无法绑定到当前数据集或聚合步骤"
        "NO_VERIFIED_BINDINGS" -> "没有数字能绑定到当前数据集或聚合步骤"
        "NO_NUMERIC_CLAIMS" -> "这一轮没有可核对的数字"
        else -> ""
    }
}
