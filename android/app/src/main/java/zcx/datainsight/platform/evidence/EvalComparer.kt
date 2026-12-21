package zcx.datainsight.platform.evidence

import java.security.MessageDigest

enum class EvalComparisonVerdict { IMPROVED, REGRESSED, CHANGED, UNCHANGED, INCOMPARABLE }

enum class EvalDeltaKind { UNCHANGED, IMPROVED, REGRESSED, CHANGED, ADDED, REMOVED }

data class EvalTaskDelta(
    val taskId: String,
    val split: EvalSplit,
    val baselineStatus: EvalStatus?,
    val currentStatus: EvalStatus?,
    val kind: EvalDeltaKind,
)

/**
 * 两份评测摘要的对比结果。报告只含 digest/任务号/分档/状态/差异类型，不含输入正文或失败原文。
 */
data class EvalComparison(
    val baselineDigest: String,
    val currentDigest: String,
    val verdict: EvalComparisonVerdict,
    val deltas: List<EvalTaskDelta>,
    val reportDigest: String,
) {
    val report: String
        get() = buildString {
            appendLine("baseline=$baselineDigest")
            appendLine("current=$currentDigest")
            appendLine("verdict=$verdict")
            for (delta in deltas) {
                appendLine("${delta.taskId}|${delta.split}|${delta.baselineStatus ?: "-"}->${delta.currentStatus ?: "-"}|${delta.kind}")
            }
        }.trimEnd()
}

object EvalComparer {

    fun compare(baseline: EvalSummary, current: EvalSummary): EvalComparison {
        val base = baseline.results.associateBy { it.taskId to it.split }
        val cur = current.results.associateBy { it.taskId to it.split }
        val keys = (base.keys + cur.keys).sortedWith(compareBy({ it.second.name }, { it.first }))
        val deltas = keys.map { key -> delta(base[key], cur[key], key.first, key.second) }
        val comparable = base.keys == cur.keys
        val verdict = when {
            !comparable -> EvalComparisonVerdict.INCOMPARABLE
            deltas.any { it.kind == EvalDeltaKind.REGRESSED } -> EvalComparisonVerdict.REGRESSED
            deltas.any { it.kind == EvalDeltaKind.IMPROVED } -> EvalComparisonVerdict.IMPROVED
            deltas.any { it.kind == EvalDeltaKind.CHANGED } -> EvalComparisonVerdict.CHANGED
            else -> EvalComparisonVerdict.UNCHANGED
        }
        val report = EvalComparison(baseline.digest, current.digest, verdict, deltas, "").report
        return EvalComparison(baseline.digest, current.digest, verdict, deltas, sha256(report))
    }

    private fun delta(
        baseline: EvalTaskResult?,
        current: EvalTaskResult?,
        taskId: String,
        split: EvalSplit,
    ): EvalTaskDelta {
        val kind = when {
            baseline == null -> EvalDeltaKind.ADDED
            current == null -> EvalDeltaKind.REMOVED
            baseline.status == current.status && baseline.detail == current.detail -> EvalDeltaKind.UNCHANGED
            baseline.status != EvalStatus.PASS && current.status == EvalStatus.PASS -> EvalDeltaKind.IMPROVED
            baseline.status == EvalStatus.PASS && current.status != EvalStatus.PASS -> EvalDeltaKind.REGRESSED
            baseline.status == EvalStatus.SKIP && current.status == EvalStatus.FAIL -> EvalDeltaKind.REGRESSED
            else -> EvalDeltaKind.CHANGED
        }
        return EvalTaskDelta(taskId, split, baseline?.status, current?.status, kind)
    }

    private fun sha256(text: String): String = MessageDigest.getInstance("SHA-256")
        .digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
}
