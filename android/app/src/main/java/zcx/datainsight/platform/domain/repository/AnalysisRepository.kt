package zcx.datainsight.platform.domain.repository

import zcx.datainsight.platform.domain.model.Report

/** 一轮分析/追问的领域出口；流式进度与取消由实现层通过回调/协程作用域处理，不进领域类型。 */
interface AnalysisRepository {
    suspend fun run(datasetId: String, goal: String, choices: Map<String, String>): Report
    suspend fun followup(sessionId: String, question: String): String
}
