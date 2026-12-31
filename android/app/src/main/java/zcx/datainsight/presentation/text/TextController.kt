package zcx.datainsight.presentation.text


import zcx.datainsight.copy
import android.app.Application
import com.stragent.core.ports.LlmClient
import java.io.File
import java.time.Instant
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.AnalysisForegroundLease
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AppRuntimeLog
import zcx.datainsight.platform.TaskCheckpoints
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.actionSha
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.LocalModelStore
import zcx.datainsight.platform.agent.AgentFollowupRequest
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.agent.CancellableLlmClient
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.FileDatasetStore
import zcx.datainsight.platform.agent.ModelChannels
import zcx.datainsight.platform.agent.RunTrace
import zcx.datainsight.platform.agent.RunTraceStore
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.dataset.DatasetMetricsWording
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.StoredDataset
import zcx.datainsight.platform.text.ReviewReportHost
import zcx.datainsight.platform.text.TextFollowupHost
import zcx.datainsight.platform.text.TextFollowupOutcome
import zcx.datainsight.platform.text.TextFollowupRequest
import zcx.datainsight.platform.text.TextFollowupRunner
import zcx.datainsight.platform.text.TextFollowupTurn
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.platform.text.TextReportKind
import zcx.datainsight.platform.text.TextReviewOutcome
import zcx.datainsight.platform.text.TextReviewRequest
import zcx.datainsight.platform.text.TextReviewRunner
import zcx.datainsight.platform.text.TextSummaryOutcome
import zcx.datainsight.platform.text.TextSummaryRequest
import zcx.datainsight.platform.text.TextSummaryRunner

internal interface TextHostBase {
    val stateFlow: MutableStateFlow<AppUiState>
    val scope: CoroutineScope
    fun app(): Application
    val sandbox: DatasetSandbox
    val activeClients: ActiveClients
    var textSummaryCanceled: Boolean
    var textFollowupCanceled: Boolean
    fun importDataset(name: String, csv: String)
    fun loadDatasets(query: String)
}

internal interface TextHost : TextHostBase {
    suspend fun accessSnapshot(): AccessSnapshot
    fun readinessOf(access: AccessSnapshot): ChannelReadiness
    fun clientForRun(plan: ChannelPlan, access: AccessSnapshot): LlmClient
    suspend fun beginModelAction(datasetId: String): ActionExecutionStart.Approved?
    suspend fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable)
    suspend fun completeModelAction(start: ActionExecutionStart.Approved, archivedDigest: String)
    fun usageWindowLine(startedAt: Long, label: String): String
    suspend fun runImportProse(name: String, text: String, prose: Boolean = true): ImportResult
    suspend fun rememberArchive(entry: ArchivedReport)
}

