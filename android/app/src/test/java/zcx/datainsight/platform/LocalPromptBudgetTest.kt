package zcx.datainsight.platform

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.budgetedLocalPrompt
import zcx.datainsight.platform.studio.StudioPrompt

/**
 * 5.2 调优基线：量一次 classic 提示词的实际字符数，判断本地通道 8k 截断是否咬到。
 *
 * 只做测量与下界守卫（提示词非空、至少一次模型调用）；不判报告质量。
 * 读数从测试输出 `LOCAL_PROMPT_CHARS=…` 现取；据此决定是否值得改截断/提示词。
 */
class LocalPromptBudgetTest {
    private class RecordingLlm : LlmClient {
        data class Call(val roles: List<Pair<String, Int>>, val flat: Int)

        val prompts = mutableListOf<String>()
        val calls = mutableListOf<Call>()

        private fun record(messages: List<Pair<String, String>>) {
            val flat = StudioPrompt.flatten(messages)
            prompts += flat
            calls += Call(messages.map { it.first to it.second.length }, flat.length)
        }

        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
            record(messages)
            return ChatResult("# 报告\n\n## 结论\n内容", 64, false)
        }

        override fun streamChat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
            onToken: ((String) -> Unit)?,
        ): ChatResult {
            record(messages)
            val text = "# 报告\n\n## 结论\n内容"
            onToken?.invoke(text)
            return ChatResult(text, 64, false)
        }
    }

    @Test
    fun `量 classic 提示词字符数 判断 8k 截断是否咬到`() {
        val llm = RecordingLlm()
        val dir = Files.createTempDirectory("prompt-budget").toFile()
        val csv = "月份,渠道,金额\n2026-01,线上,10\n2026-02,线上,12\n2026-01,门店,5\n2026-02,门店,7\n"
        val analysis = InProcessAnalysis(
            host = AgentHost(dir, llm),
            csvOf = { csv },
            metaOf = { DatasetMeta("渠道表", 0L) },
        )
        val request = InProcessRequest(
            datasetId = "ds-1",
            chosen = Channel.LOCAL,
            readiness = ChannelReadiness(
                keyConfigured = false,
                studioLoggedIn = false,
                accessibilityOn = false,
                amooInstalled = false,
                localModelReady = true,
            ),
            ctx = InProcessRunContext(
                datasetId = "ds-1",
                goal = "看看渠道差异",
                generatedAt = "2026-12-04 01:40",
                brief = mapOf("analysis.industry" to "ecommerce"),
                model = "qwen3-1.7b",
                plan = ChannelPlan.Classic(Channel.LOCAL),
                roles = emptyMap(),
                rolesSource = "",
            ),
        )
        analysis.run(request)
        assertTrue("classic 路径至少发过一次模型调用，否则量不到提示词", llm.prompts.isNotEmpty())
        val sizes = llm.prompts.map { it.length }
        println("LOCAL_PROMPT_CHARS=$sizes MAX=${sizes.maxOrNull()}")
        println("LOCAL_PROMPT_CALLS=" + llm.calls.joinToString(" | ") { "flat=${it.flat} roles=${it.roles}" })
        assertTrue("提示词不能为空", sizes.all { it > 0 })
    }

    @Test
    fun `长提示词保留用户任务并截断系统头`() {
        val user = StudioPrompt.flatten(listOf("user" to "任务与数据"))
        val out = budgetedLocalPrompt(
            listOf("system" to "S".repeat(9000), "user" to "任务与数据"),
            budget = 8000,
        )
        assertTrue("预算上限必须守住：${out.length}", out.length <= 8000)
        assertTrue("最新的 user 任务必须整段保留（旧写法会整条切掉）", out.endsWith(user))
        assertTrue("system 契约头保留", out.startsWith("[system]"))
    }

    @Test
    fun `短提示词原样返回`() {
        val messages = listOf("system" to "规则", "user" to "任务")
        assertEquals(StudioPrompt.flatten(messages), budgetedLocalPrompt(messages, budget = 1000))
    }

    @Test
    fun `最新一条超预算时保留头尾并标记`() {
        val out = budgetedLocalPrompt(listOf("user" to "X".repeat(10000)), budget = 8000)
        assertTrue("预算上限必须守住：${out.length}", out.length <= 8000)
        assertTrue("中间截断要有标记", out.contains("…"))
        assertTrue("保留头部", out.startsWith("[user]"))
        assertTrue("保留尾部", out.endsWith("X"))
    }

    @Test
    fun `追问历史按新到旧装箱 最新问题保留`() {
        val out = budgetedLocalPrompt(
            listOf(
                "system" to "S".repeat(5000),
                "user" to "问一",
                "assistant" to "答一",
                "user" to "问二",
            ),
            budget = 4000,
        )
        assertTrue("预算上限必须守住：${out.length}", out.length <= 4000)
        assertTrue("最新的追问必须保留", out.contains("问二"))
        assertTrue("system 头仍保留", out.startsWith("[system]"))
    }
}