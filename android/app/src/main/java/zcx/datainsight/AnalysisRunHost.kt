package zcx.datainsight

import android.app.Application
import android.content.Context
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.stragent.core.ai.BodyDelta
import com.stragent.core.ai.ChapterProgress
import com.stragent.core.ai.ChatTurn
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.presentation.localmodel.LocalModelController
import zcx.datainsight.presentation.ocr.OcrController
import zcx.datainsight.presentation.archives.ArchivesController
import zcx.datainsight.presentation.selection.SelectionController
import zcx.datainsight.presentation.selection.SelectionHost
import zcx.datainsight.presentation.runsupport.RunSupportController
import zcx.datainsight.presentation.runsupport.RunSupportHost
import zcx.datainsight.presentation.studio.StudioController
import zcx.datainsight.presentation.studio.StudioHost
import zcx.datainsight.presentation.access.AccessController
import zcx.datainsight.presentation.access.AccessHost
import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.presentation.datasets.DatasetController
import zcx.datainsight.presentation.datasets.DatasetHost
import zcx.datainsight.presentation.actions.ActionController
import zcx.datainsight.presentation.actions.ActionHost
import zcx.datainsight.presentation.export.ExportController
import zcx.datainsight.presentation.export.ExportHost
import zcx.datainsight.presentation.text.TextController
import zcx.datainsight.presentation.text.TextHost
import zcx.datainsight.platform.domain.model.AnalysisInput
import zcx.datainsight.platform.action.ActionApproval
import zcx.datainsight.platform.action.DataActionCommand
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.action.ActionEffectReceipt
import zcx.datainsight.platform.action.DataActionExecutor
import zcx.datainsight.platform.AbilityCatalog
import zcx.datainsight.platform.AbilityDescriptor
import zcx.datainsight.platform.Admission
import zcx.datainsight.platform.AgentAnswer
import zcx.datainsight.platform.AgentProfile
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.CatalogOrigin
import zcx.datainsight.platform.DeclaredCapability
import zcx.datainsight.platform.InProcessCatalog
import zcx.datainsight.platform.InProcessOutcome
import zcx.datainsight.platform.InProcessRequest
import zcx.datainsight.platform.InProcessRunContext
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.InProcessFollowup
import zcx.datainsight.platform.InProcessFollowupRequest
import zcx.datainsight.platform.context.AnalysisContextInput
import zcx.datainsight.platform.context.FollowupContextInput
import zcx.datainsight.platform.context.ProductionContextBuilder
import zcx.datainsight.platform.agent.AgentProgress
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.ModelUsageLedger
import com.stragent.core.dataset.summarize
import zcx.datainsight.platform.agent.CancellableLlmClient
import zcx.datainsight.platform.agent.CatalogOutcome
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.ChapterStream
import zcx.datainsight.platform.agent.CredentialRules
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.FollowupHistory
import zcx.datainsight.platform.agent.InProcessAgents
import zcx.datainsight.platform.agent.InProcessSettings
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.KeyState
import zcx.datainsight.platform.agent.ModelAccess
import zcx.datainsight.platform.agent.ModelCatalog
import zcx.datainsight.platform.agent.ModelListFetch
import zcx.datainsight.platform.agent.ModelChannels
import zcx.datainsight.platform.agent.ModelCredential
import zcx.datainsight.platform.agent.ModelEndpoint
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.OpenAiCompatLlmClient
import zcx.datainsight.platform.agent.SaveOutcome
import zcx.datainsight.platform.agent.SourceInputs
import zcx.datainsight.platform.studio.StudioProtocol
import zcx.datainsight.platform.agent.StreamingFollowupClient
import zcx.datainsight.platform.agent.StudioLlmClient
import zcx.datainsight.platform.agent.UnprovisionedLlmClient
import zcx.datainsight.cap.device.DeviceReadiness
import zcx.datainsight.cap.device.KeystoreProtector
import com.stragent.core.dataset.Dataset
import com.stragent.core.ports.LlmClient
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.data.toDomainReport
import zcx.datainsight.platform.action.ActionExecutionStart
import java.util.concurrent.atomic.AtomicReference
import zcx.datainsight.platform.formatEngineTime
import zcx.datainsight.platform.AnalysisOption
import zcx.datainsight.platform.AnalysisOptions
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.platform.ColumnChoice
import zcx.datainsight.platform.ColumnProfiles
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.dataset.DatasetProblem
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportDecision
import zcx.datainsight.platform.dataset.ImportWording
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.ImportRoute
import zcx.datainsight.platform.dataset.LocalImportFormats
import zcx.datainsight.platform.dataset.LocalTableImport
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.dataset.NodeDatasetMigration
import zcx.datainsight.platform.dataset.StrictDatasetCsv
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.platform.DeviceCap
import zcx.datainsight.platform.DeviceCapWording
import zcx.datainsight.cap.device.ReportNotifier
import zcx.datainsight.platform.DiagnosticsBundle
import zcx.datainsight.platform.DiagnosticsLocal
import zcx.datainsight.platform.DiagnosticsReport
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.ExportStore
import zcx.datainsight.platform.export.DatasetFetch
import zcx.datainsight.platform.export.SanitizedReportDocument
import zcx.datainsight.platform.export.SanitizedSource
import zcx.datainsight.platform.export.ReportExports
import zcx.datainsight.platform.FollowupContext
import zcx.datainsight.platform.Inbox
import zcx.datainsight.platform.InboxFile
import zcx.datainsight.platform.CallReturn
import zcx.datainsight.platform.ListReturn
import zcx.datainsight.platform.ModelVerifyCore
import zcx.datainsight.platform.ModelVerifyLocal
import zcx.datainsight.platform.ModelVerifyTransport
import zcx.datainsight.platform.ModelVerifyReport
import zcx.datainsight.platform.OcrCsv
import zcx.datainsight.platform.OcrImages
import zcx.datainsight.platform.OcrPreview
import zcx.datainsight.platform.OcrRecognize
import zcx.datainsight.platform.OcrRetention
import zcx.datainsight.platform.OcrTable
import java.io.File
import zcx.datainsight.platform.ReportArchive
import zcx.datainsight.platform.ReportExport
import zcx.datainsight.platform.analysis.AgentHostAnalysisRunPort
import zcx.datainsight.platform.analysis.AnalysisRunCall
import zcx.datainsight.platform.analysis.AnalysisRunPort
import zcx.datainsight.platform.analysis.FollowupRunCall
import zcx.datainsight.platform.data.SandboxDatasetRepository
import zcx.datainsight.platform.data.StoredCredentialRepository
import zcx.datainsight.platform.data.StoredReportRepository
import zcx.datainsight.platform.data.toArchived
import zcx.datainsight.platform.domain.repository.CredentialRepository
import zcx.datainsight.platform.domain.repository.DatasetRepository
import zcx.datainsight.platform.domain.repository.ReportRepository
import zcx.datainsight.platform.domain.usecase.access.ModelAccessUseCase
import zcx.datainsight.platform.domain.usecase.access.ModelChannelUseCase
import zcx.datainsight.platform.domain.usecase.dataset.LoadDatasetsUseCase
import zcx.datainsight.platform.domain.usecase.export.RenderReportExportUseCase
import zcx.datainsight.platform.domain.usecase.report.SaveReportUseCase
import zcx.datainsight.platform.ReportPdfWriter
import zcx.datainsight.platform.RequestKind
import zcx.datainsight.platform.RoleStore
import zcx.datainsight.platform.RunContext
import zcx.datainsight.platform.SessionStore
import zcx.datainsight.platform.RequestTag
import zcx.datainsight.platform.RunIdentityCoordinator
import zcx.datainsight.platform.SampleFlowCoordinator
import zcx.datainsight.platform.SampleStep
import zcx.datainsight.platform.Settled
import zcx.datainsight.platform.StudioLoginResult
import zcx.datainsight.platform.StudioModels
import zcx.datainsight.platform.StudioOutcome
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.platform.studioEnable
import zcx.datainsight.platform.studioLogin
import zcx.datainsight.platform.studioLogout
import zcx.datainsight.platform.studioModels
import zcx.datainsight.platform.studioPasteSession
import zcx.datainsight.platform.studioSendCode
import zcx.datainsight.platform.studioStatus
import zcx.datainsight.platform.addSessionMessage
import zcx.datainsight.platform.createSession
import zcx.datainsight.platform.InProcessReportAbility
import zcx.datainsight.platform.listSessions
import zcx.datainsight.platform.sessions
import com.stragent.core.report.ReportLib
import zcx.datainsight.platform.setSessionReport
import zcx.datainsight.platform.readSession
import zcx.datainsight.platform.RestoredSession
import zcx.datainsight.platform.SessionRestore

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
    override fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable) =
        vm.failModelAction(start, cause)
    override fun completeModelAction(start: ActionExecutionStart.Approved, sha: String) =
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
