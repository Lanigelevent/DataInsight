package zcx.datainsight.presentation.text

import android.app.Application
import com.stragent.core.ports.LlmClient
import java.io.File
import java.time.Instant
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.AnalysisForegroundLease
import zcx.datainsight.AppUiState
import zcx.datainsight.actionSha
import zcx.datainsight.copy
import zcx.datainsight.platform.AppRuntimeLog
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.LocalModelStore
import zcx.datainsight.platform.TaskCheckpoints
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.agent.AgentFollowupRequest
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.CancellableLlmClient
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.FileDatasetStore
import zcx.datainsight.platform.agent.ModelChannels
import zcx.datainsight.platform.agent.RunCallCounter
import zcx.datainsight.platform.agent.RunTrace
import zcx.datainsight.platform.agent.RunTraceStore
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.dataset.StoredDataset
import zcx.datainsight.platform.text.ReviewReportHost
import zcx.datainsight.platform.text.TextFollowupHost
import zcx.datainsight.platform.text.TextFollowupOutcome
import zcx.datainsight.platform.text.TextFollowupRequest
import zcx.datainsight.platform.text.TextFollowupRunner
import zcx.datainsight.platform.text.TextFollowupTurn
import zcx.datainsight.platform.text.TextReportKind
import zcx.datainsight.platform.text.TextReviewOutcome
import zcx.datainsight.platform.text.TextReviewRequest
import zcx.datainsight.platform.text.TextReviewRunner
import zcx.datainsight.platform.text.TextSummaryOutcome
import zcx.datainsight.platform.text.TextSummaryRequest
import zcx.datainsight.platform.text.TextSummaryRunner
import zcx.datainsight.presentation.access.AccessSnapshot

private data class SummarySetup(
    val access: AccessSnapshot,
    val plan: ChannelPlan.Classic,
    val kind: TextReportKind,
    val workflow: String,
)

private data class SummaryCall(
    val datasetId: String,
    val stored: StoredDataset,
    val prose: String,
    val setup: SummarySetup,
    val taskId: String,
    val modelAction: ActionExecutionStart.Approved,
    val client: LlmClient,
    val modelLabel: String,
    val channelLabel: String,
)

private data class SummaryOutcomes(
    val review: TextReviewOutcome?,
    val summary: TextSummaryOutcome?,
    val trace: RunTrace,
)

private data class FollowupRunResult(
    val outcome: TextFollowupOutcome,
    val trace: RunTrace,
)

private data class FollowupCall(
    val datasetId: String,
    val question: String,
    val stored: StoredDataset,
    val prose: String,
    val access: AccessSnapshot,
    val plan: ChannelPlan.Classic,
    val taskId: String,
    val modelAction: ActionExecutionStart.Approved,
    val client: LlmClient,
    val modelLabel: String,
    val startedAt: Long,
)

private fun textModelLabel(c: TextController, plan: ChannelPlan.Classic, access: AccessSnapshot): String =
    when (plan.channel) {
        Channel.LOCAL -> LocalModelStore.spec(c.app)?.id ?: "local"
        Channel.STUDIO -> access.model.ifBlank { "auto" }
        else -> access.model.ifBlank { "default" }
    }

private suspend fun loadSummaryProse(c: TextController, datasetId: String): Pair<StoredDataset, String>? {
    var loadError: String? = null
    val stored = withContext(Dispatchers.IO) {
        try {
            c.host.sandbox.storedRecord(datasetId)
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
        c.stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = loadError) }
        return null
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
        c.stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = failure.userMessage) }
        return null
    }
    return stored to prose
}

private suspend fun resolveSummarySetup(c: TextController, datasetId: String): SummarySetup? {
    val access = c.host.accessSnapshot()
    val readiness = c.host.readinessOf(access)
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
        c.stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = failure.userMessage) }
        return null
    }
    val kind = TextReportKind.byId(c.stateFlow.value.textSummaryKind) ?: TextReportKind.SUMMARY
    val workflow = if (kind == TextReportKind.CHAPTER_REVIEW) "TEXT_REVIEW" else "TEXT_SUMMARY"
    return SummarySetup(access, plan, kind, workflow)
}

