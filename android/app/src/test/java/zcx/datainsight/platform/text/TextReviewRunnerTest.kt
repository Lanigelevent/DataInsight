package zcx.datainsight.platform.text

import com.stragent.core.ai.GenerationCancelled
import com.stragent.core.ai.InsightResult
import com.stragent.core.verify.VerificationResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.AgentRunResult
import zcx.datainsight.platform.agent.ProvenanceVerdict
import zcx.datainsight.platform.agent.ReportView

/**
 * T2 二刀：章节综述运行链。钉住四件事：
 * ① Reviewed 映射（门禁未过落副行、性质句随归档件、正文逐字）；
 * ② Dataset 带 text 且空正文不调用宿主；
 * ③ 取消 /宿主异常 / 空稿各自分档，不拿空报告交差；
 * ④ 入口取消位先查一次（协作式取消的第一次机会）。
 */
class TextReviewRunnerTest {

    private fun runResult(report: String, gate: Boolean = false, elapsed: Long = 1_234): AgentRunResult {
        val result = InsightResult(report = report)
        return AgentRunResult(
            datasetName = "演示.txt",
            rows = 0,
            report = report,
            engineId = "stragent",
            gateFailed = gate,
            verification = VerificationResult(0, emptyList(), emptyList(), emptyList(), emptyList(), emptyList(), 0),
            view = ReportView.of(result, ProvenanceVerdict.SKIPPED),
            elapsedMs = elapsed,
        )
    }

    private fun runner(host: ReviewReportHost) = TextReviewRunner(host, "测试通道", "fake-model")

    private fun request(cancel: () -> Boolean = { false }, text: String = "第一段。\n\n第二段。") =
        TextReviewRequest("ds-test", "演示.txt", 0L, text, cancel = cancel)

    @Test
    fun `混合记录综述构造 rows 与 text 并存`() {
        /* T3-b：综述是唯一吃双轨材料的链——Dataset 必须同时带表与段落。 */
        var rows = -1
        var cols = -1
        var textSegs = -1
        val runner = TextReviewRunner(
            host = ReviewReportHost { dataset, _ ->
                rows = dataset.rows.size
                cols = dataset.columns.size
                textSegs = dataset.text?.segments?.size ?: -1
                runResult("# 双轨综述")
            },
            channelLabel = "t",
            modelLabel = "m",
        )
        val outcome = runner.run(
            TextReviewRequest("ds", "季报.docx", 0L, "第一段。\n\n第二段。", tableCsv = "store,sales\neast,2400\n"),
        )
        assertTrue("应成功：$outcome", outcome is TextReviewOutcome.Reviewed)
        assertEquals("表半行数", 1, rows)
        assertEquals("表半列数", 2, cols)
        assertEquals("正文半段数", 2, textSegs)
    }

    @Test
    fun `Reviewed 映射由谁生成与门禁`() {
        val outcome = runner { _, _ -> runResult("# 报告正文", gate = true) }.run(request())
        val reviewed = outcome as? TextReviewOutcome.Reviewed ?: error("应成功：$outcome")
        assertEquals("# 报告正文", reviewed.review.markdown)
        assertTrue(reviewed.review.gateFailed)
        assertTrue("副行必须带通道", reviewed.review.caption().contains("测试通道"))
        assertTrue("门禁未过必须落在副行", reviewed.review.caption().contains("门禁未过"))
        assertEquals(2, reviewed.review.segmentCount)
        assertTrue("归档件带性质句", reviewed.review.archiveMarkdown().contains(TextChapterReview.NATURE_LINE))
        assertTrue("归档件正文逐字", reviewed.review.archiveMarkdown().contains("# 报告正文"))
    }

    @Test
    fun `Dataset 带 text 且空正文不调用宿主`() {
        var called = false
        val failed = runner { _, _ -> called = true; runResult("x") }.run(request(text = "  \n "))
        assertTrue("空正文要讲清没有材料：$failed", (failed as? TextReviewOutcome.Failed)?.reason?.contains("空的") == true)
        assertFalse("空正文不许调用宿主", called)
        var segments = -1
        runner { dataset, _ ->
            segments = dataset.text?.segments?.size ?: -1
            runResult("x")
        }.run(request())
        assertEquals("Dataset.text 必须在场（综述分支靠它分流）", 2, segments)
    }

    @Test
    fun `取消与异常与空稿分档`() {
        assertTrue("入口取消位要先查", runner { _, _ -> runResult("x") }.run(request(cancel = { true })) is TextReviewOutcome.Cancelled)
        assertTrue(
            "宿主抛取消 ⇒ Cancelled",
            runner { _, _ -> throw GenerationCancelled("取消") }.run(request()) is TextReviewOutcome.Cancelled,
        )
        val failed = runner { _, _ -> throw IllegalStateException("网络故障") }.run(request())
        assertTrue("异常要带原因", (failed as? TextReviewOutcome.Failed)?.reason?.contains("网络故障") == true)
        val empty = runner { _, _ -> runResult("   ") }.run(request())
        assertTrue("空稿不拿空报告交差", (empty as? TextReviewOutcome.Failed)?.reason?.contains("空的") == true)
    }
}
