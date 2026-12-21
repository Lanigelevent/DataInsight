package zcx.datainsight.platform

import com.stragent.core.csv.ColumnType
import com.stragent.core.dataset.ColumnStat
import com.stragent.core.report.AnomalyCoverageInfo
import com.stragent.core.report.AnomalyScanResult
import com.stragent.core.report.AnomalyScanSummary
import zcx.datainsight.platform.agent.FactLedger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** S4-B：质量四维只把可算的那一维判真，其余三态老实说未检查。 */
class DeterministicQualityTest {

    private fun ledger(rows: Int, missing: Int): FactLedger = FactLedger(
        datasetName = "t",
        rows = rows,
        columns = listOf(ColumnStat(name = "sales", type = ColumnType.NUMBER, count = rows - missing, missing = missing)),
        aggregates = emptyList(),
        trend = null,
        cross = null,
        anomalies = AnomalyScanResult(emptyList(), AnomalyCoverageInfo(false, false, null, null, 0), AnomalyScanSummary(0, 0, 0, 0)),
        brief = "",
    )

    @Test
    fun `缺失可算时完整性给 gap 并带分母`() {
        val q = InProcessReports.qualityOf(ledger(3, 1))
        val c = q.first { it.key == "completeness" }
        assertEquals("gap", c.status)
        assertTrue(c.detail.contains("缺失 1 / 3 格"))
        assertEquals(listOf("unchecked", "unchecked", "unchecked"), q.drop(1).map { it.status })
    }

    @Test
    fun `无缺失才是 pass，空表仍是未检查`() {
        assertEquals("pass", InProcessReports.qualityOf(ledger(3, 0)).first().status)
        assertEquals("unchecked", InProcessReports.qualityOf(ledger(0, 0)).first().status)
    }
}