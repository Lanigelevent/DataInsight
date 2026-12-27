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
import zcx.datainsight.platform.WorkflowErrors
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
import zcx.datainsight.platform.agent.LocalReportPolicy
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

/* P2.6：分析/追问的运行流程（从 AppViewModel 搬出的函数体；行为逐字未变）。 */

internal fun AppViewModel.reportSpecsOf(snapshot: AppUiState): List<AnalysisOption> {
    val profile = snapshot.agents.firstOrNull { it.id == snapshot.selectedAgentId } ?: return emptyList()
    val specs = AnalysisOptions.specs(snapshot.catalog.byMethod(profile.reportMethod))
    return LocalReportPolicy.forSelection(specs, snapshot.selectedModelId)
}

internal fun AppViewModel.inProcessRequest(
    datasetId: String,
    datasetDigest: String,
    snapshot: AppUiState,
    access: AccessSnapshot,
    readiness: ChannelReadiness,
    plan: ChannelPlan,
): InProcessRequest = analysisRequestFactory.build(
    datasetId, datasetDigest, snapshot, access, readiness, plan,
)

internal fun AppViewModel.runAgentAnalysisFlow() {
    val snapshot = stateFlow.value
    val profile = snapshot.agents.firstOrNull { it.id == snapshot.selectedAgentId }
    val datasetId = snapshot.selectedDatasetId
    if (profile == null) {
        val failure = WorkflowErrors.report(
            workflow = "ANALYSIS",
            stage = "prepare_agent",
            cause = null,
            userMessage = "本机还没合成出智能体档案——这一步不用你选，重开一次分析页让它再读一遍。",
            code = "NO_AGENT",
            nextStep = "重开分析页或重新选择一份数据。",
        )
        stateFlow.update { it.copy(agentError = failure.userMessage) }
        return
    }
    if (datasetId.isNullOrBlank()) {
        val failure = WorkflowErrors.report(
            workflow = "ANALYSIS",
            stage = "prepare_dataset",
            cause = null,
            userMessage = "先选一份数据，再开始分析。",
            code = "NO_DATASET",
            nextStep = "先在分析页选择一份数据。",
        )
        stateFlow.update { it.copy(agentError = failure.userMessage) }
        return
    }
    val gate = RunIdentityCoordinator.analysisGate(
        snapshot.roleLoading,
        roleMemory[datasetId].orEmpty().isNotEmpty(),
    )
    if (gate != null) {
        val failure = WorkflowErrors.report(
            workflow = "ANALYSIS",
            stage = "gate",
            cause = null,
            userMessage = gate,
            correlationId = datasetId,
            code = "BUSY",
            retryable = true,
            nextStep = "等当前准备步骤结束后再开始分析。",
        )
        stateFlow.update { it.copy(agentError = failure.userMessage) }
        return
    }
    /* 占用这一枚代号：这一轮还在跑就又点一次，第二次会被拒绝——
     * 界面置灰只是给人看的，真正的锁在账本里（EX-04 第 4 步）。 */
    val context = when (val admit = runIdentity.admit(RequestKind.Analysis, datasetId)) {
        is Admission.Refuse -> {
            val failure = WorkflowErrors.report(
                workflow = "ANALYSIS",
                stage = "admit",
                cause = null,
                userMessage = admit.reason,
                correlationId = datasetId,
                code = "BUSY",
                retryable = true,
                nextStep = "等待当前任务结束或重新选择后再试。",
            )
            stateFlow.update { it.copy(agentError = failure.userMessage) }
            return
        }
        is Admission.Start -> RunContext(
            tag = admit.tag,
            agentId = profile.id,
            reportMethod = profile.reportMethod,
            // 分析设定按声明归一化后原样交给引擎：提示词由引擎按它生成，客户端不拼提示词。
            brief = AnalysisOptions.resolve(reportSpecs(snapshot), snapshot.analysisChoices),
            // 用户确认过的列角色（P1-2）：没确认的角色不传——"自动"是引擎的默认行为。
            roleChoices = snapshot.roleChoices,
            goal = snapshot.agentGoal.trim(),
        )
    }
    /* 分支点在代号**之后**：两路共用同一套轮次身份（拒绝第二次点击、拦住迟到的旧结果），
     * 而不是各写各的——进程内那路一旦绕开这里，它交回的报告就能覆盖新一轮的在跑状态。 */
    analysisRunCoordinator.runInProcessAnalysis(datasetId, snapshot, context)
}

internal fun AppViewModel.askFollowup(question: String) {
    val snapshot = stateFlow.value
    val text = question.trim()
    if (text.isEmpty()) {
        val failure = WorkflowErrors.report(
            workflow = "FOLLOWUP",
            stage = "validate",
            cause = null,
            userMessage = "追问得写点什么。",
            code = "EMPTY_QUESTION",
            nextStep = "在追问输入框里写下问题后再发送。",
        )
        stateFlow.update { it.copy(followupError = failure.userMessage) }
        return
    }
    val refusal = RunIdentityCoordinator.followupRefusal(
        snapshot.agentReport,
        // 与报告构造侧同一个出处（决策 D-1）：报告里的 id 就是本机那枚，
        // 这里若改传目录里的 selectedAgentId，每一次追问都会被误拒——症状长得像"追问逻辑坏了"。
        AnalysisPaths.IN_PROCESS_AGENT_ID,
        snapshot.selectedDatasetId,
    )
    if (refusal != null) {
        val failure = WorkflowErrors.report(
            workflow = "FOLLOWUP",
            stage = "admit",
            cause = null,
            userMessage = refusal,
            correlationId = snapshot.selectedDatasetId,
            code = "REFUSED",
            nextStep = "先完成一份报告，或重新选择对应数据集后再追问。",
        )
        stateFlow.update { it.copy(followupError = failure.userMessage) }
        return
    }
    // 上面放行就说明报告在场；取它而不是取下拉框，追问才问的是这一份结果。
    val report = snapshot.agentReport ?: return
    /* 批 CT-1-f：引擎运行面退役后追问只有本机这一条路（core 的 `askFollowup`，
     * 原料走沙箱）；逐字流式由本机装饰器 `StreamingFollowupClient` 接。 */
    analysisRunCoordinator.runInProcessFollowup(report, text, snapshot)
}
