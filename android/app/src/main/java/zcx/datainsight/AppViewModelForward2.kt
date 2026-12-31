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
