package zcx.datainsight

import android.net.Uri
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.DiagnosticsLocal
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.ModelVerifyTransport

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
suspend fun AppViewModel.rememberReport(report: AgentReport): String = archives.rememberReport(report)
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
suspend fun AppViewModel.sanitizeOutgoing(
    title: String,
    text: String,
    source: zcx.datainsight.platform.export.SanitizedSource,
): zcx.datainsight.platform.export.SanitizedReportDocument = actions.sanitizeOutgoing(title, text, source)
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
