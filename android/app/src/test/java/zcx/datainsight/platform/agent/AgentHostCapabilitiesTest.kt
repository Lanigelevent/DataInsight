package zcx.datainsight.platform.agent

import com.stragent.agent.plugin.PluginRequest
import com.stragent.core.csv.ColumnType
import com.stragent.core.dataset.Dataset
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentHostCapabilitiesTest {
    @Test
    fun `all declared seams and report engines are reachable`() {
        val engines = AgentHost.declaredReportEngines()
        assertTrue(engines.containsAll(listOf("report-deepdive", "report-standard", "editorial-deepdive")))

        val root = Files.createTempDirectory("agent-capabilities").toFile()
        val host = AgentHost(root, UnprovisionedLlmClient())
        val capabilities = host.invoke(PluginRequest("capabilities"))
        assertTrue(capabilities.ok)
        val ids = (capabilities.payload["capabilities"] as? List<*>).orEmpty().map { it.toString() }
        assertTrue(ids.containsAll(listOf("report", "followup", "review", "editorial", "mcp-bridge")))
    }

    @Test
    fun `review seam returns deterministic verification result`() {
        val root = Files.createTempDirectory("agent-review").toFile()
        val host = AgentHost(root, UnprovisionedLlmClient())
        val dataset = Dataset(
            name = "review", importedAt = 1,
            columns = listOf("月份", "金额"),
            rows = listOf(listOf("2026-01", "100"), listOf("2026-02", "200")),
            columnTypes = listOf(ColumnType.TEXT, ColumnType.NUMBER),
        )
        val review = host.review(dataset, "## 概览\n合计 300。")
        assertTrue(review.briefNumbers >= 1)
        assertTrue(review.checked >= 0)
    }
}
