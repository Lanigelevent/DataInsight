package zcx.datainsight.platform.evidence

import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.ColumnRoles
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.agent.FactLedgerBuilder

private const val PROV_SHA256_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val PROV_SHA256_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

class ReportProvenanceVerifierTest {
    private val identity = DatasetIdentity("dataset-1", PROV_SHA256_A)
    private val dataset = datasetFromParsed("sales", 0L, Csv.parseDelimited(
        "月,门店,金额\n2024-01,A,10\n2024-02,A,20\n2024-03,B,5\n",
    ))
    private val ledger = FactLedgerBuilder.build(dataset, ColumnRoles(metric = 2, dimension = 1))
    private val context = ReportVerificationContext(
        identity = identity,
        dataset = dataset,
        ledger = ledger,
        toolResults = mapOf("call-1" to ToolEvidenceValue(7.5, PROV_SHA256_A, PROV_SHA256_B)),
        reports = mapOf("report-1" to ReportEvidenceValue(PROV_SHA256_B, mapOf("结论" to 42.0))),
    )

    @Test
    fun `行范围聚合工具与旧报告数字均可回查`() {
        val claims = listOf(
            claim("rows", 2.0, EvidenceLocator.Rows(1, 2)),
            claim("sum", 30.0, aggregate("sum"), "A"),
            claim("avg", 15.0, aggregate("avg"), "A"),
            claim("share", 30.0 / 35.0, aggregate("share"), "A"),
            claim("count", 2.0, aggregate("count"), "A"),
            claim("tool", 7.5, EvidenceLocator.ToolCall("call-1", "aggregate", PROV_SHA256_A, PROV_SHA256_B)),
            claim("report", 42.0, EvidenceLocator.Report("report-1", PROV_SHA256_B, "结论")),
        )
        val result = ReportProvenanceVerifier.verify(claims, context)
        assertEquals(ReportEvidenceState.VERIFIED, result.state)
        assertTrue(result.claims.all { it.verified })
    }

    @Test
    fun `错数据集摘要与行号越界降为未核实`() {
        val wrongDataset = claim("wrong", 2.0, EvidenceLocator.Rows(1, 2)).let {
            it.copy(evidence = it.evidence.copy(dataset = DatasetIdentity("dataset-2", PROV_SHA256_A)))
        }
        val outOfBounds = claim("range", 4.0, EvidenceLocator.Rows(1, 4))
        val result = ReportProvenanceVerifier.verify(listOf(wrongDataset, outOfBounds), context)
        assertEquals(ReportEvidenceState.INSUFFICIENT, result.state)
        assertEquals(setOf("DATASET_MISMATCH", "ROW_RANGE_OUT_OF_BOUNDS"), result.claims.map { it.reasonCode }.toSet())
    }

    @Test
    fun `筛选摘要与截断样本没有物化映射时不洗绿`() {
        val filtered = claim("filtered", 2.0, EvidenceLocator.Rows(1, 2, PROV_SHA256_B))
        val filteredResult = ReportProvenanceVerifier.verify(listOf(filtered), context)
        assertEquals("FILTER_NOT_MATERIALIZED", filteredResult.claims.single().reasonCode)
        val truncated = context.copy(dataset = dataset.copy(truncated = true))
        val truncatedResult = ReportProvenanceVerifier.verify(listOf(claim("rows", 2.0, EvidenceLocator.Rows(1, 2))), truncated)
        assertEquals("SAMPLING_UNMAPPED", truncatedResult.claims.single().reasonCode)
    }

    @Test
    fun `工具报告摘要不匹配与空主张均不通过`() {
        val tool = claim("tool", 7.5, EvidenceLocator.ToolCall("call-1", "aggregate", PROV_SHA256_B, PROV_SHA256_B))
        val report = claim("report", 42.0, EvidenceLocator.Report("report-1", PROV_SHA256_A, "结论"))
        val result = ReportProvenanceVerifier.verify(listOf(tool, report), context)
        assertEquals(ReportEvidenceState.INSUFFICIENT, result.state)
        assertEquals(setOf("TOOL_RESULT_DIGEST_MISMATCH", "REPORT_DIGEST_MISMATCH"), result.claims.map { it.reasonCode }.toSet())
        assertEquals(ReportEvidenceState.INSUFFICIENT, ReportProvenanceVerifier.verify(emptyList(), context).state)
    }

    @Test
    fun `部分可核对与数值不符分别落 PARTIAL 和 VALUE_MISMATCH`() {
        val good = claim("good", 30.0, aggregate("sum"), "A")
        val bad = claim("bad", 31.0, aggregate("sum"), "A")
        val result = ReportProvenanceVerifier.verify(listOf(good, bad), context)
        assertEquals(ReportEvidenceState.PARTIAL, result.state)
        assertTrue(result.claims.first().verified)
        assertFalse(result.claims.last().verified)
        assertEquals("VALUE_MISMATCH", result.claims.last().reasonCode)
    }

    private fun claim(id: String, value: Double, locator: EvidenceLocator, selector: String? = null) =
        NumericClaim(id, value, EvidenceRef("evidence-$id", identity, locator), selector)

    private fun aggregate(operation: String) = EvidenceLocator.Aggregate(
        stepId = "fact-ledger",
        operation = operation,
        columns = listOf("门店", "金额"),
    )
}
