package zcx.datainsight.platform

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.budgetedLocalPrompt
import zcx.datainsight.platform.agent.compressLocalBrief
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

    @Test
    fun `brief 压缩 去掉 quote 标注保留段号`() {
        val raw = "要点清单（quote 逐字摘自原文）：\n1. 项目位于四区北侧（quote：江北新区中心区地下空间一期项目标段一（四区）管廊连接围护工程位于四区 A 段北侧；段 77）\n2. 基坑深度（quote：开挖深度约 8 米；段 78）"
        val out = budgetedLocalPrompt(listOf("user" to raw), budget = 8000)
        assertTrue("quote 原文应被去掉：$out", !out.contains("quote："))
        assertTrue("段号锚点必须保留：$out", out.contains("（段 77）") && out.contains("（段 78）"))
        assertTrue("要点正文必须保留：$out", out.contains("项目位于四区北侧") && out.contains("基坑深度"))
        assertTrue("压缩后更短", out.length < raw.length)
    }

    @Test
    fun `分析视角正文与 output_requirements 重复时 收成指代不再重复整段`() {
        val req = "使用专业、严谨、客观的书面表达；只陈述材料支持的事实、计算结果与可核验关系；不使用第一人称、个人观点、主观评价、情绪化措辞或夸张措辞；证据不足时明确说明数据缺口与限制，不得编造数字、原因或结论。"
        require(req.length >= 80) { "测试前提：requirements 正文应达到去重下限（80 字），实际 ${req.length}" }
        val raw = "<output_requirements>调用方附加输出要求：\n$req\n（优先级：硬约束优先）</output_requirements>\n" +
            "分析视角：$req\n\n正文块"
        val out = budgetedLocalPrompt(listOf("user" to raw), budget = 8000)
        assertTrue("<output_requirements> 块必须原样保留", out.contains("<output_requirements>调用方附加输出要求：\n$req"))
        assertTrue("重复的 分析视角 行应收成指代：$out", out.contains("分析视角：同上方 <output_requirements>"))
        assertTrue("同一段 requirements 不应再出现第二次：${out.length}", out.split(req).size == 2)
        assertTrue("去重后应明显变短", out.length < raw.length - req.length / 2)
    }

    @Test
    fun `分析视角未重复时原样保留`() {
        val raw = "分析视角：只看渠道差异\n\n正文块"
        val out = budgetedLocalPrompt(listOf("user" to raw), budget = 8000)
        assertTrue("独立 focus 不得被改写：$out", out.contains("分析视角：只看渠道差异"))
    }

    @Test
    fun `map 提示词 output_requirements 压成短句并去掉同上方指代 非 map 不动`() {
        val sys = "你是严谨的文本分析员。从给定文本块中提取要点，输出 JSON（不要多余文字）："
        val longReq = "调用方附加输出要求：" + "要求".repeat(150)
        val user = "<output_requirements>$longReq</output_requirements>\n分析视角：同上方 <output_requirements>\n\n1. 正文内容"
        val out = budgetedLocalPrompt(listOf("system" to sys, "user" to user), budget = 8000)
        assertTrue("map 的 output_requirements 应压成短句：$out", out.contains("<output_requirements>只输出约定 JSON；要点与数字必须来自原文，不编造。</output_requirements>"))
        assertFalse("指代行应去掉：$out", out.contains("分析视角：同上方 <output_requirements>"))
        assertTrue("正文应保留", out.contains("1. 正文内容"))
        val normal = budgetedLocalPrompt(
            listOf("system" to "你是资深数据分析师", "user" to "<output_requirements>$longReq</output_requirements>\n正文"),
            budget = 8000,
        )
        assertTrue("非 map 提示词不得被压缩：$normal", normal.contains("要求".repeat(20)))
    }

    @Test
    fun `map 提示词不再追加本地精简纪律 原样保留`() {
        val sys = "你是严谨的文本分析员。从给定文本块中提取要点，输出 JSON（不要多余文字）："
        val out = budgetedLocalPrompt(listOf("system" to sys, "user" to "正文"), budget = 8000)
        assertTrue("系统提示应原样保留：$out", out.contains(sys))
        assertFalse("回退第二刀 B：不得再追加本地精简纪律（会诱发 map 穷举）", out.contains("本地精简纪律"))
        assertEquals("压缩必须幂等：$out", out, compressLocalBrief(out))
    }
}
