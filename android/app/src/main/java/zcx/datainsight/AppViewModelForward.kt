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
