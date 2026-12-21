package zcx.datainsight.platform.evidence

import com.stragent.core.dataset.Dataset
import java.security.MessageDigest
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.agent.FactLedger

object ReportEvidenceBuilder {
    private const val MAX_CLAIMS = 7

    fun deterministic(dataset: Dataset, identity: DatasetIdentity, ledger: FactLedger): ReportEvidenceSummary {
        val claims = mutableListOf<NumericClaim>()
        if (ledger.rows > 0) {
            claims += NumericClaim(
                id = "row-count",
                value = ledger.rows.toDouble(),
                evidence = EvidenceRef("rows:${identity.id}", identity, EvidenceLocator.Rows(1, ledger.rows)),
                selector = "rowCount",
            )
        }
        if (ledger.aggregates.isNotEmpty()) {
            val columns = listOf(ledger.dimensionColumn, ledger.valueColumn)
            ledger.aggregates.take(MAX_CLAIMS - claims.size).forEachIndexed { index, item ->
                claims += NumericClaim(
                    id = "aggregate-$index",
                    value = item.value,
                    evidence = EvidenceRef(
                        "aggregate-${identity.id}-$index",
                        identity,
                        EvidenceLocator.Aggregate("fact-ledger", "sum", columns),
                    ),
                    selector = item.label,
                )
            }
        }
        if (claims.isEmpty()) {
            return ReportEvidenceSummary(ReportEvidenceState.INSUFFICIENT, emptyList(), "NO_NUMERIC_CLAIMS")
        }
        val verified = ReportProvenanceVerifier.verify(
            claims,
            ReportVerificationContext(identity, dataset, ledger),
        )
        val reason = when (verified.state) {
            ReportEvidenceState.VERIFIED -> null
            ReportEvidenceState.PARTIAL -> "PARTIAL_BINDINGS"
            ReportEvidenceState.INSUFFICIENT -> "NO_VERIFIED_BINDINGS"
        }
        return verified.copy(reasonCode = reason, references = claims.map { it.evidence })
    }

    fun model(identity: DatasetIdentity, reportId: String, markdown: String): ReportEvidenceSummary =
        unstructured(identity, reportId, markdown, "MODEL_UNSTRUCTURED")

    fun followup(identity: DatasetIdentity, reportId: String, reportMarkdown: String): ReportEvidenceSummary =
        unstructured(identity, reportId, reportMarkdown, "FOLLOWUP_UNSTRUCTURED")

    private fun unstructured(
        identity: DatasetIdentity,
        reportId: String,
        markdown: String,
        reason: String,
    ): ReportEvidenceSummary {
        val reference = EvidenceRef(
            "report:$reportId",
            identity,
            EvidenceLocator.Report(reportId, sha256(markdown)),
        )
        return ReportEvidenceSummary(ReportEvidenceState.INSUFFICIENT, emptyList(), reason, listOf(reference))
    }

    private fun sha256(text: String): String = MessageDigest.getInstance("SHA-256")
        .digest(text.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
}
