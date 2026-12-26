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

/*
 * P2.6：AppViewModel 的纯转发面（控制器 → 公开方法名）。
 * 这些方法只把调用交给对应域控制器；搬到同包扩展里，UI 的调用名与签名一字不变，
 * AppViewModel 文件只留状态、Host 装配与真正的流程逻辑。
 */

fun AppViewModel.refreshLocalModel() = localModel.refresh()
fun AppViewModel.releaseLocalModel() = localModel.release()
fun AppViewModel.downloadLocalModel() = localModel.download()
fun AppViewModel.selectLocalModel(id: String) = localModel.select(id)

fun AppViewModel.editOcrCell(row: Int, col: Int, text: String) = ocr.editOcrCell(row, col, text)
fun AppViewModel.editOcrHeader(col: Int, text: String) = ocr.editOcrHeader(col, text)
fun AppViewModel.editOcrRawText(text: String) = ocr.editOcrRawText(text)
fun AppViewModel.addOcrRow() = ocr.addOcrRow()
fun AppViewModel.removeOcrRow(row: Int) = ocr.removeOcrRow(row)
fun AppViewModel.cancelOcr() = ocr.cancelOcr()
fun AppViewModel.confirmOcrImport() = ocr.confirmOcrImport()
fun AppViewModel.confirmOcrProseImport() = ocr.confirmOcrProseImport()
fun AppViewModel.confirmOcrMixedImport() = ocr.confirmOcrMixedImport()
fun AppViewModel.dismissOcrNotice() = ocr.dismissOcrNotice()
fun AppViewModel.clearOcrImages() = ocr.clearOcrImages()
fun AppViewModel.rememberReport(report: AgentReport): String = archives.rememberReport(report)
fun AppViewModel.deleteArchivedReport(id: String) = archives.deleteArchivedReport(id)
fun AppViewModel.clearReportHistory() = archives.clearReportHistory()
fun AppViewModel.completeOnboarding() = archives.completeOnboarding()
fun AppViewModel.refreshSessionList() = archives.refreshSessionList()
fun AppViewModel.openSession(sessionId: String) = archives.openSession(sessionId)
fun AppViewModel.deleteSession(sessionId: String) = archives.deleteSession(sessionId)
fun AppViewModel.renameSession(sessionId: String, newTitle: String) = archives.renameSession(sessionId, newTitle)
fun AppViewModel.archiveSession(sessionId: String, archived: Boolean) = archives.archiveSession(sessionId, archived)
fun AppViewModel.stopAgentRun() = selection.stopAgentRun()
fun AppViewModel.loadRoleColumns(datasetId: String) = selection.loadRoleColumns(datasetId)
fun AppViewModel.selectRole(role: String, column: String) = selection.selectRole(role, column)
fun AppViewModel.selectAnalysisOption(name: String, value: String) = selection.selectAnalysisOption(name, value)
fun AppViewModel.selectReportEngine(engineId: String) = selection.selectReportEngine(engineId)
fun AppViewModel.setAgentGoal(goal: String) = selection.setAgentGoal(goal)
fun AppViewModel.loadStudioStatus() = studio.loadStudioStatus()
fun AppViewModel.sendStudioCode(phone: String, cycode: String) = studio.sendStudioCode(phone, cycode)
fun AppViewModel.loginStudio(phone: String, code: String, cycode: String) = studio.loginStudio(phone, code, cycode)
fun AppViewModel.pasteStudioSession(cookie: String) = studio.pasteStudioSession(cookie)
fun AppViewModel.logoutStudio() = studio.logoutStudio()
fun AppViewModel.setStudioEnabled(enabled: Boolean) = studio.setStudioEnabled(enabled)
fun AppViewModel.selectStudioModel(modelId: String) = studio.selectStudioModel(modelId)
fun AppViewModel.loadStudioModels() = studio.loadStudioModels()
fun AppViewModel.verifyModelAccess() = studio.verifyModelAccess()
fun AppViewModel.studioVerifyTransport(): ModelVerifyTransport = studio.studioVerifyTransport()
fun AppViewModel.clearStudioMessages() = studio.clearStudioMessages()
fun AppViewModel.loadProfiles(): List<KeyProfile> = access.loadProfiles()
suspend fun AppViewModel.reloadSources() = access.reloadSources()
fun AppViewModel.refreshAccessForm() = access.refreshAccessForm()
fun AppViewModel.editKeyProfile(profileId: String) = access.editKeyProfile(profileId)
fun AppViewModel.saveModelKey(profileId: String, raw: String, onResult: (Boolean) -> Unit = {}) =
    access.saveModelKey(profileId, raw, onResult)