private suspend fun beginSummaryModelAction(c: TextController, datasetId: String): ActionExecutionStart.Approved? {
    val modelAction = c.host.beginModelAction(datasetId)
    if (modelAction != null) return modelAction
    val failure = WorkflowErrors.report(
        workflow = "TEXT_SUMMARY",
        stage = "preflight",
        cause = null,
        userMessage = "模型动作没有通过执行前重验（盘上可能有未确认的动作）。若是应用被杀后的残留，重启应用会自动收口这一条；仍持续出现请从设置页导出诊断包排查。",
        correlationId = datasetId,
        code = "PREFLIGHT_DENIED",
        nextStep = "重启应用收口残留动作，或导出诊断包排查。",
    )
    c.stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = failure.userMessage) }
    return null
}

internal fun runTextSummaryImpl(c: TextController, datasetId: String) {
    val app = c.app
    if (c.stateFlow.value.textSummaryRunning) return
    c.scope.launch {
        c.textSummaryCanceled = false
        c.stateFlow.update {
            it.copy(
                textSummaryRunning = true, textSummaryStage = "", textSummaryError = null,
                textSummaryReport = null, textChapterReview = null,
            )
        }
        val loaded = loadSummaryProse(c, datasetId) ?: return@launch
        val setup = resolveSummarySetup(c, datasetId) ?: return@launch
        val taskId = "${setup.workflow}:$datasetId:${setup.kind.id}"
        TaskCheckpoints.begin(
            taskId = taskId,
            workflow = setup.workflow,
            correlationId = datasetId,
            stage = "run",
            metadata = mapOf("datasetId" to datasetId, "kind" to setup.kind.id, "channel" to setup.plan.channel.slug),
        )
        val modelAction = beginSummaryModelAction(c, datasetId) ?: return@launch
        val call = SummaryCall(
            datasetId = datasetId,
            stored = loaded.first,
            prose = loaded.second,
            setup = setup,
            taskId = taskId,
            modelAction = modelAction,
            client = c.host.clientForRun(setup.plan, setup.access),
            modelLabel = textModelLabel(c, setup.plan, setup.access),
            channelLabel = TextSummaryRunner.channelLabelOf(setup.plan.channel),
        )
        val outcomes = runSummaryCall(c, app, call)
        finishSummaryOutcomes(c, call, outcomes)
    }
}

private suspend fun runSummaryCall(c: TextController, app: Application, call: SummaryCall): SummaryOutcomes {
    var reviewOutcome: TextReviewOutcome? = null
    var summaryOutcome: TextSummaryOutcome? = null
    val summaryStartedAt = System.currentTimeMillis()
    AppRuntimeLog.log(
        "text_summary_started",
        fields = mapOf("datasetId" to call.datasetId, "kind" to call.setup.kind.id, "channel" to call.setup.plan.channel.slug),
    )
    AnalysisForegroundLease.begin(app, "正在总结 · ${call.stored.entry.name}")
    RunTraceStore.begin("text-${call.setup.kind.id}-${call.datasetId}")
    var textTrace = RunTrace()
    try {
        c.host.activeClients.register(ActiveClients.Slot.TEXT_SUMMARY, call.client as? CancellableLlmClient)
        if (call.setup.kind == TextReportKind.CHAPTER_REVIEW) {
            reviewOutcome = executeReviewCall(c, app, call)
        } else {
            summaryOutcome = executeSummaryCall(c, app, call)
        }
    } catch (e: CancellationException) {
        onSummaryCancelled(c, call, e)
        throw e
    } catch (e: Exception) {
        val failed = onSummaryFailed(c, call, e)
        reviewOutcome = failed.first ?: reviewOutcome
        summaryOutcome = failed.second ?: summaryOutcome
    } finally {
        textTrace = RunTraceStore.snapshot()
        RunTraceStore.end()
        c.host.activeClients.clear(ActiveClients.Slot.TEXT_SUMMARY, call.client as? CancellableLlmClient)
        c.stateFlow.update { it.copy(textSummaryStage = "") }
        AnalysisForegroundLease.end(app)
        AppRuntimeLog.log(
            "text_summary_finished",
            fields = mapOf(
                "datasetId" to call.datasetId,
                "kind" to call.setup.kind.id,
                "elapsedMs" to System.currentTimeMillis() - summaryStartedAt,
                "cancelled" to c.textSummaryCanceled,
            ),
        )
    }
    return SummaryOutcomes(reviewOutcome, summaryOutcome, textTrace)
}

