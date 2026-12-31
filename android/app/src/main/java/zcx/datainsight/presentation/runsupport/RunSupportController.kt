package zcx.datainsight.presentation.runsupport


import zcx.datainsight.copy
import android.app.Application
import com.stragent.core.dataset.Dataset
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import org.json.JSONArray
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AgentAnswer
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.RequestTag
import zcx.datainsight.platform.SessionMessageExtras
import zcx.datainsight.platform.addSessionMessage
import zcx.datainsight.platform.agent.ModelUsageLedger
import zcx.datainsight.platform.agent.RunCallCounter
import zcx.datainsight.platform.domain.model.AnalysisInput
import zcx.datainsight.platform.domain.repository.DatasetRepository
import zcx.datainsight.platform.evidence.ReportEvidenceCodec
import zcx.datainsight.platform.listSessions

interface RunSupportHost {
    val stateFlow: MutableStateFlow<AppUiState>
    val runIdentity: zcx.datainsight.platform.RunIdentityCoordinator
    var inProcessCanceled: Boolean
    val localServices: LocalServices
    val datasetRepository: DatasetRepository
    fun app(): Application
    suspend fun loadAnalysisInput(datasetId: String): AnalysisInput?
    fun refreshSessionCache(jsonArrayOfSessions: JSONArray)
}

internal class RunSupportController(private val host: RunSupportHost) {
    fun beginAnalysisRun() {
        host.stateFlow.update {
            it.copy(
                agentRunning = true,
                agentProgress = null,
                agentError = null,
                agentStopped = null,
                agentLivenessLost = null,
                followupAnswer = null,
                agentStreamText = "",
                agentStreamDamaged = false,
            )
        }
    }

    suspend fun loadAnalysisDataset(datasetId: String): Dataset? = try {
        host.loadAnalysisInput(datasetId)?.let { input ->
            Dataset(
                name = input.name,
                importedAt = input.importedAtMs,
                columns = input.columns,
                rows = input.rows,
                columnTypes = input.columnTypes,
                text = input.text,
            )
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        WorkflowErrors.report(
            workflow = "ANALYSIS",
            stage = "load_dataset",
            cause = e,
            userMessage = "加载分析材料失败：${e.message ?: e.javaClass.simpleName}",
            correlationId = datasetId,
            fields = mapOf("datasetId" to datasetId),
        )
        null
    }

    fun stopFollowupIfCancelled(tag: RequestTag): Boolean {
        if (!host.inProcessCanceled) return false
        host.runIdentity.settle(tag)
        host.stateFlow.update {
            it.copy(
                followupRunning = false,
                agentStopped = "已停止：这次追问的结果没有落地成回答。",
            )
        }
        return true
    }

    suspend fun recordFollowupMessages(sessionId: String?, question: String, answer: AgentAnswer) {
        if (sessionId.isNullOrBlank()) return
        try {
            withContext(Dispatchers.IO) {
                val userOk = host.localServices.addSessionMessage(sessionId, "user", question)
                val answerOk = host.localServices.addSessionMessage(
                    sessionId,
                    "assistant",
                    answer.answer,
                    answer.evidence?.let(ReportEvidenceCodec::write),
                    extras = SessionMessageExtras(usage = answer.usageLine, diagnostics = answer.diagnostics),
                )
                if (!userOk || !answerOk) {
                    WorkflowErrors.report(
                        workflow = "FOLLOWUP",
                        stage = "record_session",
                        cause = null,
                        userMessage = "追问回答已显示，但会话记录未完整保存",
                        correlationId = sessionId,
                        code = "STORAGE_WRITE",
                        nextStep = "导出诊断包检查会话存储；必要时应重新提问以补记会话。",
                        fields = mapOf("userRecorded" to userOk, "answerRecorded" to answerOk),
                    )
                }
                host.localServices.listSessions()?.let { host.refreshSessionCache(it) }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            WorkflowErrors.report(
                workflow = "FOLLOWUP",
                stage = "record_session",
                cause = e,
                userMessage = "追问回答已显示，但会话记录写入失败：${e.message ?: e.javaClass.simpleName}",
                correlationId = sessionId,
            )
        }
    }

    /**
     * T-MODEL-HEADER-SCOPE-2：单回合的「本轮窗」行（追问/自证共用语义）——台账数与进程内入口计数
     * 是**两本账**（不同来源），不等就如实写「不一致」，读不出台账就交空串（不编一个数）。
     */
    fun usageWindowLine(startedAt: Long, label: String = "这一回合"): String {
        val usageDir = File(host.app().filesDir, "usage")
        val endedAt = System.currentTimeMillis()
        val ledger = ModelUsageLedger.countBetween(usageDir, startedAt, endedAt) ?: return ""
        val inProc = RunCallCounter.count()
        fun at(ms: Long) = java.time.Instant.ofEpochMilli(ms).truncatedTo(java.time.temporal.ChronoUnit.MILLIS).toString()
        return "本轮模型：$ledger 次（台账计） · 进程内调用 $inProc 次（两本账${if (ledger == inProc) "一致" else "不一致"}） · " +
            "${label}窗=${at(startedAt)} → ${at(endedAt)}"
    }
}
