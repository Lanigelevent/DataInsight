package zcx.datainsight.presentation.localmodel


import zcx.datainsight.copy
import android.app.Application
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.LocalModelStore
import zcx.datainsight.platform.TaskCheckpoints
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.agent.LocalModelDownloader
import zcx.datainsight.platform.agent.LocalModelSpec
import zcx.datainsight.platform.agent.LocalModelStatus
import zcx.datainsight.platform.agent.residentLocalLlm

/** 5.2 本机模型：状态刷新、按需下载（模型不入 APK；逐文件 sha 校验写 `.ready`）与常驻句柄释放。 */
internal class LocalModelController(
    private val state: MutableStateFlow<AppUiState>,
    private val scope: CoroutineScope,
    private val app: Application,
    private val onSourcesChanged: suspend () -> Unit,
) {
    fun refresh() {
        scope.launch {
            try {
                val specs = withContext(Dispatchers.IO) { LocalModelStore.specs(app) }
                val selectedId = withContext(Dispatchers.IO) { LocalModelStore.selectedId(app) }
                val choices = specs.map { spec ->
                    val status = withContext(Dispatchers.IO) { LocalModelStore.status(app, spec.id) }
                    zcx.datainsight.LocalModelChoice(
                        id = spec.id,
                        name = spec.name,
                        totalBytes = spec.totalBytes,
                        ready = status is LocalModelStatus.Ready,
                        status = status,
                        selected = spec.id == selectedId,
                        recommended = spec.recommended,
                    )
                }
                val selectedStatus = choices.firstOrNull { it.selected }?.status ?: LocalModelStatus.Absent
                state.update {
                    it.copy(
                        localModelStatus = selectedStatus,
                        localModelReady = selectedStatus is LocalModelStatus.Ready,
                        localModelLoaded = residentLocalLlm.loaded(),
                        localModels = choices,
                        selectedLocalModelId = selectedId,
                    )
                }
                onSourcesChanged()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "LOCAL_MODEL",
                    stage = "refresh",
                    cause = e,
                    userMessage = "读取本机模型状态失败：${e.message ?: e.javaClass.simpleName}",
                )
                state.update { it.copy(localModelError = failure.userMessage) }
            }
        }
    }

    /** 切换本机模型；权重目录变了，常驻句柄必须先释放。 */
    fun select(id: String) {
        if (state.value.localModelBusy || id == state.value.selectedLocalModelId) return
        scope.launch {
            try {
                val accepted = withContext(Dispatchers.IO) { LocalModelStore.select(app, id) }
                if (!accepted) {
                    val failure = WorkflowErrors.report(
                        workflow = "LOCAL_MODEL",
                        stage = "select",
                        cause = null,
                        userMessage = "模型不在本机目录中：$id",
                        correlationId = id,
                        code = "NOT_FOUND",
                        nextStep = "刷新模型列表后重新选择。",
                    )
                    state.update { it.copy(localModelError = failure.userMessage) }
                    return@launch
                }
                withContext(Dispatchers.IO) { residentLocalLlm.release() }
                state.update { it.copy(localModelLoaded = false, localModelError = null) }
                refresh()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "LOCAL_MODEL",
                    stage = "select",
                    cause = e,
                    userMessage = "切换本机模型失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = id,
                )
                state.update { it.copy(localModelError = failure.userMessage) }
            }
        }
    }

    /** 释放进程内常驻的本机模型（1.9GB 级）；释放后下一次本机分析会重新加载。 */
    fun release() {
        scope.launch {
            try {
                withContext(Dispatchers.IO) { residentLocalLlm.release() }
                state.update { it.copy(localModelLoaded = residentLocalLlm.loaded(), localModelError = null) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "LOCAL_MODEL",
                    stage = "release",
                    cause = e,
                    userMessage = "释放本机模型内存失败：${e.message ?: e.javaClass.simpleName}",
                )
                state.update { it.copy(localModelError = failure.userMessage) }
            }
        }
    }

    fun download() {
        if (state.value.localModelBusy) return
        scope.launch {
            val spec = loadSpecForDownload() ?: return@launch
            val taskId = "LOCAL_MODEL:${spec.id}"
            TaskCheckpoints.begin(
                taskId = taskId,
                workflow = "LOCAL_MODEL",
                correlationId = spec.id,
                stage = "download",
                metadata = mapOf("modelId" to spec.id, "name" to spec.name),
            )
            try {
                /* 重下会改权重文件：常驻句柄先释放，不让旧映射与新字节同活。 */
                withContext(Dispatchers.IO) { residentLocalLlm.release() }
                state.update {
                    it.copy(
                        localModelLoaded = false,
                        localModelBusy = true,
                        localModelError = null,
                        localModelProgress = "准备下载 ${spec.name}…",
                    )
                }
                val outcome = runDownload(spec, taskId)
                completeDownload(spec, taskId, outcome)
            } catch (e: CancellationException) {
                TaskCheckpoints.cancel(taskId, stage = "download", reason = "用户取消下载")
                state.update { it.copy(localModelBusy = false) }
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "LOCAL_MODEL",
                    stage = "download",
                    cause = e,
                    userMessage = "本机模型下载流程失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = spec.id,
                )
                state.update { it.copy(localModelBusy = false, localModelError = failure.userMessage) }
            }
        }
    }

    private suspend fun loadSpecForDownload(): LocalModelSpec? {
        val spec = try {
            withContext(Dispatchers.IO) { LocalModelStore.spec(app) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "LOCAL_MODEL",
                stage = "load_spec",
                cause = e,
                userMessage = "读取本机模型清单失败：${e.message ?: e.javaClass.simpleName}",
            )
            state.update { it.copy(localModelError = failure.userMessage) }
            return null
        }
        if (spec == null) {
            val failure = WorkflowErrors.report(
                workflow = "LOCAL_MODEL",
                stage = "load_spec",
                cause = null,
                userMessage = "本机模型清单读不出，无法下载",
                code = "NO_MODEL_SPEC",
                nextStep = "检查本机模型目录或重新进入设置页。",
            )
            state.update { it.copy(localModelError = failure.userMessage) }
        }
        return spec
    }

    private suspend fun runDownload(spec: LocalModelSpec, taskId: String): Result<LocalModelStatus> = runCatching {
        withContext(Dispatchers.IO) {
            var lastMb = -1L
            var lastLoggedBand = -1L
            LocalModelDownloader(OkHttpClient(), app.assets::open) { done, total, path ->
                val mb = done / MIB
                if (mb != lastMb) {
                    lastMb = mb
                    val pct = if (total > 0) done * 100 / total else 0
                    val totalMb = total / MIB
                    state.update {
                        it.copy(localModelProgress = "$path · $mb/$totalMb MB（$pct%）")
                    }
                    val band = pct / 10
                    if (band != lastLoggedBand) {
                        lastLoggedBand = band
                        TaskCheckpoints.stage(taskId, "download", done = done, total = total, title = path)
                    }
                }
            }.download(spec, LocalModelStore.root(app))
        }
    }

    private suspend fun completeDownload(spec: LocalModelSpec, taskId: String, outcome: Result<LocalModelStatus>) {
        val error = outcome.exceptionOrNull()
        if (error is CancellationException) throw error
        val failure = error?.let { downloadFailureText(spec.id, it) }
        if (error == null) {
            TaskCheckpoints.complete(taskId, metadata = mapOf("modelId" to spec.id))
        }
        val status = outcome.getOrNull() ?: withContext(Dispatchers.IO) { LocalModelStore.status(app) }
        state.update {
            it.copy(
                localModelBusy = false,
                localModelStatus = status,
                localModelReady = status is LocalModelStatus.Ready,
                localModelLoaded = residentLocalLlm.loaded(),
                localModelError = failure,
            )
        }
        onSourcesChanged()
    }

    private fun downloadFailureText(specId: String, error: Throwable): String? = WorkflowErrors.report(
        workflow = "LOCAL_MODEL",
        stage = "download",
        cause = error,
        userMessage = "本机模型下载/校验失败：${error.message ?: error.javaClass.simpleName}",
        correlationId = specId,
    ).userMessage

    private companion object {
        const val MIB = 1024L * 1024L
    }
}
