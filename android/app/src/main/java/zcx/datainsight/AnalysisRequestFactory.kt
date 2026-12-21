package zcx.datainsight

import zcx.datainsight.presentation.access.AccessSnapshot

import java.time.Instant
import zcx.datainsight.platform.InProcessRequest
import zcx.datainsight.platform.InProcessRunContext
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.ReportMaterialPolicy
import zcx.datainsight.platform.context.AnalysisContextInput
import zcx.datainsight.platform.context.ProductionContextBuilder
import zcx.datainsight.platform.formatEngineTime

/** 一轮进程内分析的请求构建：只做形状换算，不改任何口径。 */
internal class AnalysisRequestFactory(
    private val overrides: () -> Map<String, String>,
    private val usageLine: (Long) -> String,
    private val cancel: () -> Boolean,
) {
    fun build(
        datasetId: String,
        datasetDigest: String,
        snapshot: AppUiState,
        access: AccessSnapshot,
        readiness: ChannelReadiness,
        plan: ChannelPlan,
    ): InProcessRequest {
        val runStartedAt = System.currentTimeMillis()
        val hasText = snapshot.datasets.firstOrNull { it.datasetId == datasetId }?.proseChars?.let { it > 0 } == true
        return InProcessRequest(
            datasetId = datasetId,
            chosen = access.chosen,
            readiness = readiness,
            ctx = InProcessRunContext(
                datasetId = datasetId,
                datasetDigest = datasetDigest,
                goal = snapshot.agentGoal,
                generatedAt = formatEngineTime(Instant.now().toString()),
                brief = snapshot.analysisChoices,
                model = access.model,
                plan = plan,
                roles = emptyMap(),
                rolesSource = "",
                overrides = overrides(),
                usageLine = { usageLine(runStartedAt) },
            ),
            engineId = ReportMaterialPolicy.effective(hasText, snapshot.selectedReportEngineId, snapshot.reportEngines),
            context = ProductionContextBuilder.analysis(
                AnalysisContextInput(
                    datasetId = datasetId,
                    datasetDigest = datasetDigest,
                    datasetName = snapshot.datasets.firstOrNull { it.datasetId == datasetId }?.name ?: datasetId,
                    goal = snapshot.agentGoal,
                    brief = snapshot.analysisChoices,
                    channel = access.chosen,
                    model = access.model,
                ),
            ),
            cancel = cancel,
        )
    }
}

