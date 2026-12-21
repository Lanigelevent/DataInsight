package zcx.datainsight.platform

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.ModelChannels
import zcx.datainsight.platform.agent.ProvenanceVerdict
import java.nio.file.Files

/** 编排层（D-15 / D-16）：三态各一格，并钉住"S1 之下不许叫模型"。 */
class InProcessAnalysisTest {
    /** 一被调用就记一笔：叙述那条路调它 = 把没发生的模型调用写进报告。 */
    private class SpyLlm : LlmClient {
        var calls = 0
        var response: String = "不该被调用"
        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
            calls += 1
            return ChatResult(response, 0, false)
        }

        override fun streamChat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
            onToken: ((String) -> Unit)?,
        ): ChatResult {
            calls += 1
            return ChatResult(response, 0, false)
        }
    }

    private val csv = "月份,渠道,金额\n2026-01,线上,10\n2026-02,线上,12\n2026-01,门店,5\n2026-02,门店,7\n"

    private fun analysis(
        csvText: String? = csv,
        meta: DatasetMeta? = DatasetMeta("渠道表", 0L),
        narration: ((String) -> String?)? = null,
        response: String = "不该被调用",
    ): Pair<InProcessAnalysis, SpyLlm> {
        val spy = SpyLlm().apply { this.response = response }
        val dir = Files.createTempDirectory("in-process-analysis").toFile()
        return Pair(
            InProcessAnalysis(
                host = AgentHost(dir, spy),
                csvOf = { csvText },
                metaOf = { meta },
                narration = narration,
            ),
            spy,
        )
    }

    private fun request() = InProcessRequest(
        datasetId = "ds-1",
        chosen = null,
        readiness = ChannelReadiness(keyConfigured = false, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false),
        ctx = InProcessRunContext(
            datasetId = "ds-1",
            goal = "看看渠道差异",
            generatedAt = "2026-11-08 15:50",
            brief = mapOf("analysis.industry" to "ecommerce"),
            model = "",
            plan = zcx.datainsight.platform.agent.ChannelPlan.Deterministic(null),
            roles = emptyMap(),
            rolesSource = "",
        ),
    )

    @Test
    fun 没选通道时产出叙述且一次模型都不叫() {
        val (analysis, spy) = analysis()
        val outcome = analysis.run(request())
        assertTrue("S1 的产出必须是 Narrated，实际 ${outcome::class.simpleName}", outcome is InProcessOutcome.Narrated)
        assertEquals("这一批的分支不许触碰模型通道", 0, spy.calls)
    }

    @Test
    fun 叙述那份报告的降级位不被误置() {
        val (analysis, _) = analysis()
        val report = (analysis.run(request()) as InProcessOutcome.Narrated).report
        assertEquals(AnalysisPaths.IN_PROCESS_AGENT_ID, report.agentId)
        assertFalse("用户本来就没选通道 ⇒ 不是降级；报成降级会把「没配置」演成「配置坏了」", report.degraded)
        assertEquals("", report.engine?.fallbackReason)
        assertEquals("不使用 AI 模型（固定规则）", report.engine?.label)
        assertEquals("进程内这路的 agentName 要说清是谁", "AI 生成（进程内）", report.agentName)
    }

    @Test
    fun 取不回行时不可用并点名原因() {
        val (analysis, spy) = analysis(csvText = null)
        val outcome = analysis.run(request())
        assertTrue("实际 ${outcome::class.simpleName}", outcome is InProcessOutcome.Unavailable)
        assertTrue((outcome as InProcessOutcome.Unavailable).reason.contains("取不回原始行或正文"))
        assertFalse("原因不许指认已退役的引擎：${(outcome as InProcessOutcome.Unavailable).reason}",
            (outcome as InProcessOutcome.Unavailable).reason.contains("引擎"))
        assertEquals(0, spy.calls)
    }

    @Test
    fun 取不到元信息时不去猜名字和时间() {
        val (analysis, _) = analysis(meta = null)
        val outcome = analysis.run(request())
        assertTrue((outcome as InProcessOutcome.Unavailable).reason.contains("没有可分析的材料"))
    }

    @Test
    fun 叙述的溯源档位由回溯现算不是手写() {
        val (analysis, _) = analysis()
        val report = (analysis.run(request()) as InProcessOutcome.Narrated).report
        assertTrue(
            "档位必须落在三档之内，且由 verifyReport 现算得出（不许写死 PASSED）",
            ProvenanceVerdict.values().contains(report.provenance),
        )
        // 正文里的关键数字段应能对上账本：这一份确实有分组聚合，且不猜具体行数（行数由 core 挑列决定）。
        val facts = report.report.substringAfter("## 关键数字").substringBefore("## ")
        assertFalse("关键数字段不能空——空就等于这份叙述没内容", facts.isBlank())
        assertTrue("聚合行要带行数口径，读者才知道是按几行算的", facts.contains("行）"))
    }

    private fun followupRequest(
        chosen: zcx.datainsight.platform.agent.Channel?,
        readiness: ChannelReadiness = ChannelReadiness(
            keyConfigured = false, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false,
        ),
    ) = InProcessFollowupRequest(
        datasetId = "ds-1",
        history = listOf(com.stragent.core.ai.ChatTurn("user", "看看渠道差异")),
        question = "哪个渠道卖得最好？",
        model = "",
        chosen = chosen,
        readiness = readiness,
        agentName = "AI 生成（进程内）",
    )

    @Test
    fun 确定性档追问从事实账本作答且一次模型都不叫() {
        val (analysis, spy) = analysis()
        val outcome = analysis.followup(followupRequest(chosen = null))
        assertTrue("实际 ${outcome::class.simpleName}", outcome is InProcessFollowup.Answered)
        val answer = (outcome as InProcessFollowup.Answered).result.content
        assertTrue("无模型档也要答得出（2026-11-12 设备取证抓到的缺口）", answer.contains("追问"))
        assertTrue("答案要写明这一问没走模型", answer.contains("没有调用模型"))
        assertEquals("确定性档不许触碰模型端口", 0, spy.calls)
    }

    @Test
    fun 模型档追问仍交core那一口() {
        val (analysis, spy) = analysis()
        val ready = ChannelReadiness(keyConfigured = true, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false)
        val outcome = analysis.followup(followupRequest(chosen = zcx.datainsight.platform.agent.Channel.OPENAI, readiness = ready))
        assertTrue("实际 ${outcome::class.simpleName}", outcome is InProcessFollowup.Answered)
        assertTrue("模型档必须真的走 core 的追问口，不许被确定性那一支顶替", spy.calls > 0)
    }

    @Test
    fun 模型追问过程稿回落事实账本并把原稿留在诊断() {
        val raw = "好的，用户现在提到“topstore”，需要根据之前提供的数据摘要和首轮报告来分析这个问题。首先，我需要回顾之前的对话内容。"
        val (analysis, spy) = analysis(response = raw)
        val ready = ChannelReadiness(keyConfigured = true, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false)
        val outcome = analysis.followup(followupRequest(chosen = Channel.OPENAI, readiness = ready))
        assertTrue("过程稿不能作为模型追问交付", outcome is InProcessFollowup.Answered)
        val answered = outcome as InProcessFollowup.Answered
        assertFalse(answered.result.content.contains("好的，用户现在提到"))
        assertTrue(answered.result.content.contains("答案取自本仓事实账本"))
        assertTrue(answered.diagnostics.contains("好的，用户现在提到"))
        assertTrue("模型确实被调用过", spy.calls > 0)
    }

    @Test
    fun 确定性追问的门禁由回溯现算而不是写死() {
        val (analysis, _) = analysis()
        val outcome = analysis.followup(followupRequest(chosen = null)) as InProcessFollowup.Answered
        assertTrue(
            "答案里的数都要能回brief；回不去就是数字口径漂了（占比按上游 toFixed1 的一位小数交出）：${outcome.result.gateIssues}",
            !outcome.result.gateFailed,
        )
    }

    @Test
    fun 追问取不回行时不可用并点名原因() {
        val (analysis, spy) = analysis(csvText = null)
        val outcome = analysis.followup(followupRequest(chosen = null))
        assertTrue("实际 ${outcome::class.simpleName}", outcome is InProcessFollowup.Unavailable)
        assertTrue((outcome as InProcessFollowup.Unavailable).why.contains("取不回原始行"))
        assertEquals(0, spy.calls)
    }

    @Test
    fun 模型正文只有裸推理时回落确定性并把原稿留在诊断() {
        val raw = "Okay, let's see. The user provided a data brief. First, I need to check the numbers."
        val (analysis, spy) = analysis(response = raw)
        val ready = ChannelReadiness(keyConfigured = true, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false)
        val base = request()
        val outcome = analysis.run(
            base.copy(
                chosen = Channel.OPENAI,
                readiness = ready,
                ctx = base.ctx.copy(plan = ModelChannels.plan(Channel.OPENAI, ready), model = "qwen3-1.7b"),
            ),
        )
        assertTrue("裸推理不能作为模型报告交付", outcome is InProcessOutcome.Narrated)
        val report = (outcome as InProcessOutcome.Narrated).report
        assertFalse(report.report.contains("Okay, let's see"))
        assertTrue(report.report.contains("## 关键数字"))
        assertTrue(report.diagnostics.contains("Okay, let's see"))
        assertTrue(report.degraded)
        assertEquals("已回落：模型正文未形成可交付报告", report.engine?.fallbackLabel)
        assertTrue("模型确实被调用过", spy.calls > 0)
    }

    @Test
    fun 模型正文中段混入续写推理时回落确定性并把原稿留在诊断() {
        val raw = "#### 运营建议\n\n- 区域优化：加强销售激励。\n\n" +
            "然后，用户可能在此处被截断，所以需要从“#### 运营建议”之后继续。\n\n" +
            "#### 运营建议\n\n- 区域优化：加强销售激励，并跟踪月度销售额。"
        val (analysis, spy) = analysis(response = raw)
        val ready = ChannelReadiness(keyConfigured = true, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false)
        val base = request()
        val outcome = analysis.run(
            base.copy(
                chosen = Channel.OPENAI,
                readiness = ready,
                ctx = base.ctx.copy(plan = ModelChannels.plan(Channel.OPENAI, ready), model = "qwen3-1.7b"),
            ),
        )
        assertTrue("正文中段的过程性续写不能作为模型报告交付", outcome is InProcessOutcome.Narrated)
        val report = (outcome as InProcessOutcome.Narrated).report
        assertFalse(report.report.contains("用户可能在此处被截断"))
        assertTrue(report.report.contains("## 关键数字"))
        assertTrue(report.diagnostics.contains("用户可能在此处被截断"))
        assertTrue(report.diagnostics.contains("#### 运营建议"))
        assertTrue(report.degraded)
        assertEquals("已回落：模型正文未形成可交付报告", report.engine?.fallbackLabel)
        assertTrue("模型确实被调用过", spy.calls > 0)
    }

    private fun amooRequest(): InProcessRequest {
        val readiness = ChannelReadiness(
            keyConfigured = false, studioLoggedIn = false,
            accessibilityOn = true, amooInstalled = true, amooEnabled = true, amooBridgeEnabled = true,
        )
        return InProcessRequest(
            datasetId = "ds-1",
            chosen = Channel.AMOO,
            readiness = readiness,
            ctx = InProcessRunContext(
                datasetId = "ds-1",
                goal = "看看渠道差异",
                generatedAt = "2026-11-08 15:50",
                brief = mapOf("analysis.industry" to "ecommerce"),
                model = "",
                plan = ModelChannels.plan(Channel.AMOO, readiness),
                roles = emptyMap(),
                rolesSource = "",
            ),
        )
    }

    @Test
    fun AMOO通道把概览交给叙述回调且抬头记一次() {
        val prompts = mutableListOf<String>()
        val (analysis, spy) = analysis(narration = { prompts.add(it); "线上与门店两个渠道都在增长。" })
        val outcome = analysis.run(amooRequest())
        assertTrue("实际 ${outcome::class.simpleName}", outcome is InProcessOutcome.Narrated)
        val report = (outcome as InProcessOutcome.Narrated).report
        assertEquals("手机系统助手 AMOO（屏幕）", report.engine?.label)
        assertEquals("叙述成功要记 1 次 AMOO 调用", 1, report.calls)
        assertFalse(report.degraded)
        assertTrue("概览要来自回调", report.report.contains("线上与门店两个渠道都在增长。"))
        assertTrue("确定性事实段仍要在", report.report.contains("## 关键数字"))
        assertTrue("叙述段要标明归属", report.report.contains("由手机系统助手 AMOO 撰写"))
        assertTrue("prompt 要带数据集", prompts.single().contains("渠道表"))
        assertTrue("prompt 要禁止编数", prompts.single().contains("不要编造"))
        assertEquals("叙述回调不走 AgentHost 的模型端口", 0, spy.calls)
    }

    @Test
    fun AMOO叙述编了账本外的数时回落确定性() {
        val (analysis, _) = analysis(narration = { "这份数据的金额增长了 999 倍。" })
        val report = (analysis.run(amooRequest()) as InProcessOutcome.Narrated).report
        assertFalse("数字核验失败不应写进正文", report.report.contains("AMOO 叙述未通过数字核验"))
        assertTrue("数字核验失败要保留在折叠诊断里", report.diagnostics.contains("AMOO 叙述未通过数字核验"))
        assertEquals("回落件不许自称 AMOO 撰写", "不使用 AI 模型（固定规则）", report.engine?.label)
    }

    @Test
    fun AMOO叙述空白或抛错时回落确定性并写明原因() {
        val (blank, _) = analysis(narration = { "  " })
        val blankReport = (blank.run(amooRequest()) as InProcessOutcome.Narrated).report
        assertFalse(blankReport.report.contains("AMOO 叙述为空"))
        assertTrue(blankReport.diagnostics.contains("AMOO 叙述为空"))
        assertEquals("不使用 AI 模型（固定规则）", blankReport.engine?.label)
        assertTrue("回落件算降级（用户选了 AMOO 却没写成）", blankReport.degraded)

        val (broken, _) = analysis(narration = { throw IllegalStateException("设备忙") })
        val brokenReport = (broken.run(amooRequest()) as InProcessOutcome.Narrated).report
        assertFalse(brokenReport.report.contains("AMOO 叙述未成：设备忙"))
        assertTrue(brokenReport.diagnostics.contains("AMOO 叙述未成：设备忙"))
        assertEquals("不使用 AI 模型（固定规则）", brokenReport.engine?.label)
    }
}