internal class TextController(internal val host: TextHost) {
    internal val stateFlow get() = host.stateFlow
    internal val scope get() = host.scope
    internal val app get() = host.app()
    internal val sandbox get() = host.sandbox
    internal var textSummaryCanceled
        get() = host.textSummaryCanceled
        set(value) { host.textSummaryCanceled = value }
    internal var textFollowupCanceled
        get() = host.textFollowupCanceled
        set(value) { host.textFollowupCanceled = value }

fun openTextRecord(datasetId: String) {
    /* 换一条记录：上一条的模型总结结果/错误不跟过来（它们只属于原记录；运行中的那一轮照旧
     * 归它的取消位管，不在这里杀——停止键在卡片上）。 */
    stateFlow.update {
        it.copy(
            textRecord = null, textRecordLoading = true, textRecordError = null,
            textSummaryReport = null, textSummaryError = null, textSummaryStage = "",
            textChapterReview = null,
            textFollowupError = null, textFollowupTurns = emptyList(),
        )
    }
    scope.launch {
        val view = try {
            withContext(Dispatchers.IO) {
                val stored = host.sandbox.storedRecord(datasetId)
                val prose = stored?.prose
                /* T3-b：混合记录只交表格/图片计数，不把行列数或表内容搬进阅读页。 */
                val mixed = mixedShapeOf(stored)
                if (prose == null) null else TextRecordView.of(datasetId, stored.entry.name, prose, mixed)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "TEXT_RECORD",
                stage = "open",
                cause = e,
                userMessage = e.message ?: "正文读取失败",
                correlationId = datasetId,
            )
            stateFlow.update { it.copy(textRecordLoading = false, textRecordError = failure.userMessage) }
            return@launch
        }
        stateFlow.update {
            if (view == null) {
                it.copy(textRecordLoading = false, textRecordError = "这条记录没有正文（它是表格记录，或原件已被删除）")
            } else {
                it.copy(textRecord = view, textRecordLoading = false, textRecordError = null)
            }
        }
    }
}

/** 关掉正文阅读页。 */
fun closeTextRecord() {
    stateFlow.update { it.copy(textRecord = null, textRecordLoading = false, textRecordError = null) }
}

/** T1b：粘贴正文入库（与文件导入同一条事务路），成功后刷新清单并给出如实回执。 */
fun importProseText(name: String, text: String) {
    if (stateFlow.value.fileImporting) return
    scope.launch {
        stateFlow.update { it.copy(fileImporting = true, fileImportError = null, fileImportNotice = "") }
        var failure: String? = null
        var notice = ""
        try {
            val imported = withContext(Dispatchers.IO) {
                host.runImportProse(name.ifBlank { "粘贴的正文" }, text, prose = true)
            }
            when (imported) {
                is ImportResult.Ok -> {
                    withContext(Dispatchers.IO) {
                        host.sandbox.attachSource(imported.entry.id, (name.ifBlank { "粘贴的正文" }) + ".txt", text.toByteArray())
                    }
                    val label = imported.entry.name
                    val view = TextRecordView.of(imported.entry.id, label, text)
                    /* 字数与记录卡同口径：数原文字符，不数"段落去空白后的字数"。 */
                    notice = "已导入正文《$label》：${text.length} 字 / " +
                        "${view.stats.segmentCount} 段 / ${view.stats.sentenceCount} 句（确定性读数，未接模型）"
                }
                is ImportResult.Rejected -> failure = imported.reason
            }
            host.loadDatasets(stateFlow.value.datasetQuery)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val reported = WorkflowErrors.report(
                workflow = "IMPORT_PASTE",
                stage = "prose",
                cause = e,
                userMessage = e.message ?: "正文导入失败",
            )
            failure = reported.userMessage
        }
        stateFlow.update { it.copy(fileImporting = false, fileImportError = failure, fileImportNotice = notice) }
    }
}

/** T2：切模型总结档位（三档已登记；未登记 id 不落状态，不折成默认档冒充）。 */
fun setTextSummaryKind(kindId: String) {
    if (TextReportKind.byId(kindId) == null) return
    stateFlow.update { it.copy(textSummaryKind = kindId) }
}

/**
 * T2：对一条正文记录跑一次模型总结。
 *
 * 边界三条：
 * ① **没有真模型就不跑**：`ChannelPlan` 非 Classic（没选通道 / 缺 Key / 未登录 / 本机未就绪 / AMOO）
 *    时如实拒绝——文本总结不拿不使用 AI 模型冒充模型产出；
 * ② 模型调用走统一执行器（MA-1.2）：`beginModelAction` 在执行前重验；结果进报告历史
 *    （`ArchivedReport`，重开可见），动作回执带归档摘要；
 * ③ 取消与主分析分两个位：停止这条不掐那条，迟到结果不覆盖当前状态。
 */
fun runTextSummary(datasetId: String) = runTextSummaryImpl(this, datasetId)

/** T2：停止模型总结。协作式取消位掐计算；本机通道同时把停止键接到在途原生生成。 */
fun stopTextSummary() {
    textSummaryCanceled = true
    host.activeClients.cancel(ActiveClients.Slot.TEXT_SUMMARY)
}

/**
 * T3-a：对一条正文记录追问——**材料只从段落取**（上游 `askFollowup` 在 `dataset.text != null`
 * 时走段落检索分支；宿主这里把沙箱正文装成带 text 的 Dataset，表格部分空表不冒充）。
 *
 * 与 T2 同一条边界：没有真模型通道时如实拒绝；模型调用走统一执行器；取消位单独一格。
 * 首版单轮：每问独立针对段落，问答内存留痕（不落会话；多轮压缩与保留期归 T3-b）。
 */
fun runTextFollowup(datasetId: String, question: String) =
    runTextFollowupImpl(this, datasetId, question)

/** T3-a：停止文本追问。 */
fun stopTextFollowup() {
    textFollowupCanceled = true
    host.activeClients.cancel(ActiveClients.Slot.TEXT_FOLLOWUP)
}
}

private fun mixedShapeOf(stored: StoredDataset?): String? =
    stored?.takeIf { it.prose != null && it.rawCSV.isNotBlank() }?.let {
        DatasetMetricsWording.structure(
            it.entry.metrics.tableCount,
            it.entry.metrics.imageCount,
            it.entry.metrics.ocrImageCount,
        ) ?: "表格/图片计数未记录"
    }