private suspend fun executeReviewCall(c: TextController, app: Application, call: SummaryCall): TextReviewOutcome =
    withContext(Dispatchers.IO) {
        val host = AgentHost(
            File(app.filesDir, "agent"),
            call.client,
            onProgress = { phase, progress ->
                RunTraceStore.stage(phase, progress?.done ?: 0, progress?.total ?: 0, progress?.title.orEmpty())
                c.stateFlow.update {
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
                    host.report(dataset, emptyMap(), cancelSignal = cancel, localBrief = call.setup.plan.channel == Channel.LOCAL)
                },
                channelLabel = call.channelLabel,
                modelLabel = call.modelLabel,
            ).run(
                TextReviewRequest(
                    datasetId = call.datasetId,
                    datasetName = call.stored.entry.name,
                    importedAt = call.stored.entry.importedAt,
                    prose = call.prose,
                    tableCsv = call.stored.rawCSV.takeIf { it.isNotBlank() },
                    cancel = { c.textSummaryCanceled },
                ),
            )
        } finally {
            host.close()
        }
    }

private suspend fun executeSummaryCall(c: TextController, app: Application, call: SummaryCall): TextSummaryOutcome =
    withContext(Dispatchers.IO) {
        TextSummaryRunner(
            llm = call.client,
            model = call.setup.access.model,
            modelLabel = call.modelLabel,
            channelLabel = call.channelLabel,
            kv = FileDatasetStore(File(app.filesDir, "agent/kv")),
        ).run(
            TextSummaryRequest(
                datasetId = call.datasetId,
                datasetName = call.stored.entry.name,
                importedAt = call.stored.entry.importedAt,
                prose = call.prose,
                kind = call.setup.kind,
                skipCod = call.setup.plan.channel == Channel.LOCAL,
                cancel = { c.textSummaryCanceled },
                onStage = { stage ->
                    RunTraceStore.stage(stage)
                    c.stateFlow.update { it.copy(textSummaryStage = stage) }
                },
            ),
        )
    }

private suspend fun onSummaryCancelled(c: TextController, call: SummaryCall, e: CancellationException) {
    WorkflowErrors.report(
        workflow = if (call.setup.kind == TextReportKind.CHAPTER_REVIEW) "TEXT_REVIEW" else "TEXT_SUMMARY",
        stage = "run",
        cause = e,
        userMessage = "已停止：这一轮的结果没有落地成报告。",
        correlationId = call.datasetId,
    )
    AppRuntimeLog.log("text_summary_cancelled", fields = mapOf("datasetId" to call.datasetId), error = e)
    c.host.failModelAction(call.modelAction, e)
    c.stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = "已停止：这一轮的结果没有落地成报告。") }
}

private suspend fun onSummaryFailed(
    c: TextController,
    call: SummaryCall,
    e: Exception,
): Pair<TextReviewOutcome?, TextSummaryOutcome?> {
    val failure = WorkflowErrors.report(
        workflow = if (call.setup.kind == TextReportKind.CHAPTER_REVIEW) "TEXT_REVIEW" else "TEXT_SUMMARY",
        stage = "run",
        cause = e,
        userMessage = "这一轮模型调用没成功：${e.message ?: e.javaClass.simpleName}；数据没动，可以再跑一次。",
        correlationId = call.datasetId,
        fields = mapOf("kind" to call.setup.kind.id),
    )
    AppRuntimeLog.log("text_summary_failed", level = "ERROR", fields = mapOf("datasetId" to call.datasetId), error = e)
    c.host.failModelAction(call.modelAction, e)
    return if (call.setup.kind == TextReportKind.CHAPTER_REVIEW) {
        TextReviewOutcome.Failed(failure.userMessage, e) to null
    } else {
        null to TextSummaryOutcome.Failed(failure.userMessage, e)
    }
}

private suspend fun finishSummaryOutcomes(c: TextController, call: SummaryCall, outcomes: SummaryOutcomes) {
    val textReasoning = outcomes.trace.takeIf { it.calls.isNotEmpty() }?.reasoningText().orEmpty()
    val ro = outcomes.review
    if (ro != null) {
        finishReviewOutcome(c, call, ro, textReasoning)
        return
    }
    val so = outcomes.summary ?: return
    finishSummaryOutcome(c, call, so, textReasoning)
}

