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
