package zcx.datainsight.platform.agent

import com.stragent.core.ai.AgentChartCard
import com.stragent.core.ai.AgentFindingCard
import com.stragent.core.ai.BodyDelta
import com.stragent.core.ai.InsightResult
import com.stragent.core.ai.SearchSource
import com.stragent.core.ai.SemanticIssue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReportViewTest {
    private fun full() = InsightResult(
        report = "## 总体概览\n\n正文若干。",
        totalTokens = 1234,
        usedWeb = true,
        truncated = true,
        webFailed = true,
        targetChars = 4000,
        actualChars = 3500,
        chapters = listOf("总体概览" to 1200, "渠道结构" to 900),
        engineId = "str-agent",
        qualityNotes = listOf("篇幅偏离目标"),
        gateFailed = true,
        gateIssues = listOf("未溯源数字 3 处"),
        gateRevisions = 2,
        engineFallback = true,
        engineFallbackReason = "注册表未承接所选引擎",
        sources = listOf(SearchSource("来源甲", "https://example.invalid/a", "摘要甲")),
        semantic = listOf(SemanticIssue("口径错误", "正文片段甲", "把同比说成了环比")),
    )

    @Test
    fun `契约各键逐项落位不遗漏`() {
        val v = ReportView.of(full(), ProvenanceVerdict.PASSED)
        assertEquals("str-agent", v.identity.engineId)
        assertTrue(v.identity.fallback)
        assertEquals("注册表未承接所选引擎", v.identity.fallbackReason)
        assertEquals("## 总体概览\n\n正文若干。", v.body.markdown)
        assertEquals(listOf("总体概览" to 1200, "渠道结构" to 900), v.body.chapters)
        assertTrue(v.gate.gateFailed)
        assertEquals(listOf("未溯源数字 3 处"), v.gate.gateIssues)
        assertEquals(2, v.gate.gateRevisions)
        assertEquals(ProvenanceVerdict.PASSED, v.gate.provenance)
        assertEquals(1234, v.usage.totalTokens)
        assertTrue(v.usage.truncated)
        assertTrue(v.usage.usedWeb)
        assertTrue(v.usage.webFailed)
        assertEquals(4000, v.usage.targetChars)
        assertEquals(3500, v.usage.actualChars)
        assertEquals(listOf("篇幅偏离目标"), v.qualityNotes)
        assertEquals(1, v.usage.sources.size)
        assertEquals("来源甲", v.usage.sources[0].title)
        assertEquals(1, v.semantic.size)
        assertEquals("口径错误", v.semantic[0].kind)
    }

    @Test
    fun `单次成文的目录保持缺失不编成空表`() {
        val v = ReportView.of(InsightResult(report = "整份一次写完", engineId = "classic"), ProvenanceVerdict.SKIPPED)
        assertNull(v.body.chapters)
    }

    @Test
    fun `门禁与溯源并列不折成一档`() {
        val passedGate = ReportView.of(InsightResult(report = "正文", gateFailed = false), ProvenanceVerdict.FAILED)
        assertFalse(passedGate.gate.gateFailed)
        assertEquals(ProvenanceVerdict.FAILED, passedGate.gate.provenance)

        val failedGate = ReportView.of(InsightResult(report = "正文", gateFailed = true), ProvenanceVerdict.PASSED)
        assertTrue(failedGate.gate.gateFailed)
        assertEquals(ProvenanceVerdict.PASSED, failedGate.gate.provenance)
    }

    @Test
    fun `没有回落时不编造回落原因`() {
        val v = ReportView.of(InsightResult(report = "正文", engineFallback = false), ProvenanceVerdict.SKIPPED)
        assertFalse(v.identity.fallback)
        assertNull(v.identity.fallbackReason)
    }

    @Test
    fun `agent 四键不进报告卡`() {
        val withAgentKeys = InsightResult(
            report = "正文",
            agentPlan = listOf("哨兵计划项"),
            agentFindings = listOf(AgentFindingCard("哨兵发现卡", "细节", "证据")),
            agentCharts = listOf(AgentChartCard("bar", "哨兵图表卡", listOf("一月" to 3.0))),
        )
        val text = ReportView.of(withAgentKeys, ProvenanceVerdict.PASSED).toString()
        assertFalse("要点层由事实账本供，不从 agent 四键取", text.contains("哨兵"))
    }
}

class ChapterStreamTest {
    private fun delta(chapter: Int, attempt: Int, text: String, title: String = "第${chapter}章") =
        BodyDelta(chapter = chapter, total = 3, title = title, attempt = attempt, chars = text.length, text = text)

    @Test
    fun `同一次生成内按到达序拼接`() {
        val s = ChapterStream()
        s.accept(delta(1, 1, "甲"))
        assertEquals("甲乙", s.accept(delta(1, 1, "乙")))
    }

    @Test
    fun `重试的那一章丢掉旧片段重贴不叠字`() {
        val s = ChapterStream()
        s.accept(delta(2, 1, "旧稿前半"))
        s.accept(delta(2, 1, "旧稿后半"))
        assertEquals("重写后的", s.accept(delta(2, 2, "重写后的")))
    }

    @Test
    fun `一章重写不牵动别章`() {
        val s = ChapterStream()
        s.accept(delta(1, 1, "第一章"))
        s.accept(delta(2, 1, "第二章"))
        s.accept(delta(2, 2, "第二章重写"))
        assertEquals("第一章第二章重写第三章", s.accept(delta(3, 1, "第三章")))
    }

    @Test
    fun `正文按章序拼而非按帧到达序`() {
        val s = ChapterStream()
        s.accept(delta(2, 1, "第二章"))
        s.accept(delta(3, 1, "第三章"))
        assertEquals("第一章第二章第三章", s.accept(delta(1, 1, "第一章")))
    }

    @Test
    fun `单次成文整份按第1章流出`() {
        val s = ChapterStream()
        s.accept(BodyDelta(chapter = 1, total = 1, title = "全文", attempt = 1, chars = 3, text = "全文前"))
        assertEquals("全文前后", s.accept(BodyDelta(1, 1, "全文", 1, 1, "后")))
    }
}
