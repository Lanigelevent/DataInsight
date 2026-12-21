package zcx.datainsight.platform

import com.stragent.core.ai.InsightResult
import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import com.stragent.core.verify.VerificationResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.AppViewModel
import zcx.datainsight.platform.agent.AgentRunResult
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ColumnRoles
import zcx.datainsight.platform.agent.FactLedgerBuilder
import zcx.datainsight.platform.agent.ProvenanceVerdict
import zcx.datainsight.platform.agent.ReportView

/** 进程内那路往界面类型折算的唯一去处（批 CO-2 · 决策 D-2 / D-6 / D-11 / D-12）。 */
class InProcessReportsTest {
    private fun verification(checked: Int) =
        VerificationResult(checked, emptyList(), emptyList(), emptyList(), emptyList(), emptyList(), checked)

    private val markdown = "## 分析要点\n\n金额合计 34。"

    private val view = ReportView.of(
        InsightResult(
            report = markdown,
            engineId = "str-agent",
            engineFallback = true,
            engineFallbackReason = "注册表未承接所选引擎",
            totalTokens = 77,
        ),
        ProvenanceVerdict.PASSED,
    )

    private fun run(checked: Int) = AgentRunResult(
        datasetName = "样本表", rows = 4, report = markdown, engineId = "str-agent",
        gateFailed = false, verification = verification(checked), view = view,
    )

    private fun ctx(plan: ChannelPlan = ChannelPlan.Deterministic("没选模型通道")) = InProcessRunContext(
        datasetId = "ds-1",
        goal = "看看渠道差异",
        generatedAt = "2026-11-08 15:35",
        brief = mapOf("analysis.industry" to "ecommerce", "analysis.depth" to "standard"),
        model = "m1",
        plan = plan,
        roles = mapOf("metric" to "金额", "dimension" to "渠道"),
        rolesSource = "auto",
    )

    @Test
    fun 折算逐键落位且溯源裁决带过去() {
        val report = InProcessReports.of(view, run(3), ledger = null, ctx = ctx())
        assertEquals(AnalysisPaths.IN_PROCESS_AGENT_ID, report.agentId)
        assertEquals("AI 生成（进程内）", report.agentName)
        assertEquals("样本表", report.datasetName)
        assertEquals("ds-1", report.datasetId)
        assertEquals("看看渠道差异", report.goal)
        assertEquals(markdown, report.report)
        assertEquals(report.report, report.reportBody)
        assertEquals(ProvenanceVerdict.PASSED, report.provenance)
        assertEquals("ecommerce", report.brief["analysis.industry"])
        assertEquals("standard", report.brief["analysis.depth"])
        assertEquals("str_agent", report.engine?.backend)
        assertEquals(mapOf("metric" to "金额", "dimension" to "渠道"), report.roles)
        assertEquals("auto", report.rolesSource)
        assertEquals(400, report.semanticContext?.crossMaxCells)
        assertEquals("数值非空行数", report.semanticContext?.rowAvgDenominator)
    }

    @Test
    fun 降级事实不被调用计数洗掉() {
        val report = InProcessReports.of(view, run(3), ledger = null, ctx = ctx())
        assertEquals(0, report.failed)
        assertEquals(0, report.calls)
        assertTrue("上游没承接所选引擎 ⇒ degraded 必须为真，哪怕一次调用都没失败", report.degraded)
        assertEquals("注册表未承接所选引擎", report.engine?.fallbackReason)
        assertEquals("已回落：注册表未承接所选引擎", report.engine?.fallbackLabel)
    }

    @Test
    fun 交不出核对的数时那一档是未核对而不是通过() {
        val skippedView = ReportView.of(InsightResult(report = markdown, engineId = "str-agent"), ProvenanceVerdict.SKIPPED)
        val report = InProcessReports.of(skippedView, run(0), null, ctx())
        assertEquals(ProvenanceVerdict.SKIPPED, report.provenance)
        assertEquals(ProvenanceVerdict.SKIPPED, run(0).verdict)
        assertFalse(ProvenanceVerdict.SKIPPED == ProvenanceVerdict.PASSED)
    }

