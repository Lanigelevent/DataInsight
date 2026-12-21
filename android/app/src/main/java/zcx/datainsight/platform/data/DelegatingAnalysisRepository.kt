package zcx.datainsight.platform.data

import zcx.datainsight.platform.domain.model.Report
import zcx.datainsight.platform.domain.repository.AnalysisRepository

/** 分析适配器：运行与追问委托注入的既有 AgentHost 调用；本层不持有状态机。 */
class DelegatingAnalysisRepository(
    private val runAnalysis: suspend (String, String, Map<String, String>) -> Report,
    private val followupAnswer: suspend (String, String) -> String,
) : AnalysisRepository {
    override suspend fun run(datasetId: String, goal: String, choices: Map<String, String>): Report =
        runAnalysis(datasetId, goal, choices)

    override suspend fun followup(sessionId: String, question: String): String =
        followupAnswer(sessionId, question)
}
