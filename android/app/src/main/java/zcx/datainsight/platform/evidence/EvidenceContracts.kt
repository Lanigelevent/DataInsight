package zcx.datainsight.platform.evidence

import zcx.datainsight.platform.agent.DatasetIdentity

sealed class EvidenceLocator {
    abstract val kind: String

    data class Rows(val first: Int, val last: Int, val filterDigest: String? = null) : EvidenceLocator() {
        override val kind: String get() = "ROWS"
    }

    data class Aggregate(
        val stepId: String,
        val operation: String,
        val columns: List<String>,
        val filterDigest: String? = null,
    ) : EvidenceLocator() {
        override val kind: String get() = "AGGREGATE"
    }

    data class ToolCall(
        val callId: String,
        val tool: String,
        val argsDigest: String,
        val resultDigest: String,
    ) : EvidenceLocator() {
        override val kind: String get() = "TOOL_CALL"
    }

    data class Report(val reportId: String, val reportDigest: String, val section: String? = null) : EvidenceLocator() {
        override val kind: String get() = "REPORT"
    }
}

data class EvidenceRef(val id: String, val dataset: DatasetIdentity, val locator: EvidenceLocator)

object EvidenceContract {
    fun validate(ref: EvidenceRef) {
        require(ref.id.isNotBlank()) { "证据编号不能为空" }
        require(ref.dataset.id.isNotBlank()) { "证据缺数据集编号" }
        requireSha256(ref.dataset.digest)
        when (val locator = ref.locator) {
            is EvidenceLocator.Rows -> {
                require(locator.first >= 1 && locator.last >= locator.first) { "证据行范围必须从 1 开始且不倒退" }
                locator.filterDigest?.let(::requireSha256)
            }
            is EvidenceLocator.Aggregate -> {
                require(locator.stepId.isNotBlank() && locator.operation.isNotBlank()) { "聚合步骤不能为空" }
                require(locator.columns.isNotEmpty() && locator.columns.all { it.isNotBlank() }) { "聚合列不能为空" }
                require(locator.columns.distinct().size == locator.columns.size) { "聚合列不得重复" }
                locator.filterDigest?.let(::requireSha256)
            }
            is EvidenceLocator.ToolCall -> {
                require(locator.callId.isNotBlank() && locator.tool.isNotBlank()) { "工具调用标识不能为空" }
                requireSha256(locator.argsDigest)
                requireSha256(locator.resultDigest)
            }
            is EvidenceLocator.Report -> {
                require(locator.reportId.isNotBlank()) { "报告编号不能为空" }
                requireSha256(locator.reportDigest)
                require(locator.section == null || locator.section.isNotBlank()) { "报告章节不能为空串" }
            }
        }
    }

    private fun requireSha256(value: String) {
        require(value.length == 64 && value.all { it in '0'..'9' || it in 'a'..'f' }) { "摘要必须是 64 位小写 SHA-256" }
    }
}
