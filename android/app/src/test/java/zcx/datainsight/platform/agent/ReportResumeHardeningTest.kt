package zcx.datainsight.platform.agent

import com.stragent.agent.AgentCheckpointStore
import com.stragent.agent.AgentIntegratedOrchestrator
import com.stragent.agent.PluginRegistry
import com.stragent.core.ai.InsightOrchestrator
import com.stragent.core.csv.ColumnType
import com.stragent.core.dataset.Dataset
import com.stragent.core.dataset.TextContent
import com.stragent.core.dataset.TextSegment
import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import com.stragent.core.ports.PrefsStore
import com.stragent.core.report.ReportLib
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * 报告链断点续传与远端抖动韧性（2026-12-17）：
 *  - 经典正文综述的要点缓存/章节草稿/门禁修订草稿经真实 [FileDatasetStore] 落盘，异常后重跑从断点续；
 *  - 单 Agent 引擎的传输异常原样上抛并保留 checkpoint，不再被吞成「回落经典 + clearAll 从头重算」。
 */
class ReportResumeHardeningTest {
    private val pointsJson =
        """{"points":[{"text":"销售额增长 45.3（段 1）","quote":"销售额增长 45.3","segment":1}],"keyNumbers":["45.3"],"summary":"要点概述"}"""

    private fun tempDir(name: String): File = Files.createTempDirectory(name).toFile()

    private fun proseDataset(vararg segments: String): Dataset = Dataset(
        name = "材料.md",
        importedAt = 1,
        columns = emptyList(),
        rows = emptyList(),
        columnTypes = emptyList(),
        text = TextContent(segments.mapIndexed { i, s -> TextSegment(i + 1, s, TextSegment.Kind.PARAGRAPH) }),
    )

    private fun longSegments(n: Int, chars: Int = 3500): List<String> =
        List(n) { i -> "第${i + 1}部分。" + "内容句子充数。".repeat(chars / 7) }

    private fun systemOf(messages: List<Pair<String, String>>): String =
        messages.firstOrNull { it.first == "system" }?.second.orEmpty()

    private fun userOf(messages: List<Pair<String, String>>): String =
        messages.firstOrNull { it.first == "user" }?.second.orEmpty()