private suspend fun finishReviewOutcome(
    c: TextController,
    call: SummaryCall,
    ro: TextReviewOutcome,
    textReasoning: String,
) {
    when (ro) {
        is TextReviewOutcome.Reviewed -> {
            val base = ro.review
            val review = if (textReasoning.isBlank()) base else base.copy(
                diagnostics = listOf(base.diagnostics, textReasoning).filter { it.isNotBlank() }.joinToString("\n\n"),
            )
            val generatedIso = Instant.ofEpochMilli(review.generatedAt).truncatedTo(ChronoUnit.MILLIS).toString()
            val markdown = review.archiveMarkdown()
            val entry = ArchivedReport(
                id = "review|${call.datasetId}|$generatedIso|${review.generatedAt}",
                savedAt = review.generatedAt,
                title = "${review.datasetName} · 章节综述（模型）",
                subtitle = "${review.channelLabel} · ${review.model} · $generatedIso",
                markdown = markdown,
                datasetId = call.datasetId,
                generatedAt = generatedIso,
            )
            c.host.rememberArchive(entry)
            c.host.completeModelAction(call.modelAction, actionSha("${entry.id}:$markdown"))
            c.stateFlow.update {
                it.copy(
                    textSummaryRunning = false, textChapterReview = review,
                    textSummaryReport = null, textSummaryError = null,
                )
            }
            TaskCheckpoints.complete(call.taskId, metadata = mapOf("datasetId" to call.datasetId, "kind" to call.setup.kind.id))
        }
        is TextReviewOutcome.Cancelled -> {
            c.host.failModelAction(call.modelAction, IllegalStateException("CANCELLED"))
            c.stateFlow.update {
                it.copy(textSummaryRunning = false, textSummaryError = "已停止：这一轮的结果没有落地成报告。")
            }
            TaskCheckpoints.cancel(call.taskId, "run", "用户停止总结")
        }
        is TextReviewOutcome.Failed -> {
            val failure = WorkflowErrors.report(
                workflow = "TEXT_REVIEW",
                stage = "runner",
                cause = ro.cause,
                userMessage = ro.reason,
                correlationId = call.datasetId,
            )
            c.host.failModelAction(call.modelAction, IllegalStateException("TEXT_REVIEW_FAILED"))
            c.stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = failure.userMessage) }
        }
    }
}

private suspend fun finishSummaryOutcome(
    c: TextController,
    call: SummaryCall,
    so: TextSummaryOutcome,
    textReasoning: String,
) {
    when (so) {
        is TextSummaryOutcome.Summarized -> {
            val baseReport = so.report
            val report = if (textReasoning.isBlank()) baseReport else baseReport.copy(
                diagnostics = listOf(baseReport.diagnostics, textReasoning).filter { it.isNotBlank() }.joinToString("\n\n"),
            )
            val generatedIso = Instant.ofEpochMilli(report.generatedAt).truncatedTo(ChronoUnit.MILLIS).toString()
            val markdown = report.markdown()
            val entry = ArchivedReport(
                id = "text|${call.datasetId}|$generatedIso|${report.generatedAt}",
                savedAt = report.generatedAt,
                title = "${report.datasetName} · ${report.kind.label}（模型总结）",
                subtitle = "${report.channelLabel} · ${report.model} · $generatedIso",
                markdown = markdown,
                datasetId = call.datasetId,
                generatedAt = generatedIso,
            )
            c.host.rememberArchive(entry)
            c.host.completeModelAction(call.modelAction, actionSha("${entry.id}:$markdown"))
            c.stateFlow.update {
                it.copy(
                    textSummaryRunning = false, textSummaryReport = report,
                    textChapterReview = null, textSummaryError = null,
                )
            }
            TaskCheckpoints.complete(call.taskId, metadata = mapOf("datasetId" to call.datasetId, "kind" to call.setup.kind.id))
        }
        is TextSummaryOutcome.Cancelled -> {
            c.host.failModelAction(call.modelAction, IllegalStateException("CANCELLED"))
            c.stateFlow.update {
                it.copy(textSummaryRunning = false, textSummaryError = "已停止：这一轮的结果没有落地成报告。")
            }
            TaskCheckpoints.cancel(call.taskId, "run", "用户停止总结")
        }
        is TextSummaryOutcome.Failed -> {
            val failure = WorkflowErrors.report(
                workflow = "TEXT_SUMMARY",
                stage = "runner",
                cause = so.cause,
                userMessage = so.reason,
                correlationId = call.datasetId,
            )
            c.host.failModelAction(call.modelAction, IllegalStateException("TEXT_SUMMARY_FAILED"))
            c.stateFlow.update { it.copy(textSummaryRunning = false, textSummaryError = failure.userMessage) }
        }
    }
}

