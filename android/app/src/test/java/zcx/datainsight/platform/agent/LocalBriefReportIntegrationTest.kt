package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class LocalBriefReportIntegrationTest {
    private class FixedLlm(private val body: String) : LlmClient {
        val prompts = mutableListOf<String>()
        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
            prompts += messages.joinToString("\n") { it.second }
            return ChatResult(body, 1)
        }
    }

    private fun hostWith(body: String): Pair<AgentHost, FixedLlm> {
        val llm = FixedLlm(body)
        val root: File = Files.createTempDirectory("local-brief-report").toFile()
        return AgentHost(root, llm) to llm
    }

    @Test
    fun `本地简略模式强制一页纸与简要文风并启用宽松门禁`() {
        val (host, llm) = hostWith("## 总体概览\n\n本报告给出 999 的结论。\n")
        try {
            val dataset = host.datasetOf("orders.csv", "渠道,金额\n线上,120\n", importedAt = 1)
            val result = host.report(
                dataset,
                styleOverrides = mapOf(
                    "analysis.reportType" to "standard",
                    "analysis.depth" to "deep",
                    "analysis.style" to "professional",
                ),
                localBrief = true,
            )
            val prompt = llm.prompts.joinToString("\n")
            assertTrue("报告类型提示词应为一页纸执行摘要", prompt.contains("<report_type name=\"一页纸执行摘要\">"))
            assertTrue("文风提示词应为高管摘要", prompt.contains("<writing_style name=\"高管摘要\">"))
            assertEquals("classic", result.engineId)
            assertFalse("本地宽松门禁允许 ≤2 条未溯源数字", result.gateFailed)
            assertFalse(result.view.gate.gateFailed)
            assertTrue(result.review?.passed == true)
            assertTrue(result.view.qualityNotes.any { it.contains("宽松档") })
        } finally {
            host.close()
        }
    }

    @Test
    fun `本地简略模式忽略调用方传入的非经典引擎并强制经典`() {
        val (host, llm) = hostWith("## 总体概览\n\n本报告给出 999 的结论。\n")
        try {
            val dataset = host.datasetOf("orders.csv", "渠道,金额\n线上,120\n", importedAt = 1)
            val result = host.report(
                dataset,
                styleOverrides = mapOf(
                    "analysis.reportType" to "standard",
                    "analysis.depth" to "deep",
                    ReportMaterialPolicy.ENGINE_KEY to "report-deepdive",
                ),
                engineId = "report-deepdive",
                localBrief = true,
            )
            assertEquals("classic", result.engineId)
            assertFalse(result.view.gate.gateFailed)
            assertTrue(result.view.qualityNotes.any { it.contains("宽松档") })
            val prompt = llm.prompts.joinToString("\n")
            assertTrue(prompt.contains("一页纸执行摘要"))
        } finally {
            host.close()
        }
    }

    @Test
    fun `本地简略模式零数字正文明确标注 SKIPPED 而不是静默通过`() {
        val (host, _) = hostWith("## 总体概览\n\n本报告没有可核对的数字。\n")
        try {
            val dataset = host.datasetOf("orders.csv", "渠道,金额\n线上,120\n", importedAt = 1)
            val result = host.report(
                dataset,
                styleOverrides = mapOf("analysis.reportType" to "standard"),
                localBrief = true,
            )
            assertEquals("classic", result.engineId)
            assertFalse("零数字不触发宽松硬拦，但必须留下 SKIPPED 注记", result.gateFailed)
            assertEquals(0, result.verification.checked)
            assertEquals(ProvenanceVerdict.SKIPPED, result.verdict)
            assertTrue(
                result.view.qualityNotes.any { it.contains("SKIPPED") && it.contains("不代表通过") },
            )
        } finally {
            host.close()
        }
    }

    @Test
    fun `非本地模式保持严格门禁`() {
        val (host, _) = hostWith("## 总体概览\n\n本报告给出 999 的结论。\n")
        try {
            val dataset = host.datasetOf("orders.csv", "渠道,金额\n线上,120\n", importedAt = 1)
            val result = host.report(
                dataset,
                styleOverrides = mapOf("analysis.reportType" to "standard", "analysis.depth" to "standard"),
                localBrief = false,
            )
            assertTrue("非本地严格要求未溯源数字必须为 0", result.gateFailed)
        } finally {
            host.close()
        }
    }
}