    private class RoutingLlm(private val route: (List<Pair<String, String>>) -> String) : LlmClient {
        val calls = java.util.Collections.synchronizedList(mutableListOf<List<Pair<String, String>>>())
        override fun chat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
        ): ChatResult {
            calls += messages
            val text = route(messages)
            return ChatResult(text, 10)
        }
    }

    private class MapPrefs : PrefsStore {
        private val map = mutableMapOf<String, String>()
        override fun get(key: String, fallback: String): String = map[key] ?: fallback
        override fun set(key: String, value: String) { map[key] = value }
        override fun remove(key: String) { map.remove(key) }
    }

    private class MapStore : com.stragent.core.ports.DatasetStore {
        private val map = mutableMapOf<String, String>()
        override fun put(key: String, value: String) { map[key] = value }
        override fun get(key: String): String? = map[key]
        override fun remove(key: String) { map.remove(key) }
        override fun keys(): List<String> = map.keys.toList()
    }

    @Test
    fun `纯正文综述断点续传——FileDatasetStore 落盘章节草稿，重跑命中要点缓存且只补剩余章节`() {
        val prefsDir = tempDir("di-resume-prefs-")
        val kvDir = tempDir("di-resume-kv-")
        val ds = proseDataset(*longSegments(12).toTypedArray())
        val genCalls = AtomicInteger()
        val failingLlm = RoutingLlm { messages ->
            when {
                systemOf(messages).contains("文本分析员") -> pointsJson
                systemOf(messages).contains("资深数据分析师") -> {
                    genCalls.incrementAndGet()
                    // 分章有界并发下只有首章能写成：其余章节一律失败，首轮落盘恒为 1 个槽位
                    if (userOf(messages).contains("带「## 概述」标题")) {
                        "## 章节\n\n材料显示销售额增长 45.3（段 1），整体向好。"
                    } else {
                        // 等首章真实落盘后再注入故障，避免并发调度让样本偶发从头重跑。
                        val persisted = FileDatasetStore(kvDir)
                        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
                        while (persisted.keys().none { it.startsWith("review-draft.") } && System.nanoTime() < deadline) {
                            Thread.sleep(10)
                        }
                        throw LlmTransportException("模型通道返回 HTTP 503")
                    }
                }
                else -> "[]"
            }
        }
        val first = InsightOrchestrator(
            failingLlm, FilePrefsStore(prefsDir), drafts = FileDatasetStore(kvDir), model = "m",
        )
        try {
            first.generateInsight(ds)
            fail("第二章应抛出传输异常")
        } catch (expected: LlmTransportException) {
            assertTrue(expected.message.orEmpty().contains("503"))
        }
        assertTrue("并发首轮中途即遇异常：${genCalls.get()}", genCalls.get() >= 2)
        val persisted = FileDatasetStore(kvDir)
        assertTrue(
            "第一章草稿应已落盘到 agent/kv：${persisted.keys()}",
            persisted.keys().any { it.startsWith("review-draft.") },
        )
        assertTrue(
            "要点 map 应按块落盘：${persisted.keys()}",
            persisted.keys().any { it.startsWith("textpoints.") },
        )

        val resumedLlm = RoutingLlm { messages ->
            when {
                systemOf(messages).contains("文本分析员") -> error("要点已在缓存，不应再次调用模型")
                systemOf(messages).contains("修订员") -> "## 章节\n\n材料显示销售额增长 45.3（段 1），整体向好。"
                systemOf(messages).contains("资深数据分析师") -> "## 章节\n\n材料显示销售额增长 45.3（段 1），整体向好。"
                else -> "[]"
            }
        }
        val second = InsightOrchestrator(
            resumedLlm, FilePrefsStore(prefsDir), drafts = FileDatasetStore(kvDir), model = "m",
        )
        val out = second.generateInsight(ds)
        val sectionCount = out.chapters?.size ?: 0
        assertTrue("长材料分章至少 3 章：$sectionCount", sectionCount >= 3)
        assertEquals(
            "只补写剩余章节",
            sectionCount - 1,
            resumedLlm.calls.count { systemOf(it).contains("资深数据分析师") },
        )
        assertEquals(
            "要点 map 全部命中缓存",
            0,
            resumedLlm.calls.count { systemOf(it).contains("文本分析员") },
        )
        assertTrue(out.report.contains("## 章节"))
        assertFalse(
            "交付后清理综述断点键：${persisted.keys()}",
            FileDatasetStore(kvDir).keys().any { it.startsWith("review-") },
        )
    }

    @Test
    fun `AgentHost 文本综述——异常后重跑不重打生成调用，走真实素材与草稿存储`() {
        val root = tempDir("di-resume-host-")
        val ds = proseDataset("销售额增长 45.3（第一季度）。", "成本保持稳定。")
        val overrides = mapOf(
            ReportLib.INDUSTRY_PREF_KEY to "general",
            ReportLib.TYPE_PREF_KEY to "standard",
            ReportLib.STYLE_PREF_KEY to "professional",
            ReportLib.DEPTH_PREF_KEY to "standard",
        )
        val firstLlm = RoutingLlm { messages ->
            when {
                systemOf(messages).contains("文本分析员") -> pointsJson
                systemOf(messages).contains("资深数据分析师") -> "总额 77777 元（段 1）。"
                systemOf(messages).contains("修订员") -> throw LlmTransportException("模型调用超时（超过 12 分钟未返回）")
                else -> "[]"
            }
        }
        val firstHost = AgentHost(root, firstLlm)
        try {
            firstHost.report(ds, styleOverrides = overrides, engineId = "report-deepdive")
            fail("门禁修订调用应抛出传输异常")
        } catch (expected: LlmTransportException) {
            assertTrue(expected.message.orEmpty().contains("超时"))
        }
        assertTrue(
            "生成稿应已落盘：${FileDatasetStore(File(root, "kv")).keys()}",
            FileDatasetStore(File(root, "kv")).keys().any { it.startsWith("review-draft.") },
        )

        val secondLlm = RoutingLlm { messages ->
            when {
                systemOf(messages).contains("文本分析员") -> error("要点应命中缓存")
                systemOf(messages).contains("资深数据分析师") -> error("生成稿已落盘，不应重打")
                systemOf(messages).contains("修订员") -> "总额 45.3 元（段 1）。"
                else -> "[]"
            }
        }
        val secondHost = AgentHost(root, secondLlm)
        val result = secondHost.report(ds, styleOverrides = overrides, engineId = "report-deepdive")
        assertFalse("终稿不应保留清单外数字：${result.report}", result.report.contains("77777"))
        assertTrue("终稿应来自已落盘草稿的修订：${result.report}", result.report.contains("45.3"))
        assertEquals(0, secondLlm.calls.count { systemOf(it).contains("资深数据分析师") })
        assertEquals(0, secondLlm.calls.count { systemOf(it).contains("文本分析员") })
        assertFalse(
            "交付后清理综述断点键：${FileDatasetStore(File(root, "kv")).keys()}",
            FileDatasetStore(File(root, "kv")).keys().any { it.startsWith("review-") },
        )
    }

    @Test
    fun `单 Agent 引擎传输异常原样上抛且保留断点——不吞成回落经典也不 clearAll`() {
        val prefs = MapPrefs().apply { set("agent.engine", "report-standard") }
        val root = tempDir("di-agent-checkpoint-")
        val store = AgentCheckpointStore(File(root, "checkpoints"))
        val ds = Dataset(
            name = "t.csv",
            importedAt = 1,
            columns = listOf("区域", "销售额"),
            rows = listOf(listOf("West", "1"), listOf("East", "2")),
            columnTypes = listOf(ColumnType.TEXT, ColumnType.NUMBER),
            sourceRows = 2,
        )
        val calls = AtomicInteger()
        val llm = object : LlmClient {
            override fun chat(
                model: String,
                messages: List<Pair<String, String>>,
                temperature: Double,
                maxTokens: Int,
            ): ChatResult {
                if (calls.incrementAndGet() == 1) return ChatResult("""{"tool":"get_overview","args":{}}""", 10)
                throw java.io.IOException("模拟远端 503")
            }
        }
        val orch = AgentIntegratedOrchestrator(
            InsightOrchestrator(llm, prefs, MapStore(), search = null, model = "test"),
            llm, prefs, PluginRegistry(File(root, "plugins").apply { mkdirs() }), checkpoints = store,
        )
        try {
            orch.generateInsight(ds)
            fail("远端传输异常应原样上抛")
        } catch (expected: java.io.IOException) {
            assertEquals("模拟远端 503", expected.message)
        }
        assertEquals("异常直接上抛，不回落经典再打一轮", 2, calls.get())
        assertTrue(
            "异常路径必须保留断点供续跑，不能 clearAll",
            File(root, "checkpoints").walkTopDown().any { it.isFile },
        )
    }
}
