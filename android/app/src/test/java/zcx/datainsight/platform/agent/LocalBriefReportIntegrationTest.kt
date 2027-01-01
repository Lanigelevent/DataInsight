package zcx.datainsight.platform.agent

import com.stragent.core.dataset.Dataset
import com.stragent.core.dataset.TextContent
import com.stragent.core.dataset.TextSegment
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

    private inner class RoutingLlm(private val report: String) : LlmClient {
        val calls = java.util.Collections.synchronizedList(mutableListOf<List<Pair<String, String>>>())
        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
            calls += messages
            val system = systemOf(messages)
            val user = userOf(messages)
            val reply = when {
                system.contains("文本分析员") ->
                    """{"points":[{"text":"销售额增长 45.3（段 1）","quote":"销售额增长 45.3","segment":1}],"keyNumbers":["45.3"],"summary":"要点"}"""
                system.contains("资深数据分析师") -> report
                system.contains("修订员") -> user.substringAfter("报告：\n").substringBefore("\n\n问题清单：")
                else -> "[]"
            }
            return ChatResult(reply, 10)
        }
    }

    private fun systemOf(messages: List<Pair<String, String>>): String =
        messages.firstOrNull { it.first == "system" }?.second.orEmpty()

    private fun userOf(messages: List<Pair<String, String>>): String =
        messages.lastOrNull { it.first == "user" }?.second.orEmpty()

    private fun longTextDataset(): Dataset = Dataset(
        name = "long.txt",
        importedAt = 1,
        columns = emptyList(),
        rows = emptyList(),
        columnTypes = emptyList(),
        text = TextContent(
            List(12) { i -> TextSegment(i + 1, "第${i + 1}部分。销售额增长 45.3。" + "内容句子充数。".repeat(500)) },
        ),
    )

    private fun briefReport(): String =
        "## 概述\n材料显示销售额增长 45.3（段 1），整体向好。" +
            "本报告依据材料中的记录梳理关键现状、变化与风险，并给出可执行的后续建议，所有判断均以原文数字与段号为依据（段 1）。".repeat(4)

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
    fun `本地简略文本综述单发 400 字且精简 map 缓存独立`() {
        val root: File = Files.createTempDirectory("local-brief-text").toFile()
        val llm = RoutingLlm(briefReport())
        val host = AgentHost(root, llm)
        try {
            val result = host.report(
                dataset = longTextDataset(),
                styleOverrides = mapOf("analysis.reportType" to "standard", "analysis.depth" to "standard"),
                localBrief = true,
            )
            val mapCalls = llm.calls.filter { systemOf(it).contains("文本分析员") }
            assertTrue("长文本应进行要点提取", mapCalls.isNotEmpty())
            assertTrue("本地简略 map 应使用精简提示", mapCalls.all { systemOf(it).contains("最多 4 条要点") })
            val genCalls = llm.calls.filter { systemOf(it).contains("资深数据分析师") }
            assertEquals("本地简略长文本应单发成文，不再写多章", 1, genCalls.size)
            assertTrue("不应再发分章提示", llm.calls.none { userOf(it).contains("本章只写") })
            assertTrue("成文提示应带 400 字上限", userOf(genCalls.single()).contains("字数上限：约 400 字"))
            assertFalse("材料完整时本地宽松门禁不应失败", result.gateFailed)
            assertTrue("宿主仍按一页纸硬上限收口：${result.report.length}", result.report.length <= 400)
            val keys = FileDatasetStore(File(root, "kv")).keys()
            assertTrue("精简 map 应落独立缓存命名空间：$keys", keys.any { it.startsWith("textpoints.brief.") })
            assertTrue("不得写普通 map 缓存键：$keys", keys.none { it.startsWith("textpoints.") && !it.startsWith("textpoints.brief.") })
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
