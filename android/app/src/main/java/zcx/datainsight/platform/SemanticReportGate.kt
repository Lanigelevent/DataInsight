package zcx.datainsight.platform

import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.SemanticContext
import zcx.datainsight.platform.agent.SemanticDefinitions

/** 进程内报告的生成前闸：缺语义上下文或上下文与已拍口径漂移时拒绝生成。 */
object SemanticReportGate {
    private val percentage = Regex("\\d+(?:\\.\\d+)?%")
    private val average = Regex("平均|均值|行均")
    private val trend = Regex("上涨|下跌|持平")

    fun problem(report: AgentReport): String? {
        if (report.agentId != AnalysisPaths.IN_PROCESS_AGENT_ID) return null
        val context = report.semanticContext ?: return "缺少语义上下文块"
        return contextProblem(context) ?: bodyProblem(report, context)
    }

    private fun contextProblem(context: SemanticContext): String? {
        val expected = SemanticDefinitions.context()
        return listOf(
            (context.version != expected.version) to "语义上下文版本不认识",
            (context.rowAvgDenominator != expected.rowAvgDenominator) to "语义上下文的行均分母与单一出处不一致",
            (context.shareDenominator != expected.shareDenominator) to "语义上下文的占比分母与单一出处不一致",
            (context.trendRule != expected.trendRule) to "语义上下文的趋势规则与单一出处不一致",
            (context.trendMinPoints != expected.trendMinPoints) to "语义上下文的趋势样本量与单一出处不一致",
            (context.flatThreshold != expected.flatThreshold) to "语义上下文的持平阈值与单一出处不一致",
            (context.crossMaxCells != expected.crossMaxCells) to "语义上下文的交叉上限与单一出处不一致",
            (context.topRows != expected.topRows) to "语义上下文的高基数行数与单一出处不一致",
        ).firstOrNull { it.first }?.second
    }

    private fun bodyProblem(report: AgentReport, context: SemanticContext): String? {
        val body = report.reportBody.ifBlank { report.report }
        return listOf(
            (percentage.containsMatchIn(body) && context.shareDenominator.isBlank()) to "正文出现百分比但缺占比口径",
            (average.containsMatchIn(body) && context.rowAvgDenominator.isBlank()) to "正文出现平均数但缺行均口径",
            (trend.containsMatchIn(body) && context.trendRule.isBlank()) to "正文出现趋势词但缺趋势规则",
        ).firstOrNull { it.first }?.second
    }

    fun require(report: AgentReport) {
        problem(report)?.let { throw IllegalArgumentException("报告生成被语义校验闸拒绝：$it") }
    }
}
