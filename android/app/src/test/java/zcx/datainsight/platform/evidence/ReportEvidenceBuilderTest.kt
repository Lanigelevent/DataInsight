package zcx.datainsight.platform.evidence

import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ReportExport
import zcx.datainsight.platform.agent.ColumnRoles
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.agent.FactLedgerBuilder
import zcx.datainsight.platform.agent.SemanticDefinitions

private const val EVIDENCE_SHA256 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

class ReportEvidenceBuilderTest {
    private val identity = DatasetIdentity("ds-1", EVIDENCE_SHA256)
    private val dataset = datasetFromParsed("销售", 0L, Csv.parseDelimited(
        "门店,金额\nA,10\nB,20\n",
    ))
    private val ledger = FactLedgerBuilder.build(dataset, ColumnRoles(metric = 1, dimension = 0))

    @Test
    fun `规则报告生成可核对 claims 并落 Verified`() {
        val summary = ReportEvidenceBuilder.deterministic(dataset, identity, ledger)
        assertEquals(ReportEvidenceState.VERIFIED, summary.state)
        assertTrue(summary.claims.size >= 3)
        assertEquals(summary.claims.size, summary.references.size)
        assertTrue(summary.claims.all { it.verified })
    }

    @Test
    fun `模型与追问没有结构化主张时明确 Insufficient 并保留原报告引用`() {
        val model = ReportEvidenceBuilder.model(identity, "report-1", "模型正文 42")
        assertEquals(ReportEvidenceState.INSUFFICIENT, model.state)
        assertEquals("MODEL_UNSTRUCTURED", model.reasonCode)
        assertEquals(1, model.references.size)
        val followup = ReportEvidenceBuilder.followup(identity, "report-1", "原报告")
        assertEquals("FOLLOWUP_UNSTRUCTURED", followup.reasonCode)
        assertEquals(1, followup.references.size)
    }

    @Test
    fun `归档 Markdown 写出同一三态证据行`() {
        val summary = ReportEvidenceBuilder.deterministic(dataset, identity, ledger)
        val markdown = ReportExport.auxiliary(AgentReport(
            agentId = "stragent-in-process",
            agentName = "AI 生成（进程内）",
            datasetId = identity.id,
            datasetName = "销售",
            goal = "看差异",
            report = "## 正文",
            steps = emptyList(),
            calls = 0,
            failed = 0,
            degraded = false,
            generatedAt = "2026-11-28 12:00:00",
            evidence = summary,
            semanticContext = SemanticDefinitions.context(),
        ))
        assertTrue(markdown.contains("- 数字证据：${ReportEvidenceWording.line(summary)}"))
    }
}