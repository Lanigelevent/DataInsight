package zcx.datainsight.platform.text

import com.stragent.core.ai.GenerationCancelled
import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T2：文本总结运行链（宿主侧）。钉住五件事：
 * ① 成功路径把要点/数字折算成机检三态（命中=已核、未中=未核），不是把模型原话当"已核"；
 * ② 失败块如实点名（材料不完整不静默）；
 * ③ 模型全失败按上游硬拒绝交 Failed（不返回空白总结）；
 * ④ 取消交 Cancelled（不落报告）；
 * ⑤ 空正文直接拒绝（不跑模型）。
 */
class TextSummaryRunnerTest {

    private class FakeLlm(private val handler: (system: String) -> String) : LlmClient {
        override fun chat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
        ): ChatResult {
            val system = messages.firstOrNull { it.first == "system" }?.second.orEmpty()
            return ChatResult(handler(system), totalTokens = 10)
        }
    }

    private val prose = "门店本月客流 12,900 人次，同比上升。\n\n促销带来的新客占三成。"

    private fun runner(handler: (String) -> String): TextSummaryRunner = TextSummaryRunner(
        llm = FakeLlm(handler),
        model = "fake-model",
        modelLabel = "fake-model",
        channelLabel = "测试通道",
    )

    private fun request(cancel: () -> Boolean = { false }, text: String = prose, skipCod: Boolean = false) = TextSummaryRequest(
        datasetId = "ds-test",
        datasetName = "演示.txt",
        importedAt = 1_700_000_000_000,
        prose = text,
        kind = TextReportKind.SUMMARY,
        skipCod = skipCod,
        cancel = cancel,
    )

    @Test
    fun `成功路径的要点与数字按原文机检分三态`() {
        val outcome = runner { system ->
            if (system.contains("提取要点")) {
                """{"points":[{"text":"客流上升","quote":"客流","segment":1},{"text":"改写的","quote":"客流上涨了","segment":1}],"keyNumbers":["12,900"],"summary":"本块概述"}"""
            } else {
                "门店客流本月上升，新客占三成。"
            }
        }.run(request())
        val summarized = outcome as? TextSummaryOutcome.Summarized ?: error("应成功：$outcome")
        val report = summarized.report
        assertEquals(2, report.points.size)
        assertEquals(CiteState.VERIFIED, report.points[0].state)
        assertEquals("改写引文必须落未核", CiteState.UNCHECKED, report.points[1].state)
        assertEquals(1, report.numbers.size)
        assertEquals(CiteState.VERIFIED, report.numbers.single().state)
        assertTrue("摘要来自模型归并稿", report.summary.contains("门店客流"))
        assertEquals("测试通道", report.channelLabel)
        assertEquals(TextReportKind.SUMMARY, report.kind)
    }

    @Test
    fun `模型全失败交硬拒绝理由`() {
        val outcome = runner { throw IllegalStateException("网络故障") }.run(request())
        val failed = outcome as? TextSummaryOutcome.Failed ?: error("应失败：$outcome")
        assertTrue("理由要点名全部块失败：${failed.reason}", failed.reason.contains("全部"))
    }

    @Test
    fun `取消交 Cancelled 不落报告`() {
        val outcome = runner { """{"points":[],"keyNumbers":[],"summary":"x"}""" }.run(request(cancel = { true }))
        assertTrue("应取消：$outcome", outcome is TextSummaryOutcome.Cancelled)
    }

    @Test
    fun `空正文直接拒绝不跑模型`() {
        var called = false
        val outcome = runner { called = true; "x" }.run(request(text = "   \n  "))
        val failed = outcome as? TextSummaryOutcome.Failed ?: error("应失败：$outcome")
        assertTrue("空正文要讲清没有材料：${failed.reason}", failed.reason.contains("空的"))
        assertTrue("空正文不许调用模型", !called)
    }

    @Test
    fun `取消只认 cancelSignal 模型自抛取消归块失败`() {
        /* 上游 map 阶段的并行收集器把块内异常（含 GenerationCancelled）折成块失败；
         * 真正的取消走 cancelSignal（上面那格）。全部块失败 ⇒ 硬拒绝，不返回空白总结。 */
        val outcome = runner { throw GenerationCancelled("文本总结已取消") }.run(request())
        val failed = outcome as? TextSummaryOutcome.Failed ?: error("应失败：$outcome")
        assertTrue("理由要点名全部块失败：${failed.reason}", failed.reason.contains("全部"))
    }

    @Test
    fun `skipCod 时不跑密度优化轮`() {
        /* 真机 ed1517dc 读数：本机 1.7B 把「密度优化」指令复述成正文（思维泄漏）。
         * 本机通道把 maxWords 压到上游 CoD 触发阈（>=400）以下 ⇒ 不出现密度优化调用。 */
        val systems = mutableListOf<String>()
        val runner = TextSummaryRunner(
            llm = FakeLlm { system ->
                systems.add(system)
                if (system.contains("提取要点")) {
                    """{"points":[{"text":"客流上升","quote":"客流","segment":1}],"keyNumbers":[],"summary":"本块概述"}"""
                } else {
                    "总结正文。"
                }
            },
            model = "m", modelLabel = "m", channelLabel = "本机模型（本地推理）",
        )
        val outcome = runner.run(request(skipCod = true))
        assertTrue("应成功：$outcome", outcome is TextSummaryOutcome.Summarized)
        assertTrue("跳 CoD 后不该出现密度优化调用：$systems", systems.none { it.contains("密度优化") })
    }

    @Test
    fun `默认档仍跑密度优化轮（对照）`() {
        val systems = mutableListOf<String>()
        val runner = TextSummaryRunner(
            llm = FakeLlm { system ->
                systems.add(system)
                if (system.contains("提取要点")) {
                    """{"points":[{"text":"客流上升","quote":"客流","segment":1}],"keyNumbers":[],"summary":"本块概述"}"""
                } else {
                    "总结正文。"
                }
            },
            model = "m", modelLabel = "m", channelLabel = "云端通道",
        )
        runner.run(request(skipCod = false))
        assertTrue("云端档必须保留密度优化轮：$systems", systems.any { it.contains("密度优化") })
    }
}