private suspend fun loadFollowupProse(c: TextController, datasetId: String): Pair<StoredDataset, String>? {
    var loadError: String? = null
    val stored = withContext(Dispatchers.IO) {
        try {
            c.host.sandbox.storedRecord(datasetId)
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
        c.stateFlow.update { it.copy(textFollowupRunning = false, textFollowupError = loadError) }
        return null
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
        c.stateFlow.update { it.copy(textFollowupRunning = false, textFollowupError = failure.userMessage) }
        return null
    }
    return stored to prose
}

private suspend fun resolveFollowupPlan(c: TextController, datasetId: String): Pair<AccessSnapshot, ChannelPlan.Classic>? {
    val access = c.host.accessSnapshot()
    val readiness = c.host.readinessOf(access)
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
        c.stateFlow.update { it.copy(textFollowupRunning = false, textFollowupError = failure.userMessage) }
        return null
    }
    return access to plan
}

private suspend fun beginFollowupModelAction(c: TextController, datasetId: String): ActionExecutionStart.Approved? {
    val modelAction = c.host.beginModelAction(datasetId)
    if (modelAction != null) return modelAction
    val failure = WorkflowErrors.report(
        workflow = "TEXT_FOLLOWUP",
        stage = "preflight",
        cause = null,
        userMessage = "模型动作没有通过执行前重验（盘上可能有未确认的动作）。若是应用被杀后的残留，重启应用会自动收口这一条；仍持续出现请从设置页导出诊断包排查。",
        correlationId = datasetId,
        code = "PREFLIGHT_DENIED",
        nextStep = "重启应用收口残留动作，或导出诊断包排查。",
    )
    c.stateFlow.update { it.copy(textFollowupRunning = false, textFollowupError = failure.userMessage) }
    return null
}

internal fun runTextFollowupImpl(c: TextController, datasetId: String, question: String) {
    val app = c.app
    if (c.stateFlow.value.textFollowupRunning) return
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
        c.stateFlow.update { it.copy(textFollowupError = failure.userMessage) }
        return
    }
    c.scope.launch {
        c.textFollowupCanceled = false
        c.stateFlow.update { it.copy(textFollowupRunning = true, textFollowupError = null) }
        val loaded = loadFollowupProse(c, datasetId) ?: return@launch
        val resolved = resolveFollowupPlan(c, datasetId) ?: return@launch
        val (access, plan) = resolved
        val followupTaskId = "TEXT_FOLLOWUP:$datasetId:${Integer.toHexString(q.hashCode())}"
        TaskCheckpoints.begin(
            taskId = followupTaskId,
            workflow = "TEXT_FOLLOWUP",
            correlationId = datasetId,
            stage = "run",
            metadata = mapOf("datasetId" to datasetId, "question" to q, "channel" to plan.channel.slug),
        )
        val modelAction = beginFollowupModelAction(c, datasetId) ?: return@launch
        val call = FollowupCall(
            datasetId = datasetId,
            question = q,
            stored = loaded.first,
            prose = loaded.second,
            access = access,
            plan = plan,
            taskId = followupTaskId,
            modelAction = modelAction,
            client = c.host.clientForRun(plan, access),
            modelLabel = textModelLabel(c, plan, access),
            startedAt = System.currentTimeMillis(),
        )
        val result = runFollowupCall(c, app, call)
        finishFollowupOutcome(c, call, result)
    }
}

