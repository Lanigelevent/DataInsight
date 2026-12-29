package zcx.datainsight.presentation.text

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

internal interface TextHost {
    val stateFlow: MutableStateFlow<AppUiState>
    val scope: CoroutineScope
    fun app(): Application
    val sandbox: DatasetSandbox
    val activeClients: ActiveClients
    var textSummaryCanceled: Boolean
    var textFollowupCanceled: Boolean
    fun importDataset(name: String, csv: String)
    fun loadDatasets(query: String)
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

internal class TextController(private val host: TextHost) {
    private val stateFlow get() = host.stateFlow
    private val scope get() = host.scope
    private val app get() = host.app()
    private val sandbox get() = host.sandbox
    private var textSummaryCanceled
        get() = host.textSummaryCanceled
        set(value) { host.textSummaryCanceled = value }
    private var textFollowupCanceled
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
fun runTextSummary(datasetId: String) {
    if (stateFlow.value.textSummaryRunning) return
    scope.launch {
        textSummaryCanceled = false
        stateFlow.update {
            it.copy(
                textSummaryRunning = true, textSummaryStage = "", textSummaryError = null,
                textSummaryReport = null, textChapterReview = null,
            )
        }
        var loadError: String? = null
        val stored = withContext(Dispatchers.IO) {
            try {
                host.sandbox.storedRecord(datasetId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                loadError = WorkflowErrors.report(
                    workflow = "TEXT_SUMMARY",
                    stage = "load_material",
                    cause = e,
                    userMessage = "读取正文记录失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = datasetId,
                ).userMessage
                null
            }
        }
        if (loadError != null) {
            stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = loadError) }
            return@launch
        }
        val prose = stored?.prose
        if (stored == null || prose == null) {
            val failure = WorkflowErrors.report(
                workflow = "TEXT_SUMMARY",
                stage = "load_material",
                cause = null,
                userMessage = "这条记录没有正文（它是表格记录，或原件已被删除），没有可总结的材料。",
                correlationId = datasetId,
                code = "NO_PROSE",
                nextStep = "选择一条正文记录后再试。",
            )
            stateFlow.update {
                it.copy(textSummaryRunning = false, textSummaryError = failure.userMessage)
            }
            return@launch
        }
        val access = host.accessSnapshot()
        val readiness = host.readinessOf(access)
        val plan = ModelChannels.plan(access.chosen, readiness)
        if (plan !is ChannelPlan.Classic) {
            val why = when (plan) {
                is ChannelPlan.Deterministic -> plan.reason ?: "还没在设置页选模型通道"
                is ChannelPlan.FactNarration -> "AMOO 屏幕通道承接不了文本总结"
                is ChannelPlan.Classic -> ""
            }
            val failure = WorkflowErrors.report(
                workflow = "TEXT_SUMMARY",
                stage = "plan_channel",
                cause = null,
                userMessage = "这一轮没有可用的模型通道：$why。文本总结需要真模型（本机 / Studio / API Key 之一），不拿不使用 AI 模型冒充。",
                correlationId = datasetId,
                code = "NO_MODEL_CHANNEL",
                nextStep = "在设置页配置并选中一个就绪的模型通道后再试。",
            )
            stateFlow.update {
                it.copy(
                    textSummaryRunning = false,
                    textSummaryError = failure.userMessage,
                )
            }
            return@launch
        }
        val kind = TextReportKind.byId(stateFlow.value.textSummaryKind) ?: TextReportKind.SUMMARY
        val workflow = if (kind == TextReportKind.CHAPTER_REVIEW) "TEXT_REVIEW" else "TEXT_SUMMARY"
        val taskId = "$workflow:$datasetId:${kind.id}"
        TaskCheckpoints.begin(
            taskId = taskId,
            workflow = workflow,
            correlationId = datasetId,
            stage = "run",
            metadata = mapOf("datasetId" to datasetId, "kind" to kind.id, "channel" to plan.channel.slug),
        )
        val modelAction = host.beginModelAction(datasetId)
        if (modelAction == null) {
            /* beginModelAction 已把"缺口在哪"写进 agentError；这里补一句文本链自己的说法，
             * 免得用户只在聊天页看见那条。 */
            val failure = WorkflowErrors.report(
                workflow = "TEXT_SUMMARY",
                stage = "preflight",
                cause = null,
                userMessage = "模型动作没有通过执行前重验（盘上可能有未确认的动作）。若是应用被杀后的残留，重启应用会自动收口这一条；仍持续出现请从设置页导出诊断包排查。",
                correlationId = datasetId,
                code = "PREFLIGHT_DENIED",
                nextStep = "重启应用收口残留动作，或导出诊断包排查。",
            )
            stateFlow.update {
                it.copy(
                    textSummaryRunning = false,
                    textSummaryError = failure.userMessage,
                )
            }
            return@launch
        }
        val client = host.clientForRun(plan, access)
        val modelLabel = when (plan.channel) {
            Channel.LOCAL -> LocalModelStore.spec(app)?.id ?: "local"
            Channel.STUDIO -> access.model.ifBlank { "auto" }
            else -> access.model.ifBlank { "default" }
        }
        val channelLabel = TextSummaryRunner.channelLabelOf(plan.channel)
        val app = app
        /* 四档分流：`chapter-review` 走上游综述分支（generateTextReview，程序定章节）；
         * 其余三档走摘要链。两条链共用同一套通道检查 / 执行前重验 / 归档 / 回执 / 取消位。 */
        var reviewOutcome: TextReviewOutcome? = null
        var summaryOutcome: TextSummaryOutcome? = null
        val summaryStartedAt = System.currentTimeMillis()
        AppRuntimeLog.log(
            "text_summary_started",
            fields = mapOf("datasetId" to datasetId, "kind" to kind.id, "channel" to plan.channel.slug),
        )
        AnalysisForegroundLease.begin(app, "正在总结 · ${stored.entry.name}")
        RunTraceStore.begin("text-${kind.id}-$datasetId")
        var textTrace = RunTrace()
        try {
            host.activeClients.register(ActiveClients.Slot.TEXT_SUMMARY, client as? CancellableLlmClient)
            if (kind == TextReportKind.CHAPTER_REVIEW) {
                reviewOutcome = withContext(Dispatchers.IO) {
                    val host = AgentHost(
                        File(app.filesDir, "agent"),
                        client,
                        onProgress = { phase, progress ->
                            RunTraceStore.stage(phase, progress?.done ?: 0, progress?.total ?: 0, progress?.title.orEmpty())
                            stateFlow.update {
                                it.copy(
                                    textSummaryStage = if (progress != null && progress.total > 0) {
                                        "$phase · 第 ${progress.done}/${progress.total} 章：${progress.title}"
                                    } else {
                                        phase
                                    },
                                )
                            }
                        },
                    )
                    try {
                        TextReviewRunner(
                            host = ReviewReportHost { dataset, cancel ->
                                host.report(dataset, emptyMap(), cancelSignal = cancel, localBrief = plan.channel == Channel.LOCAL)
                            },
                            channelLabel = channelLabel,
                            modelLabel = modelLabel,
                        ).run(
                            TextReviewRequest(
                                datasetId = datasetId,
                                datasetName = stored.entry.name,
                                importedAt = stored.entry.importedAt,
                                prose = prose,
                                /* T3-b：混合记录（表＋正文）把表格半交给综述——双轨引用只在这一档。 */
                                tableCsv = stored.rawCSV.takeIf { it.isNotBlank() },
                                cancel = { textSummaryCanceled },
                            ),
                        )
                    } finally {
                        host.close()
                    }
                }
            } else {
                summaryOutcome = withContext(Dispatchers.IO) {
                    TextSummaryRunner(
                        llm = client,
                        model = access.model,
                        modelLabel = modelLabel,
                        channelLabel = channelLabel,
                        kv = FileDatasetStore(File(app.filesDir, "agent/kv")),
                    ).run(
                        TextSummaryRequest(
                            datasetId = datasetId,
                            datasetName = stored.entry.name,
                            importedAt = stored.entry.importedAt,
                            prose = prose,
                            kind = kind,
                            /* 本机 1.7B 在 CoD 指令下思维泄漏（真机 ed1517dc 读数）：本机通道关 CoD。 */
                            skipCod = plan.channel == Channel.LOCAL,
                            cancel = { textSummaryCanceled },
                            onStage = { stage ->
                                RunTraceStore.stage(stage)
                                stateFlow.update { it.copy(textSummaryStage = stage) }
                            },
                        ),
                    )
                }
            }
        } catch (e: CancellationException) {
            WorkflowErrors.report(
                workflow = if (kind == TextReportKind.CHAPTER_REVIEW) "TEXT_REVIEW" else "TEXT_SUMMARY",
                stage = "run",
                cause = e,
                userMessage = "已停止：这一轮的结果没有落地成报告。",
                correlationId = datasetId,
            )
            AppRuntimeLog.log("text_summary_cancelled", fields = mapOf("datasetId" to datasetId), error = e)
            host.failModelAction(modelAction, e)
            stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = "已停止：这一轮的结果没有落地成报告。") }
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = if (kind == TextReportKind.CHAPTER_REVIEW) "TEXT_REVIEW" else "TEXT_SUMMARY",
                stage = "run",
                cause = e,
                userMessage = "这一轮模型调用没成功：${e.message ?: e.javaClass.simpleName}；数据没动，可以再跑一次。",
                correlationId = datasetId,
                fields = mapOf("kind" to kind.id),
            )
            AppRuntimeLog.log("text_summary_failed", level = "ERROR", fields = mapOf("datasetId" to datasetId), error = e)
            host.failModelAction(modelAction, e)
            if (kind == TextReportKind.CHAPTER_REVIEW) {
                reviewOutcome = TextReviewOutcome.Failed(failure.userMessage, e)
            } else {
                summaryOutcome = TextSummaryOutcome.Failed(failure.userMessage, e)
            }
        } finally {
            textTrace = RunTraceStore.snapshot()
            RunTraceStore.end()
            host.activeClients.clear(ActiveClients.Slot.TEXT_SUMMARY, client as? CancellableLlmClient)
            stateFlow.update { it.copy(textSummaryStage = "") }
            AnalysisForegroundLease.end(app)
            AppRuntimeLog.log(
                "text_summary_finished",
                fields = mapOf(
                    "datasetId" to datasetId,
                    "kind" to kind.id,
                    "elapsedMs" to System.currentTimeMillis() - summaryStartedAt,
                    "cancelled" to textSummaryCanceled,
                ),
            )
        }
        val textReasoning = textTrace.takeIf { it.calls.isNotEmpty() }?.reasoningText().orEmpty()
        val ro = reviewOutcome
        if (ro != null) {
            when (ro) {
                is TextReviewOutcome.Reviewed -> {
                    val base = ro.review
                    val review = if (textReasoning.isBlank()) base else base.copy(
                        diagnostics = listOf(base.diagnostics, textReasoning).filter { it.isNotBlank() }.joinToString("\n\n"),
                    )
                    val generatedIso = Instant.ofEpochMilli(review.generatedAt).truncatedTo(ChronoUnit.MILLIS).toString()
                    val markdown = review.archiveMarkdown()
                    val entry = ArchivedReport(
                        id = "review|$datasetId|$generatedIso|${review.generatedAt}",
                        savedAt = review.generatedAt,
                        title = "${review.datasetName} · 章节综述（模型）",
                        subtitle = "${review.channelLabel} · ${review.model} · $generatedIso",
                        markdown = markdown,
                        datasetId = datasetId,
                        generatedAt = generatedIso,
                    )
                    host.rememberArchive(entry)
                    host.completeModelAction(modelAction, actionSha("${entry.id}:$markdown"))
                    stateFlow.update {
                        it.copy(
                            textSummaryRunning = false, textChapterReview = review,
                            textSummaryReport = null, textSummaryError = null,
                        )
                    }
                    TaskCheckpoints.complete(taskId, metadata = mapOf("datasetId" to datasetId, "kind" to kind.id))
                }
                is TextReviewOutcome.Cancelled -> {
                    host.failModelAction(modelAction, IllegalStateException("CANCELLED"))
                    stateFlow.update {
                        it.copy(textSummaryRunning = false, textSummaryError = "已停止：这一轮的结果没有落地成报告。")
                    }
                    TaskCheckpoints.cancel(taskId, "run", "用户停止总结")
                }
                is TextReviewOutcome.Failed -> {
                    val failure = WorkflowErrors.report(
                        workflow = "TEXT_REVIEW",
                        stage = "runner",
                        cause = ro.cause,
                        userMessage = ro.reason,
                        correlationId = datasetId,
                    )
                    host.failModelAction(modelAction, IllegalStateException("TEXT_REVIEW_FAILED"))
                    stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = failure.userMessage) }
                }
            }
            return@launch
        }
        val so = summaryOutcome ?: return@launch
        when (so) {
            is TextSummaryOutcome.Summarized -> {
                val baseReport = so.report
                val report = if (textReasoning.isBlank()) baseReport else baseReport.copy(
                    diagnostics = listOf(baseReport.diagnostics, textReasoning).filter { it.isNotBlank() }.joinToString("\n\n"),
                )
                val generatedIso = Instant.ofEpochMilli(report.generatedAt).truncatedTo(ChronoUnit.MILLIS).toString()
                val markdown = report.markdown()
                val entry = ArchivedReport(
                    id = "text|$datasetId|$generatedIso|${report.generatedAt}",
                    savedAt = report.generatedAt,
                    title = "${report.datasetName} · ${report.kind.label}（模型总结）",
                    subtitle = "${report.channelLabel} · ${report.model} · $generatedIso",
                    markdown = markdown,
                    datasetId = datasetId,
                    generatedAt = generatedIso,
                )
                host.rememberArchive(entry)
                host.completeModelAction(modelAction, actionSha("${entry.id}:$markdown"))
                stateFlow.update {
                    it.copy(
                        textSummaryRunning = false, textSummaryReport = report,
                        textChapterReview = null, textSummaryError = null,
                    )
                }
                TaskCheckpoints.complete(taskId, metadata = mapOf("datasetId" to datasetId, "kind" to kind.id))
            }
            is TextSummaryOutcome.Cancelled -> {
                host.failModelAction(modelAction, IllegalStateException("CANCELLED"))
                stateFlow.update {
                    it.copy(textSummaryRunning = false, textSummaryError = "已停止：这一轮的结果没有落地成报告。")
                }
                TaskCheckpoints.cancel(taskId, "run", "用户停止总结")
            }
            is TextSummaryOutcome.Failed -> {
                val failure = WorkflowErrors.report(
                    workflow = "TEXT_SUMMARY",
                    stage = "runner",
                    cause = so.cause,
                    userMessage = so.reason,
                    correlationId = datasetId,
                )
                host.failModelAction(modelAction, IllegalStateException("TEXT_SUMMARY_FAILED"))
                stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = failure.userMessage) }
            }
        }
    }
}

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
fun runTextFollowup(datasetId: String, question: String) {
    if (stateFlow.value.textFollowupRunning) return
    val q = question.trim()
    if (q.isEmpty()) {
        val failure = WorkflowErrors.report(
            workflow = "TEXT_FOLLOWUP",
            stage = "validate",
            cause = null,
            userMessage = "追问得写点什么。",
            correlationId = datasetId,
            code = "EMPTY_QUESTION",
            nextStep = "在追问输入框里写下问题后再发送。",
        )
        stateFlow.update { it.copy(textFollowupError = failure.userMessage) }
        return
    }
    scope.launch {
        textFollowupCanceled = false
        stateFlow.update { it.copy(textFollowupRunning = true, textFollowupError = null) }
        var loadError: String? = null
        val stored = withContext(Dispatchers.IO) {
            try {
                host.sandbox.storedRecord(datasetId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                loadError = WorkflowErrors.report(
                    workflow = "TEXT_FOLLOWUP",
                    stage = "load_material",
                    cause = e,
                    userMessage = "读取正文记录失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = datasetId,
                ).userMessage
                null
            }
        }
        if (loadError != null) {
            stateFlow.update { it.copy(textFollowupRunning = false, textFollowupError = loadError) }
            return@launch
        }
        val prose = stored?.prose
        if (stored == null || prose == null) {
            val failure = WorkflowErrors.report(
                workflow = "TEXT_FOLLOWUP",
                stage = "load_material",
                cause = null,
                userMessage = "这条记录没有正文（它是表格记录，或原件已被删除），没有可追问的材料。",
                correlationId = datasetId,
                code = "NO_PROSE",
                nextStep = "选择一条正文记录后再试。",
            )
            stateFlow.update {
                it.copy(textFollowupRunning = false, textFollowupError = failure.userMessage)
            }
            return@launch
        }
        val access = host.accessSnapshot()
        val readiness = host.readinessOf(access)
        val plan = ModelChannels.plan(access.chosen, readiness)
        if (plan !is ChannelPlan.Classic) {
            val why = when (plan) {
                is ChannelPlan.Deterministic -> plan.reason ?: "还没在设置页选模型通道"
                is ChannelPlan.FactNarration -> "AMOO 屏幕通道承接不了文本追问"
                is ChannelPlan.Classic -> ""
            }
            val failure = WorkflowErrors.report(
                workflow = "TEXT_FOLLOWUP",
                stage = "plan_channel",
                cause = null,
                userMessage = "这一轮没有可用的模型通道：$why。文本追问需要真模型（本机 / Studio / API Key 之一），不拿不使用 AI 模型冒充。",
                correlationId = datasetId,
                code = "NO_MODEL_CHANNEL",
                nextStep = "在设置页配置并选中一个就绪的模型通道后再试。",
            )
            stateFlow.update {
                it.copy(
                    textFollowupRunning = false,
                    textFollowupError = failure.userMessage,
                )
            }
            return@launch
        }
        val followupTaskId = "TEXT_FOLLOWUP:$datasetId:${Integer.toHexString(q.hashCode())}"
        TaskCheckpoints.begin(
            taskId = followupTaskId,
            workflow = "TEXT_FOLLOWUP",
            correlationId = datasetId,
            stage = "run",
            metadata = mapOf("datasetId" to datasetId, "question" to q, "channel" to plan.channel.slug),
        )
        val modelAction = host.beginModelAction(datasetId)
        if (modelAction == null) {
            val failure = WorkflowErrors.report(
                workflow = "TEXT_FOLLOWUP",
                stage = "preflight",
                cause = null,
                userMessage = "模型动作没有通过执行前重验（盘上可能有未确认的动作）。若是应用被杀后的残留，重启应用会自动收口这一条；仍持续出现请从设置页导出诊断包排查。",
                correlationId = datasetId,
                code = "PREFLIGHT_DENIED",
                nextStep = "重启应用收口残留动作，或导出诊断包排查。",
            )
            stateFlow.update {
                it.copy(
                    textFollowupRunning = false,
                    textFollowupError = failure.userMessage,
                )
            }
            return@launch
        }
        val client = host.clientForRun(plan, access)
        val modelLabel = when (plan.channel) {
            Channel.LOCAL -> LocalModelStore.spec(app)?.id ?: "local"
            Channel.STUDIO -> access.model.ifBlank { "auto" }
            else -> access.model.ifBlank { "default" }
        }
        val app = app
        zcx.datainsight.platform.agent.RunCallCounter.reset()
        val startedAt = System.currentTimeMillis()
        AppRuntimeLog.log("text_followup_started", fields = mapOf("datasetId" to datasetId, "channel" to plan.channel.slug))
        AnalysisForegroundLease.begin(app, "正在追问 · ${stored.entry.name}")
        RunTraceStore.begin("text-followup-$datasetId")
        var followupTrace = RunTrace()
        val outcome = try {
            host.activeClients.register(ActiveClients.Slot.TEXT_FOLLOWUP, client as? CancellableLlmClient)
            withContext(Dispatchers.IO) {
                val host = AgentHost(File(app.filesDir, "agent"), client)
                try {
                    TextFollowupRunner(
                        host = TextFollowupHost { dataset, history, questionText, cancel ->
                            host.followup(
                                AgentFollowupRequest(
                                    dataset = dataset,
                                    history = history,
                                    question = questionText,
                                    model = access.model,
                                    cancelSignal = cancel,
                                ),
                            )
                        },
                        channelLabel = TextSummaryRunner.channelLabelOf(plan.channel),
                        modelLabel = modelLabel,
                    ).ask(
                        TextFollowupRequest(
                            datasetId = datasetId,
                            datasetName = stored.entry.name,
                            importedAt = stored.entry.importedAt,
                            prose = prose,
                            question = q,
                            cancel = { textFollowupCanceled },
                        ),
                    )
                } finally {
                    host.close()
                }
            }
        } catch (e: CancellationException) {
            WorkflowErrors.report(
                workflow = "TEXT_FOLLOWUP",
                stage = "run",
                cause = e,
                userMessage = "已停止：这一次追问的回答没有落地。",
                correlationId = datasetId,
            )
            AppRuntimeLog.log("text_followup_cancelled", fields = mapOf("datasetId" to datasetId), error = e)
            host.failModelAction(modelAction, e)
            stateFlow.update { it.copy(textFollowupRunning = false, textFollowupError = "已停止：这一次追问的回答没有落地。") }
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "TEXT_FOLLOWUP",
                stage = "run",
                cause = e,
                userMessage = "这一轮模型调用没成功：${e.message ?: e.javaClass.simpleName}；数据没动，可以再问一次。",
                correlationId = datasetId,
            )
            AppRuntimeLog.log("text_followup_failed", level = "ERROR", fields = mapOf("datasetId" to datasetId), error = e)
            host.failModelAction(modelAction, e)
            TextFollowupOutcome.Failed(failure.userMessage, e)
        } finally {
            followupTrace = RunTraceStore.snapshot()
            RunTraceStore.end()
            host.activeClients.clear(ActiveClients.Slot.TEXT_FOLLOWUP, client as? CancellableLlmClient)
            AnalysisForegroundLease.end(app)
            AppRuntimeLog.log(
                "text_followup_finished",
                fields = mapOf(
                    "datasetId" to datasetId,
                    "elapsedMs" to System.currentTimeMillis() - startedAt,
                    "cancelled" to textFollowupCanceled,
                ),
            )
        }
        when (outcome) {
            is TextFollowupOutcome.Answered -> {
                val usage = host.usageWindowLine(startedAt, label = "文本追问")
                val diagnostics = followupTrace.takeIf { it.calls.isNotEmpty() }?.reasoningText().orEmpty()
                stateFlow.update {
                    it.copy(
                        textFollowupRunning = false,
                        textFollowupTurns = it.textFollowupTurns +
                            TextFollowupTurn(q, outcome.result.content, outcome.materialLine, usage, diagnostics),
                        textFollowupError = null,
                    )
                }
                host.completeModelAction(modelAction, actionSha("followup-text:$datasetId:${outcome.result.content}"))
                TaskCheckpoints.complete(followupTaskId, metadata = mapOf("datasetId" to datasetId))
            }
            is TextFollowupOutcome.Cancelled -> {
                host.failModelAction(modelAction, IllegalStateException("CANCELLED"))
                stateFlow.update {
                    it.copy(textFollowupRunning = false, textFollowupError = "已停止：这一次追问的回答没有落地。")
                }
                TaskCheckpoints.cancel(followupTaskId, "run", "用户停止追问")
            }
            is TextFollowupOutcome.Failed -> {
                val failure = WorkflowErrors.report(
                    workflow = "TEXT_FOLLOWUP",
                    stage = "runner",
                    cause = outcome.cause,
                    userMessage = outcome.reason,
                    correlationId = datasetId,
                )
                host.failModelAction(modelAction, IllegalStateException("TEXT_FOLLOWUP_FAILED"))
                stateFlow.update { it.copy(textFollowupRunning = false, textFollowupError = failure.userMessage) }
            }
        }
    }
}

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
