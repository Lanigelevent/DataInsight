package zcx.datainsight.platform.agent

import com.stragent.agent.AgentEngine
import com.stragent.core.dataset.Dataset

/** 文本/混合材料必须走 core 的正文综述分支，避免 Agent 表格 brief 丢掉正文与 OCR 内容。 */
object ReportMaterialPolicy {
    const val ENGINE_KEY = "agent.engine"
    const val REASON = "文本或混合材料改走正文综述分支，确保全文参与分析"

    fun route(dataset: Dataset, requestedEngine: String?, overrides: Map<String, String>): Map<String, String> {
        if (dataset.text == null || requestedEngine.isNullOrBlank() || requestedEngine == AgentEngine.CLASSIC) {
            return overrides
        }
        return overrides + (ENGINE_KEY to AgentEngine.CLASSIC)
    }

    fun routed(dataset: Dataset, requestedEngine: String?, overrides: Map<String, String>): Boolean =
        route(dataset, requestedEngine, overrides) != overrides

    fun label(engineId: String?): String = when (engineId) {
        AgentEngine.CLASSIC -> "经典综述（正文/混合材料）"
        "report-deepdive" -> "深挖报告（单 Agent）"
        "report-standard" -> "标准报告（单 Agent）"
        "editorial-deepdive" -> "编辑部深挖（多 Agent）"
        else -> ""
    }

    /** 含正文的材料只提供能消费全文的经典综述；纯表格保留引擎声明。 */
    fun available(hasText: Boolean, declared: List<String>): List<String> =
        if (hasText) listOf(AgentEngine.CLASSIC) else declared

    fun effective(hasText: Boolean, selected: String?, declared: List<String>): String = when {
        hasText -> AgentEngine.CLASSIC
        selected != null && selected in declared -> selected
        else -> declared.firstOrNull() ?: AgentEngine.CLASSIC
    }

    fun note(hasText: Boolean): String? =
        if (hasText) "当前材料含正文，已使用经典综述；多 Agent 引擎仅支持纯表格。" else null
}
