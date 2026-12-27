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

    /** 含正文的材料、或本地模型：只提供经典引擎；纯表格且非本地保留引擎声明。 */
    fun available(hasText: Boolean, declared: List<String>, localBrief: Boolean = false): List<String> =
        if (hasText || localBrief) listOf(AgentEngine.CLASSIC) else declared

    fun effective(hasText: Boolean, selected: String?, declared: List<String>, localBrief: Boolean = false): String = when {
        hasText || localBrief -> AgentEngine.CLASSIC
        selected != null && selected in declared -> selected
        else -> declared.firstOrNull() ?: AgentEngine.CLASSIC
    }

    fun note(hasText: Boolean, localBrief: Boolean = false): String? = when {
        hasText && localBrief -> "当前材料含正文且选中本地模型：仅使用经典简略报告；多 Agent 引擎不用于本地模型。"
        hasText -> "当前材料含正文，已使用经典综述；多 Agent 引擎仅支持纯表格。"
        localBrief -> "本地模型仅支持经典简略报告；多 Agent 引擎不用于本地模型。"
        else -> null
    }
}