    @Test
    fun 由谁生成说法走既有词表不自造_slug() {
        assertEquals("local", InProcessReports.transportFor(ChannelPlan.Deterministic("没选")))
        assertEquals("local", InProcessReports.transportFor(ChannelPlan.FactNarration(Channel.AMOO)))
        assertEquals("openai_compatible", InProcessReports.transportFor(ChannelPlan.Classic(Channel.OPENAI)))
        assertEquals("studio", InProcessReports.transportFor(ChannelPlan.Classic(Channel.STUDIO)))

        val deterministic = InProcessReports.of(view, run(3), null, ctx(ChannelPlan.Deterministic("没选")))
        assertEquals("不使用 AI 模型（固定规则）", deterministic.engine?.label)
        assertFalse(deterministic.engine?.isModel == true)

        val realModel = InProcessReports.of(view, run(3), null, ctx(ChannelPlan.Classic(Channel.OPENAI)))
        assertTrue("真模型那条路径的 label 要说得出模型", realModel.engine?.label?.contains("真模型") == true)
        assertTrue(realModel.engine?.isModel == true)
    }

    @Test
    fun 实际报告引擎进入结果与可见标签() {
        val classicView = ReportView.of(InsightResult(report = markdown, engineId = "classic"), ProvenanceVerdict.PASSED)
        val report = InProcessReports.of(classicView, run(0), null, ctx(ChannelPlan.Classic(Channel.OPENAI)))
        assertEquals("classic", report.engine?.reportEngineId)
        assertTrue(report.engine!!.label.contains("经典综述"))
    }

    @Test
    fun 要点层由事实账本供且原文不加工() {
        assertEquals(0, InProcessReports.highlights(null).size)

        val dataset = datasetFromParsed(
            "渠道表", 0L,
            Csv.parseDelimited("月份,渠道,金额\n2026-01,线上,10\n2026-02,线上,12\n2026-01,门店,5\n2026-02,门店,7\n"),
        )
        val ledger = FactLedgerBuilder.build(dataset, ColumnRoles())
        val facts = ledger.topFacts(3)
        val cards = InProcessReports.highlights(ledger)
        assertEquals(facts.size, cards.size)
        for (index in cards.indices) {
            assertEquals("要点 ${index + 1}", cards[index].title)
            assertEquals("detail 必须是账本原文，不许在这里再提炼一次", facts[index], cards[index].detail)
            assertEquals("tone 不许按关键词猜语义", "info", cards[index].tone)
        }
    }

    @Test
    fun 内置样例的事实账本必须给出要点() {
        val dataset = datasetFromParsed(
            AppViewModel.SAMPLE_NAME, 0L,
            Csv.parseDelimited(AppViewModel.SAMPLE_CSV),
        )
        val ledger = FactLedgerBuilder.build(dataset, ColumnRoles())
        val facts = ledger.topFacts(3)
        assertTrue(
            "内置样例没有事实要点：aggregates=${ledger.aggregates.size}，" +
                "findings=${ledger.anomalies.findings.size}；D-109 等的是这张卡的「分析要点」",
            facts.isNotEmpty(),
        )
        assertEquals(facts, InProcessReports.highlights(ledger).map { it.detail })
    }

    @Test
    fun 空数据给空要点不假装统计过() {
        val emptyLedger = FactLedgerBuilder.build(datasetFromParsed("空表", 0L, Csv.parseDelimited("月份,金额\n")), ColumnRoles())
        assertEquals(0, emptyLedger.rows)
        assertEquals(0, InProcessReports.highlights(emptyLedger).size)
    }

    @Test
    fun 模型路径也交执行口径抬头且不编本轮模型行() {
        val realModel = InProcessReports.of(view, run(3), null, ctx(ChannelPlan.Classic(Channel.STUDIO)))
        val header = realModel.reportHeader
        assertTrue(header.contains("由谁生成：模型智能体"))
        assertTrue(header.contains("数据集：样本表（4 行）"))
        assertTrue(header.contains("分析设定：analysis.industry=ecommerce"))
        assertTrue(header.contains("写作审计：通过"))
        assertTrue(header.contains("参考知识："))
        assertFalse("用量写侧未接通前不许编「本轮模型」行（D5-T-425）", header.contains("本轮模型："))
    }

