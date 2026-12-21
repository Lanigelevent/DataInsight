package zcx.datainsight.platform.evidence

import com.stragent.core.dataset.Dataset
import com.stragent.core.dataset.aggregateBy
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.agent.FactLedger
import kotlin.math.abs

enum class ReportEvidenceState { VERIFIED, PARTIAL, INSUFFICIENT }

data class NumericClaim(
    val id: String,
    val value: Double,
    val evidence: EvidenceRef,
    val selector: String? = null,
)

data class ToolEvidenceValue(val value: Double, val argsDigest: String, val resultDigest: String)

data class ReportEvidenceValue(val digest: String, val values: Map<String, Double>)

data class ReportVerificationContext(
    val identity: DatasetIdentity,
    val dataset: Dataset,
    val ledger: FactLedger,
    val ledgerStepId: String = "fact-ledger",
    val toolResults: Map<String, ToolEvidenceValue> = emptyMap(),
    val reports: Map<String, ReportEvidenceValue> = emptyMap(),
)

data class ClaimVerification(val claimId: String, val verified: Boolean, val expected: Double?, val reasonCode: String)

data class ReportEvidenceSummary(
    val state: ReportEvidenceState,
    val claims: List<ClaimVerification>,
    val reasonCode: String? = null,
    val references: List<EvidenceRef> = emptyList(),
)

object ReportProvenanceVerifier {
    fun verify(claims: List<NumericClaim>, context: ReportVerificationContext): ReportEvidenceSummary {
        if (claims.isEmpty()) return ReportEvidenceSummary(ReportEvidenceState.INSUFFICIENT, emptyList())
        val results = claims.map { verifyClaim(it, context) }
        val verified = results.count { it.verified }
        val state = when {
            verified == results.size -> ReportEvidenceState.VERIFIED
            verified > 0 -> ReportEvidenceState.PARTIAL
            else -> ReportEvidenceState.INSUFFICIENT
        }
        return ReportEvidenceSummary(state, results)
    }

    private fun verifyClaim(claim: NumericClaim, context: ReportVerificationContext): ClaimVerification {
        if (claim.id.isBlank() || !claim.value.isFinite()) return unverified(claim.id, null, "INVALID_CLAIM")
        return try {
            EvidenceContract.validate(claim.evidence)
            if (claim.evidence.dataset != context.identity) return unverified(claim.id, null, "DATASET_MISMATCH")
            if (context.dataset.truncated) return unverified(claim.id, null, "SAMPLING_UNMAPPED")
            val (expected, reason) = expectedFor(claim, context)
            if (expected == null) return unverified(claim.id, null, reason ?: "UNBOUND")
            val matches = abs(claim.value - expected) <= 1e-9 * maxOf(1.0, abs(expected))
            ClaimVerification(claim.id, matches, expected, if (matches) "MATCH" else "VALUE_MISMATCH")
        } catch (_: IllegalArgumentException) {
            unverified(claim.id, null, "INVALID_EVIDENCE")
        }
    }

    private fun expectedFor(claim: NumericClaim, context: ReportVerificationContext): Pair<Double?, String?> =
        when (val locator = claim.evidence.locator) {
            is EvidenceLocator.Rows -> rowsExpectation(claim, locator, context)
            is EvidenceLocator.Aggregate -> aggregateExpectation(claim, locator, context)
            is EvidenceLocator.ToolCall -> toolExpectation(locator, context)
            is EvidenceLocator.Report -> reportExpectation(claim, locator, context)
        }

    private fun rowsExpectation(
        claim: NumericClaim,
        locator: EvidenceLocator.Rows,
        context: ReportVerificationContext,
    ): Pair<Double?, String?> = when {
        locator.filterDigest != null -> null to "FILTER_NOT_MATERIALIZED"
        locator.last > context.dataset.rows.size -> null to "ROW_RANGE_OUT_OF_BOUNDS"
        claim.selector == null || claim.selector == "rowCount" ->
            (locator.last - locator.first + 1).toDouble() to null
        else -> null to "UNSUPPORTED_ROW_MEASURE"
    }

    private fun toolExpectation(
        locator: EvidenceLocator.ToolCall,
        context: ReportVerificationContext,
    ): Pair<Double?, String?> {
        val result = context.toolResults[locator.callId]
        return when {
            result == null -> null to "TOOL_RESULT_MISSING"
            result.argsDigest != locator.argsDigest || result.resultDigest != locator.resultDigest ->
                null to "TOOL_RESULT_DIGEST_MISMATCH"
            else -> result.value to null
        }
    }

    private fun reportExpectation(
        claim: NumericClaim,
        locator: EvidenceLocator.Report,
        context: ReportVerificationContext,
    ): Pair<Double?, String?> {
        val report = context.reports[locator.reportId]
        val key = claim.selector ?: locator.section
        return when {
            report == null -> null to "REPORT_MISSING"
            report.digest != locator.reportDigest -> null to "REPORT_DIGEST_MISMATCH"
            key == null || report.values[key] == null -> null to "REPORT_VALUE_MISSING"
            else -> report.values[key] to null
        }
    }

    private fun aggregateExpectation(
        claim: NumericClaim,
        locator: EvidenceLocator.Aggregate,
        context: ReportVerificationContext,
    ): Pair<Double?, String?> {
        if (locator.filterDigest != null) return null to "FILTER_NOT_MATERIALIZED"
        if (locator.stepId != context.ledgerStepId) return null to "AGGREGATE_STEP_MISMATCH"
        val dimension = context.dataset.columns.indexOf(context.ledger.dimensionColumn)
        val value = context.dataset.columns.indexOf(context.ledger.valueColumn)
        if (dimension < 0 || value < 0) return null to "AGGREGATE_COLUMN_MISSING"
        return when (locator.operation) {
            "count" -> countExpectation(claim, context)
            "sum", "avg", "share" -> groupedExpectation(claim, locator, context, dimension, value)
            else -> null to "UNSUPPORTED_AGGREGATE"
        }
    }

    private fun countExpectation(claim: NumericClaim, context: ReportVerificationContext): Pair<Double?, String?> {
        val label = claim.selector
        return if (label == null) context.dataset.rows.size.toDouble() to null
            else context.ledger.aggregates.firstOrNull { it.label == label }?.count?.toDouble() to null
    }

    private fun groupedExpectation(
        claim: NumericClaim,
        locator: EvidenceLocator.Aggregate,
        context: ReportVerificationContext,
        dimension: Int,
        value: Int,
    ): Pair<Double?, String?> {
        if (locator.columns != listOf(context.ledger.dimensionColumn, context.ledger.valueColumn)) {
            return null to "AGGREGATE_COLUMN_MISMATCH"
        }
        val items = if (locator.operation == "avg") {
            aggregateBy(context.dataset, dimension, value, "avg", Int.MAX_VALUE)
        } else context.ledger.aggregates
        val item = items.firstOrNull { it.label == claim.selector }
        val expected = when (locator.operation) {
            "sum", "avg" -> item?.value
            else -> item?.share
        }
        return expected to if (expected == null) "AGGREGATE_VALUE_MISSING" else null
    }

    private fun unverified(claimId: String, expected: Double?, reason: String) =
        ClaimVerification(claimId, false, expected, reason)
}
