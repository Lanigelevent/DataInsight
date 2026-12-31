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

fun AppViewModel.fetchExportDataset(datasetId: String): zcx.datainsight.platform.export.ExportDataset? =
    export.fetchExportDataset(datasetId)
