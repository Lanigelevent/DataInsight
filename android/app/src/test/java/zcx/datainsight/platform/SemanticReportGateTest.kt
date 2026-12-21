package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.SemanticDefinitions

class SemanticReportGateTest {
    private fun report(body: String = "平均 150，占比 88.9%，趋势上涨") = AgentReport(
        agentId = AnalysisPaths.IN_PROCESS_AGENT_ID,
        agentName = "AI 生成（进程内）",
        datasetId = "ds-1",
        datasetName = "样本",
        goal = "",
        report = body,
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = false,
        generatedAt = "2026-11-25 10:00",
        reportBody = body,
        semanticContext = SemanticDefinitions.context(),
    )

    @Test
    fun `缺语义上下文块拒绝生成`() {
        val problem = SemanticReportGate.problem(report().copy(semanticContext = null))
        assertEquals("缺少语义上下文块", problem)
        assertThrows(IllegalArgumentException::class.java) { ReportExport.markdown(report().copy(semanticContext = null)) }
    }

    @Test
    fun `上下文常量漂移拒绝生成`() {
        val drifted = report().copy(semanticContext = SemanticDefinitions.context().copy(crossMaxCells = 999))
        assertTrue(SemanticReportGate.problem(drifted)?.contains("交叉上限") == true)
    }

    @Test
    fun `正文有百分比但上下文缺占比分母时拒绝`() {
        val broken = report().copy(semanticContext = SemanticDefinitions.context().copy(shareDenominator = ""))
        assertEquals("语义上下文的占比分母与单一出处不一致", SemanticReportGate.problem(broken))
    }

    @Test
    fun `错误非空分母也不能过闸`() {
        val broken = report().copy(semanticContext = SemanticDefinitions.context().copy(rowAvgDenominator = "总行数"))
        assertEquals("语义上下文的行均分母与单一出处不一致", SemanticReportGate.problem(broken))
    }

    @Test
    fun `正文语义声明在上下文齐时通过且导出带口径`() {
        val valid = report()
        assertNull(SemanticReportGate.problem(valid))
        val markdown = ReportExport.auxiliary(valid)
        assertTrue(markdown.contains("## 语义口径"))
        assertTrue(markdown.contains("数值非空行数"))
        assertTrue(markdown.contains("全量合计"))
    }

    @Test
    fun `旧引擎报告不强制新语义块`() {
        val legacy = report().copy(agentId = "str_agent", semanticContext = null)
        assertNull(SemanticReportGate.problem(legacy))
        assertTrue(ReportExport.markdown(legacy).contains("平均 150"))
    }
}
