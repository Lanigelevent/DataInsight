package zcx.datainsight

import android.app.Application
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.platform.AgentAnswer
import zcx.datainsight.platform.InProcessRequest
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.ModelChannels
import com.stragent.core.dataset.Dataset
import com.stragent.core.ports.LlmClient
import org.json.JSONObject
import zcx.datainsight.platform.action.ActionExecutionStart
import java.io.File
import zcx.datainsight.platform.RequestTag
import zcx.datainsight.platform.createSession
import zcx.datainsight.platform.readSession

/* P2.6：运行协调器的 Host 装配面（从 AppViewModel 搬出；行为逐字未变）。 */
internal class AnalysisRunHost(private val vm: AppViewModel) : AnalysisRunCoordinator.Host {
    override val state: MutableStateFlow<AppUiState> get() = vm.stateFlow
    override val scope: CoroutineScope get() = vm.viewModelScope
    override var inProcessCanceled: Boolean
        get() = vm.inProcessCanceled
        set(value) { vm.inProcessCanceled = value }
    override val runIdentity get() = vm.runIdentity
    override val activeClients get() = vm.activeClients
    override val analysisRunPort get() = vm.analysisRunPort
    override val reportPublisher get() = vm.reportPublisher
    override val agentDir: File get() = File(vm.getApplication<Application>().filesDir, "agent")
    override fun beginForegroundRun(label: String) {
        AnalysisForegroundLease.begin(vm.getApplication(), label)
    }
    override fun endForegroundRun() {
        AnalysisForegroundLease.end(vm.getApplication())
    }
    override fun beginAnalysisRun() { vm.beginAnalysisRun() }
    override suspend fun createSession(datasetId: String, datasetName: String, goal: String): String? =
        withContext(Dispatchers.IO) {
            vm.localServices.createSession(AnalysisPaths.IN_PROCESS_AGENT_ID, datasetId, goal, datasetName)
        }
    override suspend fun loadAnalysisDataset(datasetId: String): Dataset? =
        vm.loadAnalysisDataset(datasetId)
    override suspend fun contentDigest(datasetId: String): String? =
        withContext(Dispatchers.IO) { vm.sandbox.contentDigest(datasetId) }
    override suspend fun accessSnapshot(): AccessSnapshot = vm.accessSnapshot()
    override fun readinessOf(access: AccessSnapshot): ChannelReadiness =
        vm.readinessOf(access)
    override fun plan(access: AccessSnapshot): ChannelPlan =
        ModelChannels.plan(access.chosen, vm.readinessOf(access))
    override suspend fun beginModelAction(datasetId: String): ActionExecutionStart.Approved? =
        vm.beginModelAction(datasetId)
    override suspend fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable) =
        vm.failModelAction(start, cause)
    override suspend fun completeModelAction(start: ActionExecutionStart.Approved, sha: String) =
        vm.completeModelAction(start, sha)
    override fun clientFor(plan: ChannelPlan, access: AccessSnapshot): LlmClient =
        vm.clientFor(plan, access)
    override fun inProcessRequest(
        datasetId: String,
        datasetDigest: String,
        snapshot: AppUiState,
        access: AccessSnapshot,
        readiness: ChannelReadiness,
        plan: ChannelPlan,
    ): InProcessRequest = vm.inProcessRequest(
        datasetId, datasetDigest, snapshot, access, readiness, plan,
    )
    override fun actionSha(text: String): String = zcx.datainsight.actionSha(text)
    override fun providerFailureText(plan: ChannelPlan, access: AccessSnapshot, reason: String): String =
        vm.providerFailureText(plan, access, reason)
    override suspend fun ensureEgressConsent(preview: zcx.datainsight.platform.agent.EgressPreview): Boolean =
        vm.ensureEgressConsent(preview)
    override fun beginFollowupRun(text: String) {
        vm.stateFlow.update {
            it.copy(
                followupRunning = true,
                followupQuestion = text,
                followupAnswer = null,
                followupError = null,
                followupStreamText = "",
                followupStreamDamaged = false,
                agentError = null,
                agentStopped = null,
                agentLivenessLost = null,
            )
        }
    }
    override suspend fun readSession(sessionId: String): JSONObject? =
        withContext(Dispatchers.IO) { runCatching { vm.localServices.readSession(sessionId) }.getOrNull() }
    override suspend fun stopFollowupIfCancelled(tag: RequestTag): Boolean =
        vm.stopFollowupIfCancelled(tag)
    override suspend fun recordFollowupMessages(sessionId: String?, question: String, answer: AgentAnswer) =
        vm.recordFollowupMessages(sessionId, question, answer)
    override suspend fun verifyFollowupArchived(sessionId: String?, answer: String): String? =
        vm.verifyFollowupArchived(sessionId, answer)
    override fun usageWindowLine(startedAt: Long, label: String): String =
        vm.usageWindowLine(startedAt, label)
}
