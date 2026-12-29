package zcx.datainsight.platform.data

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.domain.model.Report
import zcx.datainsight.platform.domain.repository.ReportRepository
import zcx.datainsight.platform.domain.usecase.report.SaveReportUseCase

class ReportMappingTest {
    private fun agentReport() = AgentReport(
        agentId = "agent",
        agentName = "智能体",
        datasetId = "ds_1",
        datasetName = "样例",
        goal = "",
        report = "正文",
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = false,
        generatedAt = "2026-12-10T12:00:00Z",
    )

    @Test
    fun `AgentReport 映射到领域报告并回归档`() {
        val domain = agentReport().toDomainReport(123L)
        assertEquals("智能体 · 样例", domain.headline)
        assertEquals("正文", domain.body)
        assertTrue(domain.auxiliary.isNotBlank())
        assertEquals(123L, domain.savedAtMs)
        assertTrue(domain.id.endsWith("|123"))
        assertTrue(domain.subtitle.startsWith("未标注由谁生成"))

        val archived = domain.toArchived(999L)
        assertEquals(domain.id, archived.id)
        assertEquals(123L, archived.savedAt)
        assertEquals(domain.headline, archived.title)
        assertEquals(domain.subtitle, archived.subtitle)
        assertEquals(domain.body, archived.markdown)
        assertEquals(domain.auxiliary, archived.auxiliary)
    }

    @Test
    fun `保存用例委托仓库`() = runBlocking {
        val repo = FakeReportRepository()
        val report = Report(id = "r1", datasetId = "ds_1", headline = "标题", body = "正文")
        assertEquals("r1", SaveReportUseCase(repo).execute(report))
        assertEquals("r1", repo.saved?.id)
    }

    private class FakeReportRepository : ReportRepository {
        var saved: Report? = null

        override suspend fun list(): List<Report> = emptyList()

        override suspend fun save(report: Report): String {
            saved = report
            return report.id
        }

        override suspend fun delete(reportId: String) = Unit

        override suspend fun clear() = Unit
    }
}