fun AppViewModel.clearModelKey(profileId: String) = access.clearModelKey(profileId)
fun AppViewModel.deleteKeyProfile(profileId: String) = access.deleteKeyProfile(profileId)
fun AppViewModel.testModelConnection(profileId: String, baseUrl: String, model: String, key: String) =
    access.testModelConnection(profileId, baseUrl, model, key)

fun AppViewModel.fetchModelList(profileId: String, baseUrl: String, key: String) =
    access.fetchModelList(profileId, baseUrl, key)
fun AppViewModel.fetchOfficialModels(profileId: String, baseUrl: String) =
    access.fetchOfficialModels(profileId, baseUrl)
fun AppViewModel.selectModel(id: String) = access.selectModel(id)
fun AppViewModel.setAmooEnabled(enabled: Boolean) = access.setAmooEnabled(enabled)
fun AppViewModel.loadCatalog() = datasets.loadCatalog()
suspend fun AppViewModel.loadInProcessCatalog() = datasets.loadInProcessCatalog()
fun AppViewModel.deleteProblemRecord(id: String) = datasets.deleteProblemRecord(id)
fun AppViewModel.dismissRunError() = datasets.dismissRunError()
fun AppViewModel.importSampleDataset() = datasets.importSampleDataset()
fun AppViewModel.importSampleAndAnalyze() = datasets.importSampleAndAnalyze()
fun AppViewModel.runSampleImport(generation: Int) = datasets.runSampleImport(generation)
fun AppViewModel.consumeSampleImport(): Boolean = datasets.consumeSampleImport()
fun AppViewModel.dismissSampleImportError() = datasets.dismissSampleImportError()
fun AppViewModel.deleteDataset(datasetId: String) = datasets.deleteDataset(datasetId)
fun AppViewModel.importFile(uri: Uri, chinese: Boolean = true) = datasets.importFile(uri, chinese)
fun AppViewModel.dismissFileImportNotice() = datasets.dismissFileImportNotice()
fun AppViewModel.handleShare(uri: Uri?, text: String?) = datasets.handleShare(uri, text)
fun AppViewModel.notifyOutcome(outcome: String) = datasets.notifyOutcome(outcome)
fun AppViewModel.setRecordPageOpen(open: Boolean) = datasets.setRecordPageOpen(open)
suspend fun AppViewModel.recoverActionEffects() = actions.recoverActionEffects()
suspend fun AppViewModel.executeDelete(datasetId: String): Boolean = actions.executeDelete(datasetId)
fun AppViewModel.shareExportFile(export: ExportFileResult) = actions.shareExportFile(export)
fun AppViewModel.shareText(title: String, text: String) = actions.shareText(title, text)
fun AppViewModel.confirmSharePreview() = actions.confirmSharePreview()
fun AppViewModel.dismissSharePreview() = actions.dismissSharePreview()
suspend fun AppViewModel.reportExportSecrets(): List<String> = export.reportExportSecrets()
fun AppViewModel.fetchExportDataset(datasetId: String): zcx.datainsight.platform.export.ExportDataset? = export.fetchExportDataset(datasetId)
fun AppViewModel.failExport(message: String) = export.failExport(message)
fun AppViewModel.exportDatasetFile(datasetId: String, format: ExportFormat) = export.exportDatasetFile(datasetId, format)
fun AppViewModel.exportReportFile(report: AgentReport, format: ExportFormat) = export.exportReportFile(report, format)
fun AppViewModel.exportArchivedFile(entry: ArchivedReport, format: ExportFormat) = export.exportArchivedFile(entry, format)
fun AppViewModel.saveExportTo(uri: Uri) = export.saveExportTo(uri)
fun AppViewModel.dismissExportFile() = export.dismissExportFile()
fun AppViewModel.exportDiagnostics() = export.exportDiagnostics()
suspend fun AppViewModel.exportDiagnosticsInProcess() = export.exportDiagnosticsInProcess()
fun AppViewModel.readOwnLogcat(): DiagnosticsLocal.LogcatReading = export.readOwnLogcat()
fun AppViewModel.dismissDiagnostics() = export.dismissDiagnostics()
fun AppViewModel.openTextRecord(datasetId: String) = text.openTextRecord(datasetId)
fun AppViewModel.closeTextRecord() = text.closeTextRecord()
fun AppViewModel.setTextSummaryKind(kindId: String) = text.setTextSummaryKind(kindId)
fun AppViewModel.runTextSummary(datasetId: String) = text.runTextSummary(datasetId)
fun AppViewModel.stopTextSummary() = text.stopTextSummary()
fun AppViewModel.runTextFollowup(datasetId: String, question: String) = text.runTextFollowup(datasetId, question)
fun AppViewModel.stopTextFollowup() = text.stopTextFollowup()
