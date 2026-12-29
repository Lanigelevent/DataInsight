package zcx.datainsight

import kotlinx.coroutines.CancellationException
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.AppRuntimeLog
import zcx.datainsight.platform.TaskCheckpoints
import zcx.datainsight.platform.WorkflowErrors

/** 一轮报告落地的固定序列：状态收口 → 归档 → 通知 → 会话补记。 */
internal class ReportPublisher(
    private val update: ((AppUiState) -> AppUiState) -> Unit,
    private val remember: suspend (AgentReport) -> String,
    private val notify: (String) -> Unit,
    private val recordSession: suspend (String?, AgentReport, String) -> Unit,
) {
    suspend fun publish(report: AgentReport, runId: Int, sessionId: String? = null): String {
        val taskId = "REPORT_PUBLISH:${report.datasetId}:$runId"
        TaskCheckpoints.begin(
            taskId = taskId,
            workflow = "REPORT_PUBLISH",
            correlationId = report.datasetId,
            stage = "archive",
            metadata = mapOf("datasetId" to report.datasetId, "runId" to runId.toString()),
        )
        update {
            it.copy(
                agentRunning = false,
                agentStreamText = "",
                agentStreamDamaged = false,
                agentReport = report,
                agentReportRound = runId,
                agentError = null,
            )
        }
        val reportId = try {
            remember(report)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "REPORT_PUBLISH",
                stage = "archive",
                cause = e,
                userMessage = "报告已生成，但归档失败：${e.message ?: e.javaClass.simpleName}",
                correlationId = report.datasetId,
                fields = mapOf("runId" to runId),
            )
            update { it.copy(agentRunning = false, agentError = failure.userMessage) }
            notify("done")
            return ""
        }
        AppRuntimeLog.log(
            "report_published",
            fields = mapOf(
                "runId" to runId,
                "datasetId" to report.datasetId,
                "reportId" to reportId,
                "chars" to report.report.length,
                "calls" to report.calls,
                "failed" to report.failed,
                "engineId" to report.engine?.reportEngineId.orEmpty(),
                "engineLabel" to report.engine?.label.orEmpty(),
            ),
        )
        notify("done")
        var sessionFailed = false
        try {
            recordSession(sessionId, report, reportId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            sessionFailed = true
            val failure = WorkflowErrors.report(
                workflow = "REPORT_PUBLISH",
                stage = "session",
                cause = e,
                userMessage = "报告已生成并归档，但会话记录保存失败：${e.message ?: e.javaClass.simpleName}",
                correlationId = report.datasetId,
                fields = mapOf("runId" to runId, "reportId" to reportId),
            )
            update { it.copy(agentError = failure.userMessage) }
        }
        if (!sessionFailed) {
            TaskCheckpoints.complete(taskId, metadata = mapOf("reportId" to reportId))
        }
        return reportId
    }
}
