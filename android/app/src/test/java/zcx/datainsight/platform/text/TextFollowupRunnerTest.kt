package zcx.datainsight.platform.text

import com.stragent.core.ai.ChatResult
import com.stragent.core.ai.GenerationCancelled
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T3-a：文本追问（材料只从段落取）。钉住：
 * ① 交给宿主的 Dataset 必须带 text（段落检索分支靠它分流）；
 * ② 材料口径行写明段数/段号范围/"只从段落取"（界面与导出同一句）；
 * ③ 空正文不调用宿主；取消 / 异常 / 空回答各自分档，不拿空回答交差。
 */
class TextFollowupRunnerTest {

    private val prose = "第一段讲门店与客流。\n\n第二段讲促销与库存。"

    private fun request(cancel: () -> Boolean = { false }, text: String = prose) =
        TextFollowupRequest("ds-test", "演示.txt", 0L, text, "门店怎么样?", cancel)

    @Test
    fun `追问走带 text 的 Dataset 并交材料口径`() {
        var segments = -1
        val runner = TextFollowupRunner(
            host = TextFollowupHost { dataset, _, _, _ ->
                segments = dataset.text?.segments?.size ?: -1
                ChatResult("东城店客流上升（段 1）。", 10)
            },
            channelLabel = "测试通道",
            modelLabel = "fake",
        )
        val outcome = runner.ask(request()) as? TextFollowupOutcome.Answered ?: error("应成功")
        assertEquals("Dataset.text 必须在场（段落检索分支靠它分流）", 2, segments)
        assertTrue("材料口径要写段数：${outcome.materialLine}", outcome.materialLine.contains("正文 2 段"))
        assertTrue("材料口径要写段号范围：${outcome.materialLine}", outcome.materialLine.contains("段号 1–2"))
        assertTrue("材料口径要写只从段落取：${outcome.materialLine}", outcome.materialLine.contains("只从段落取"))
        assertEquals("东城店客流上升（段 1）。", outcome.result.content)
    }

    @Test
    fun `空正文不调用宿主`() {
        var called = false
        val runner = TextFollowupRunner(TextFollowupHost { _, _, _, _ -> called = true; ChatResult("x") }, "t", "m")
        val failed = runner.ask(request(text = "  \n")) as? TextFollowupOutcome.Failed ?: error("应失败")
        assertTrue("空正文要讲清没有材料：${failed.reason}", failed.reason.contains("空的"))
        assertFalse("空正文不许调用宿主", called)
    }

    @Test
    fun `取消与异常与空回答分档`() {
        val cancelRunner = TextFollowupRunner(TextFollowupHost { _, _, _, _ -> ChatResult("x") }, "t", "m")
        assertTrue("入口取消位要先查", cancelRunner.ask(request(cancel = { true })) is TextFollowupOutcome.Cancelled)
        val crash = TextFollowupRunner(TextFollowupHost { _, _, _, _ -> throw GenerationCancelled("取消") }, "t", "m")
        assertTrue("宿主抛取消 ⇒ Cancelled", crash.ask(request()) is TextFollowupOutcome.Cancelled)
        val boom = TextFollowupRunner(TextFollowupHost { _, _, _, _ -> throw IllegalStateException("网络故障") }, "t", "m")
        assertTrue("异常要带原因", (boom.ask(request()) as? TextFollowupOutcome.Failed)?.reason?.contains("网络故障") == true)
        val blank = TextFollowupRunner(TextFollowupHost { _, _, _, _ -> ChatResult("   ") }, "t", "m")
        assertTrue("空回答不交差", (blank.ask(request()) as? TextFollowupOutcome.Failed)?.reason?.contains("空的") == true)
    }
}