    @Test
    fun 模型路径抬头接本轮用量行且读不出就不出这一行() {
        val line = "本轮模型：1 次（本轮回合按台账计） · 本轮口径=这一次分析 a → b（台账每行的时刻与这两端是同一把钟）"
        val withUsage = InProcessReports.of(
            view, run(3), null, ctx(ChannelPlan.Classic(Channel.STUDIO)).copy(usageLine = { line }),
        )
        assertTrue(withUsage.reportHeader.contains(line))
        val readFail = InProcessReports.of(
            view, run(3), null, ctx(ChannelPlan.Classic(Channel.STUDIO)).copy(usageLine = { "" }),
        )
        assertFalse("台账读不出时不出这一行，不编 0 次", readFail.reportHeader.contains("本轮模型："))
    }

    @Test
    fun 模型路径也交出质量四维三态() {
        val dataset = datasetFromParsed(
            "渠道表", 0L,
            Csv.parseDelimited("月份,渠道,金额\n2026-01,线上,10\n2026-02,线上,12\n"),
        )
        val ledger = FactLedgerBuilder.build(dataset, ColumnRoles())
        val realModel = InProcessReports.of(view, run(3), ledger, ctx(ChannelPlan.Classic(Channel.STUDIO)))
        assertEquals(4, realModel.quality.size)
        assertEquals("pass", realModel.quality.first { it.key == "completeness" }.status)
    }

    @Test
    fun Node那路不填新格仍然是缺失不折成通过() {
        val nodeSide = AgentReport(
            agentId = "str_agent", agentName = "报告智能体", datasetId = "ds-1", datasetName = "样本表",
            goal = "g", report = "r", steps = emptyList(), calls = 1, failed = 0, degraded = false,
            generatedAt = "2026-11-08 15:35",
        )
        assertNull("旧构造点不填第 23 格 ⇒ null；null 与 SKIPPED 也不是一回事", nodeSide.provenance)
    }

    @Test
    fun AMOO叙述报告的抬头与调用计数如实() {
        val dataset = datasetFromParsed(
            "渠道表", 0L,
            Csv.parseDelimited("月份,渠道,金额\n2026-01,线上,10\n2026-02,线上,12\n2026-01,门店,5\n2026-02,门店,7\n"),
        )
        val ledger = FactLedgerBuilder.build(dataset, ColumnRoles())
        val narr = zcx.datainsight.platform.agent.DeterministicNarration.withAmooNarration(
            ledger, "线上渠道在这两个月里保持增长。",
        )
        val line = "本轮模型：1 次（本轮回合按台账计） · 进程内调用 1 次（两本账一致）"
        val plan = ChannelPlan.FactNarration(Channel.AMOO)
        val report = InProcessReports.amooNarrated(narr, ledger, ctx(plan).copy(usageLine = { line }))
        assertEquals("手机系统助手 AMOO（屏幕）", report.engine?.label)
        assertEquals(1, report.calls)
        assertFalse("叙述成功不是降级", report.degraded)
        assertTrue(report.reportHeader.contains("由谁生成：手机系统助手 AMOO（屏幕通道）"))
        assertTrue("用量行优先用调用方给的台账读数", report.reportHeader.contains(line))
        assertTrue(report.report.contains("线上渠道在这两个月里保持增长。"))
        assertTrue("关键数字段仍由账本给出", report.report.contains("## 关键数字"))
        assertTrue("没编数不该核验失败", report.provenance != ProvenanceVerdict.FAILED)

        val noUsage = InProcessReports.amooNarrated(narr, ledger, ctx(plan))
        assertTrue("台账读不出时退回固定文案，不出空行", noUsage.reportHeader.contains("本轮模型：1 次（AMOO 屏幕）"))
    }
}
