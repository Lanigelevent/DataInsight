package zcx.datainsight

import zcx.datainsight.presentation.access.AccessSnapshot

import java.time.Instant
import zcx.datainsight.platform.InProcessRequest
import zcx.datainsight.platform.InProcessRunContext
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.LocalReportPolicy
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
    fun build(call: InProcessCall): InProcessRequest {
        val datasetId = call.datasetId
        val datasetDigest = call.datasetDigest
        val snapshot = call.snapshot
        val access = call.access
        val readiness = call.readiness
        val plan = call.plan
        val runStartedAt = System.currentTimeMillis()
        val hasText = snapshot.datasets.firstOrNull { it.datasetId == datasetId }?.proseChars?.let { it > 0 } == true
        val localBrief = LocalReportPolicy.isLocal(access.chosen)
        val brief = if (localBrief) LocalReportPolicy.forceBrief(snapshot.analysisChoices) else snapshot.analysisChoices
        val effectiveOverrides = if (localBrief) LocalReportPolicy.forceOverrides(overrides()) else overrides()
        return InProcessRequest(
            datasetId = datasetId,
            chosen = access.chosen,
            readiness = readiness,
            ctx = InProcessRunContext(
                datasetId = datasetId,
                datasetDigest = datasetDigest,
                goal = snapshot.agentGoal,
                generatedAt = formatEngineTime(Instant.now().toString()),
                brief = brief,
                model = access.model,
                plan = plan,
                roles = emptyMap(),
                rolesSource = "",
                overrides = effectiveOverrides,
                usageLine = { usageLine(runStartedAt) },
            ),
            engineId = ReportMaterialPolicy.effective(hasText, snapshot.selectedReportEngineId, snapshot.reportEngines, localBrief),
            context = ProductionContextBuilder.analysis(
                AnalysisContextInput(
                    datasetId = datasetId,
                    datasetDigest = datasetDigest,
                    datasetName = snapshot.datasets.firstOrNull { it.datasetId == datasetId }?.name ?: datasetId,
                    goal = snapshot.agentGoal,
                    brief = brief,
                    channel = access.chosen,
                    model = access.model,
                ),
            ),
            cancel = cancel,
        )
    }
}

