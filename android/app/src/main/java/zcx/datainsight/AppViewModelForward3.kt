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