private suspend fun runFollowupCall(c: TextController, app: Application, call: FollowupCall): FollowupRunResult {
    RunCallCounter.reset()
    AppRuntimeLog.log("text_followup_started", fields = mapOf("datasetId" to call.datasetId, "channel" to call.plan.channel.slug))
    AnalysisForegroundLease.begin(app, "正在追问 · ${call.stored.entry.name}")
    RunTraceStore.begin("text-followup-${call.datasetId}")
    var followupTrace = RunTrace()
    val outcome = try {
        c.host.activeClients.register(ActiveClients.Slot.TEXT_FOLLOWUP, call.client as? CancellableLlmClient)
        withContext(Dispatchers.IO) {
            val host = AgentHost(File(app.filesDir, "agent"), call.client)
            try {
                TextFollowupRunner(
                    host = TextFollowupHost { dataset, history, questionText, cancel ->
                        host.followup(
                            AgentFollowupRequest(
                                dataset = dataset,
                                history = history,
                                question = questionText,
                                model = call.access.model,
                                cancelSignal = cancel,
                            ),
                        )
                    },
                    channelLabel = TextSummaryRunner.channelLabelOf(call.plan.channel),
                    modelLabel = call.modelLabel,
                ).ask(
                    TextFollowupRequest(
                        datasetId = call.datasetId,
                        datasetName = call.stored.entry.name,
                        importedAt = call.stored.entry.importedAt,
                        prose = call.prose,
                        question = call.question,
                        cancel = { c.textFollowupCanceled },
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
            correlationId = call.datasetId,
        )
        AppRuntimeLog.log("text_followup_cancelled", fields = mapOf("datasetId" to call.datasetId), error = e)
        c.host.failModelAction(call.modelAction, e)
        c.stateFlow.update { it.copy(textFollowupRunning = false, textFollowupError = "已停止：这一次追问的回答没有落地。") }
        throw e
    } catch (e: Exception) {
        val failure = WorkflowErrors.report(
            workflow = "TEXT_FOLLOWUP",
            stage = "run",
            cause = e,
            userMessage = "这一轮模型调用没成功：${e.message ?: e.javaClass.simpleName}；数据没动，可以再问一次。",
            correlationId = call.datasetId,
        )
        AppRuntimeLog.log("text_followup_failed", level = "ERROR", fields = mapOf("datasetId" to call.datasetId), error = e)
        c.host.failModelAction(call.modelAction, e)
        TextFollowupOutcome.Failed(failure.userMessage, e)
    } finally {
        followupTrace = RunTraceStore.snapshot()
        RunTraceStore.end()
        c.host.activeClients.clear(ActiveClients.Slot.TEXT_FOLLOWUP, call.client as? CancellableLlmClient)
        AnalysisForegroundLease.end(app)
        AppRuntimeLog.log(
            "text_followup_finished",
            fields = mapOf(
                "datasetId" to call.datasetId,
                "elapsedMs" to System.currentTimeMillis() - call.startedAt,
                "cancelled" to c.textFollowupCanceled,
            ),
        )
    }
    return FollowupRunResult(outcome, followupTrace)
}

private suspend fun finishFollowupOutcome(c: TextController, call: FollowupCall, result: FollowupRunResult) {
    val outcome = result.outcome
    when (outcome) {
        is TextFollowupOutcome.Answered -> {
            val usage = c.host.usageWindowLine(call.startedAt, label = "文本追问")
            val diagnostics = result.trace.takeIf { it.calls.isNotEmpty() }?.reasoningText().orEmpty()
            c.stateFlow.update {
                it.copy(
                    textFollowupRunning = false,
                    textFollowupTurns = it.textFollowupTurns +
                        TextFollowupTurn(call.question, outcome.result.content, outcome.materialLine, usage, diagnostics),
                    textFollowupError = null,
                )
            }
            c.host.completeModelAction(call.modelAction, actionSha("followup-text:${call.datasetId}:${outcome.result.content}"))
            TaskCheckpoints.complete(call.taskId, metadata = mapOf("datasetId" to call.datasetId))
        }
        is TextFollowupOutcome.Cancelled -> {
            c.host.failModelAction(call.modelAction, IllegalStateException("CANCELLED"))
            c.stateFlow.update {
                it.copy(textFollowupRunning = false, textFollowupError = "已停止：这一次追问的回答没有落地。")
            }
            TaskCheckpoints.cancel(call.taskId, "run", "用户停止追问")
        }
        is TextFollowupOutcome.Failed -> {
            val failure = WorkflowErrors.report(
                workflow = "TEXT_FOLLOWUP",
                stage = "runner",
                cause = outcome.cause,
                userMessage = outcome.reason,
                correlationId = call.datasetId,
            )
            c.host.failModelAction(call.modelAction, IllegalStateException("TEXT_FOLLOWUP_FAILED"))
            c.stateFlow.update { it.copy(textFollowupRunning = false, textFollowupError = failure.userMessage) }
        }
    }
}
