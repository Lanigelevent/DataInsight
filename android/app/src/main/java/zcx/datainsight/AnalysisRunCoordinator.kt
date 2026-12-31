package zcx.datainsight

import zcx.datainsight.presentation.access.AccessSnapshot

import com.stragent.core.ai.BodyDelta
import com.stragent.core.ai.ChapterProgress
import com.stragent.core.ai.ChatTurn
import com.stragent.core.dataset.Dataset
import com.stragent.core.ports.LlmClient
import java.io.File
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.platform.AppRuntimeLog
import zcx.datainsight.platform.TaskCheckpoints
import zcx.datainsight.platform.Telemetry
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.InProcessOutcome
import zcx.datainsight.platform.RunContext
import zcx.datainsight.platform.InProcessRequest
import zcx.datainsight.platform.RunIdentityCoordinator
import zcx.datainsight.platform.Settled
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.agent.AgentProgress
import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.agent.CancellableLlmClient
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.ChapterStream
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.agent.EgressConsent
import zcx.datainsight.platform.agent.EgressPolicy
import zcx.datainsight.platform.agent.EgressPreview
import zcx.datainsight.platform.context.ContextEnvelope
import zcx.datainsight.platform.agent.RunCallCounter
import zcx.datainsight.platform.agent.RunTrace
import zcx.datainsight.platform.agent.RunTraceStore
import zcx.datainsight.platform.Admission
import zcx.datainsight.platform.AgentAnswer
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.FollowupContext
import zcx.datainsight.platform.InProcessFollowup
import zcx.datainsight.platform.InProcessFollowupRequest
import zcx.datainsight.platform.RequestKind
import zcx.datainsight.platform.RequestTag
import zcx.datainsight.platform.agent.FollowupHistory
import zcx.datainsight.platform.agent.StreamingFollowupClient
import zcx.datainsight.platform.analysis.AnalysisRunCall
import zcx.datainsight.platform.analysis.AnalysisRunPort
import zcx.datainsight.platform.analysis.FollowupRunCall
import zcx.datainsight.platform.context.FollowupContextInput
import zcx.datainsight.platform.context.ProductionContextBuilder
import zcx.datainsight.platform.formatEngineTime

/** 进程内分析的状态机：轮次身份、通道、取消、发布；依赖面由 [Host] 提供。 */
internal class AnalysisRunCoordinator(internal val host: Host) {
    internal interface HostCore {
        val state: MutableStateFlow<AppUiState>
        val scope: CoroutineScope
        var inProcessCanceled: Boolean
        val runIdentity: RunIdentityCoordinator
        val activeClients: ActiveClients
        val analysisRunPort: AnalysisRunPort
        val reportPublisher: ReportPublisher
        val agentDir: File
    }

    internal interface HostModelA {
        fun beginForegroundRun(label: String) = Unit
        fun endForegroundRun() = Unit
        fun beginAnalysisRun()
        suspend fun createSession(datasetId: String, datasetName: String, goal: String): String?
        suspend fun loadAnalysisDataset(datasetId: String): Dataset?
        suspend fun contentDigest(datasetId: String): String?
        suspend fun accessSnapshot(): AccessSnapshot
        fun readinessOf(access: AccessSnapshot): ChannelReadiness
    }

    internal interface HostModelB {
        fun plan(access: AccessSnapshot): ChannelPlan
        suspend fun beginModelAction(datasetId: String): ActionExecutionStart.Approved?
        suspend fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable)
        suspend fun completeModelAction(start: ActionExecutionStart.Approved, sha: String)
        fun clientFor(plan: ChannelPlan, access: AccessSnapshot): LlmClient
        fun inProcessRequest(call: InProcessCall): InProcessRequest
        fun actionSha(text: String): String
        fun providerFailureText(plan: ChannelPlan, access: AccessSnapshot, reason: String): String
    }

    internal interface Host : HostCore, HostModelA, HostModelB {
        /** 外发同意闸：若该预览已同意返回 true；否则展示确认并挂起等待；拒绝/取消返回 false。 */
        suspend fun ensureEgressConsent(preview: EgressPreview): Boolean
        fun beginFollowupRun(text: String)
        suspend fun readSession(sessionId: String): JSONObject?
        suspend fun stopFollowupIfCancelled(tag: RequestTag): Boolean
        suspend fun recordFollowupMessages(sessionId: String?, question: String, answer: AgentAnswer)
        suspend fun verifyFollowupArchived(sessionId: String?, answer: String): String?
        fun usageWindowLine(startedAt: Long, label: String): String
    }

    fun runInProcessAnalysis(datasetId: String, snapshot: AppUiState, context: RunContext) {
        val summary = snapshot.datasets.firstOrNull { it.datasetId == datasetId }
        if (summary == null) {
            // 代号是在发起前领的：这一路没跑成就得当场交回，不然下一轮会被"还在跑"挡死。
            host.runIdentity.abandon(context.tag)
            val failure = WorkflowErrors.report(
                workflow = "ANALYSIS",
                stage = "prepare_dataset",
                cause = null,
                userMessage = "这份数据集不在清单里了——先重新选一份数据再跑。",
                correlationId = datasetId,
                code = "NOT_FOUND",
                nextStep = "重新选择一份数据后再开始分析。",
            )
            host.state.update { it.copy(agentError = failure.userMessage) }
            return
        }
        val taskId = "ANALYSIS:${context.tag.runId}"
        TaskCheckpoints.begin(
            taskId = taskId,
            workflow = "ANALYSIS",
            correlationId = datasetId,
            stage = "prepare",
            metadata = mapOf(
                "datasetId" to datasetId,
                "runId" to context.tag.runId.toString(),
                "agentId" to context.agentId,
                "reportMethod" to context.reportMethod,
            ),
        )
        host.scope.launch {
            /* 每轮开始：取消位复位 + 建一份正文流累积器。collector 定义在这一层而不是埋进
             * withContext 里面——detekt 的嵌套上限是 4 层，绕法不该靠抽一个没人用的函数。 */
            host.inProcessCanceled = false
            /* 两本账（T-MODEL-HEADER-SCOPE-2）：入口计数从这一轮起算。 */
            RunCallCounter.reset()
            host.state.update { it.copy(egressRedactionHits = 0) }
            val stream = ChapterStream()
            /* I-15（2026-12-29）：流式正文回写节流（50ms 一帧）——每个 token 都整对象 update 会全屏重组；
             * 结束时 publish/失败分支照旧清空或展示报告，最终内容仍以结果为准。 */
            val streamClock = LongArray(1)
            val onBody: (BodyDelta) -> Unit = { delta ->
                val text = stream.accept(delta)
                if (streamTick(streamClock)) host.state.update { it.copy(agentStreamText = text) }
            }
            val traceListener: (RunTrace) -> Unit = { trace ->
                host.state.update { state ->
                    val current = state.agentProgress
                    state.copy(
                        agentProgress = (current ?: AgentProgress(phase = "analyzing")).copy(trace = trace),
                    )
                }
            }
            val onProgress: (String, ChapterProgress?) -> Unit = { phase, progress ->
                RunTraceStore.stage(phase, progress?.done ?: 0, progress?.total ?: 0, progress?.title.orEmpty())
                host.state.update {
                    it.copy(
                        agentProgress = AgentProgress(
                            phase = phase,
                            done = progress?.done ?: 0,
                            total = progress?.total ?: 0,
                            title = progress?.title.orEmpty(),
                            trace = RunTraceStore.snapshot(),
                        ),
                    )
                }
            }
            host.beginAnalysisRun()
            val prepared = try {
                prepareAnalysis(host, datasetId, summary.name, snapshot, context)
            } catch (e: CancellationException) {
                host.runIdentity.abandon(context.tag)
                host.state.update { it.copy(agentRunning = false, agentProgress = null) }
                TaskCheckpoints.cancel(taskId, "prepare", "用户停止分析")
                throw e
            } catch (e: Exception) {
                host.runIdentity.abandon(context.tag)
                val failure = WorkflowErrors.report(
                    workflow = "ANALYSIS",
                    stage = "prepare",
                    cause = e,
                    userMessage = "分析准备失败：${e.message ?: e.javaClass.simpleName}；数据没动，可以再跑一次。",
                    correlationId = datasetId,
                    fields = mapOf("runId" to context.tag.runId),
                )
                host.state.update {
                    it.copy(
                        agentRunning = false,
                        agentError = failure.userMessage,
                        agentProgress = null,
                        agentStreamText = "",
                        agentStreamDamaged = false,
                    )
                }
                return@launch
            }
            if (prepared == null) return@launch
            val sessionId = prepared.sessionId
            val dataset = prepared.dataset
            val datasetDigest = prepared.datasetDigest
            val access = prepared.access
            val readiness = prepared.readiness
            val plan = prepared.plan
            val modelAction = prepared.modelAction
            val client = prepared.client
            val activeSlot = prepared.activeSlot
            val narration = prepared.narration
            val request = prepared.request
            val runStartedAt = System.currentTimeMillis()
            AppRuntimeLog.log(
                "analysis_started",
                fields = mapOf(
                    "runId" to context.tag.runId,
                    "datasetId" to datasetId,
                    "agentId" to context.agentId,
                    "reportMethod" to context.reportMethod,
                    "channel" to plan::class.simpleName,
                    "requestedEngine" to request.engineId.orEmpty(),
                    "materialKind" to when {
                        dataset.text != null && dataset.rows.isNotEmpty() -> "mixed"
                        dataset.text != null -> "prose"
                        else -> "table"
                    },
                    "industry" to request.ctx.brief["industry"].orEmpty(),
                    "reportType" to request.ctx.brief["reportType"].orEmpty(),
                    "depth" to request.ctx.brief["depth"].orEmpty(),
                ),
            )
            host.beginForegroundRun("正在分析 · ${summary.name}")
            RunTraceStore.begin(context.tag.runId.toString(), traceListener)
            TaskCheckpoints.stage(taskId, "run", title = summary.name)
            val outcome = try {
                withContext(Dispatchers.IO) {
                    host.analysisRunPort.run(
                        AnalysisRunCall(
                            agentDir = host.agentDir,
                            client = client,
                            dataset = dataset,
                            request = request,
                            onBody = onBody,
                            onProgress = onProgress,
                            narration = narration,
                        ),
                    )
                }
            } catch (e: CancellationException) {
                AppRuntimeLog.log(
                    "analysis_cancelled",
                    fields = mapOf(
                        "runId" to context.tag.runId,
                        "datasetId" to datasetId,
                        "elapsedMs" to System.currentTimeMillis() - runStartedAt,
                    ),
                    error = e,
                )
                TaskCheckpoints.cancel(taskId, "run", "用户停止分析")
                modelAction?.let { host.failModelAction(it, e) }
                throw e
            } catch (e: Exception) {
                /* 真客户端会抛（LlmTransportException 刻意不带 cause，也不含 Key）。
                 * 不接住的后果不是难看，是**卡住**：协程一崩 `agentRunning` 永远是真的，
                 * 这一路从此点不动——正是本仓反复立案的"界面成了静默挂起"那一形。
                 * 走 Unavailable 这一档：说得出失败、代号照常作废、下一次点击可用。 */
                val failure = WorkflowErrors.report(
                    workflow = "ANALYSIS",
                    stage = "run",
                    cause = e,
                    userMessage = "这一轮模型调用没成功：${e.message ?: e.javaClass.simpleName}；数据没动，可以再跑一次。",
                    correlationId = datasetId,
                    fields = mapOf(
                        "runId" to context.tag.runId,
                        "elapsedMs" to System.currentTimeMillis() - runStartedAt,
                    ),
                )
                InProcessOutcome.Unavailable(failure.userMessage).also {
                    AppRuntimeLog.log(
                        "analysis_failed",
                        level = "ERROR",
                        fields = mapOf(
                            "runId" to context.tag.runId,
                            "datasetId" to datasetId,
                            "elapsedMs" to System.currentTimeMillis() - runStartedAt,
                        ),
                        error = e,
                    )
                }
            } finally {
                // 只清自己登记的那一枚：若并发的新轮已替换了指针，不能把别人的连接掐掉。
                RunTraceStore.end()
                if (activeSlot != null) host.activeClients.clear(ActiveClients.Slot.ANALYSIS, activeSlot)
                host.state.update { it.copy(agentProgress = null) }
                host.endForegroundRun()
            }
            AppRuntimeLog.log(
                "analysis_finished",
                fields = mapOf(
                    "runId" to context.tag.runId,
                    "datasetId" to datasetId,
                    "outcome" to outcome::class.simpleName,
                    "elapsedMs" to System.currentTimeMillis() - runStartedAt,
                    "cancelled" to host.inProcessCanceled,
                ),
            )
            Telemetry.record(
                "analysis_finished",
                mapOf(
                    "outcome" to outcome::class.simpleName,
                    "elapsedMs" to System.currentTimeMillis() - runStartedAt,
                    "cancelled" to host.inProcessCanceled,
                ),
            )
            /* 按了「停止」就不许把这一轮演成"本轮成功"：确定性叙述是本机毫秒级算出来的，
             * 取消位在中途没人有机会读到，所以只能在落地这一格认——与 Node 那路 `cancelled`
             * 不写报告、只写"已停止"同一口径。 */
            if (host.inProcessCanceled) {
                TaskCheckpoints.cancel(taskId, "run", "用户停止分析")
                modelAction?.let { host.failModelAction(it, IllegalStateException("CANCELLED")) }
                host.runIdentity.settle(context.tag)
                host.state.update {
                    it.copy(
                        agentRunning = false,
                        agentStopped = "已停止：这一轮的结果没有落地成报告。",
                        agentStreamText = "",
                        agentStreamDamaged = false,
                    )
                }
                return@launch
            }
            /* 迟到的旧结果在这一行被拦下（EX-04 第 5 步，与 Node 那路同一判据）：不属于当前轮的
             * 一个字都不改，也不以"本轮成功"的身份进历史。 */
            if (host.runIdentity.settle(context.tag) !is Settled.Apply) {
                modelAction?.let { host.failModelAction(it, IllegalStateException("STALE_RESULT")) }
                return@launch
            }
            when (outcome) {
                is InProcessOutcome.Narrated -> {
                    val reportId = host.reportPublisher.publish(outcome.report, context.tag.runId, sessionId)
                    modelAction?.let { host.completeModelAction(it, host.actionSha("$reportId:${outcome.report.report}")) }
                }
                is InProcessOutcome.Modelled -> {
                    val reportId = host.reportPublisher.publish(outcome.report, context.tag.runId, sessionId)
                    modelAction?.let { host.completeModelAction(it, host.actionSha("$reportId:${outcome.report.report}")) }
                }
                is InProcessOutcome.Unavailable -> {
                    modelAction?.let { host.failModelAction(it, IllegalStateException(outcome.reason)) }
                    host.state.update {
                        it.copy(
                            agentRunning = false,
                            agentError = host.providerFailureText(plan, access, outcome.reason),
                            agentStreamText = "",
                            agentStreamDamaged = false,
                        )
                    }
                }
            }
            when (outcome) {
                is InProcessOutcome.Narrated, is InProcessOutcome.Modelled -> {
                    val reportError = host.state.value.agentError
                    if (reportError == null) {
                        TaskCheckpoints.complete(taskId, metadata = mapOf("runId" to context.tag.runId.toString()))
                    } else {
                        TaskCheckpoints.fail(taskId, "REPORT_PUBLISH_FAILED", true, reportError, "publish")
                    }
                }
                is InProcessOutcome.Unavailable -> {
                    TaskCheckpoints.fail(taskId, "UNAVAILABLE", true, outcome.reason, "run")
                }
            }
        }
    }

    fun runInProcessFollowup(report: AgentReport, text: String, snapshot: AppUiState) {
        val context = when (val admit = host.runIdentity.admit(RequestKind.Followup, report.datasetId)) {
            is Admission.Refuse -> {
                val failure = WorkflowErrors.report(
                    workflow = "FOLLOWUP",
                    stage = "admit",
                    cause = null,
                    userMessage = admit.reason,
                    correlationId = report.datasetId,
                    code = "BUSY",
                    retryable = true,
                    nextStep = "等待当前任务结束或重新选择后再试。",
                )
                host.state.update { it.copy(followupError = failure.userMessage) }
                return
            }
            is Admission.Start -> FollowupContext(
                tag = admit.tag,
                agentId = report.agentId,
                // 引擎侧概念，这一路用不上；留空串而不是编一个方法名（`params()` 在这一路不被调用）
                followupMethod = "",
                brief = report.brief,
                goal = report.goal,
                // 自动挑选的那一套不带：只沿用用户真正确认过的列角色（EX-07 第 6 步的同一理由）
                roles = if (report.rolesSource == "user") report.roles else emptyMap(),
                question = text,
                sessionId = snapshot.currentSessionId,
            )
        }
        val taskId = "FOLLOWUP:${context.tag.runId}"
        TaskCheckpoints.begin(
            taskId = taskId,
            workflow = "FOLLOWUP",
            correlationId = report.datasetId,
            stage = "prepare",
            metadata = mapOf(
                "datasetId" to report.datasetId,
                "runId" to context.tag.runId.toString(),
                "question" to text,
            ),
        )
        /* 取消位是分析与追问共用的：上一轮按过「停止」后会留着 true，
         * 追问新开一轮必须在这里复位，否则这一轮会被误判成「用户已停止」而丢掉回答。 */
        host.inProcessCanceled = false
        host.scope.launch {
            host.beginFollowupRun(text)
            /* 两本账（T-MODEL-HEADER-SCOPE-2）：追问是一个独立回合，从这一格起算入口计数与窗。 */
            RunCallCounter.reset()
            val followupStartedAt = System.currentTimeMillis()
            val prepared = try {
                prepareFollowup(host, report, text, snapshot, context)
            } catch (e: CancellationException) {
                host.runIdentity.abandon(context.tag)
                host.state.update { it.copy(followupRunning = false, followupStreamText = "") }
                TaskCheckpoints.cancel(taskId, "prepare", "用户停止追问")
                throw e
            } catch (e: Exception) {
                host.runIdentity.abandon(context.tag)
                val failure = WorkflowErrors.report(
                    workflow = "FOLLOWUP",
                    stage = "prepare",
                    cause = e,
                    userMessage = "追问准备失败：${e.message ?: e.javaClass.simpleName}；数据没动，可以再问一次。",
                    correlationId = report.datasetId,
                    fields = mapOf("runId" to context.tag.runId),
                )
                host.state.update {
                    it.copy(
                        followupRunning = false,
                        followupStreamText = "",
                        followupError = failure.userMessage,
                    )
                }
                return@launch
            }
            if (prepared == null) return@launch
            val access = prepared.access
            val plan = prepared.plan
            val modelAction = prepared.modelAction
            val followupLlm = prepared.followupLlm
            val request = prepared.request
            val dataset = prepared.dataset
            val followupStarted = System.currentTimeMillis()
            AppRuntimeLog.log(
                "followup_started",
                fields = mapOf("datasetId" to report.datasetId, "channel" to plan::class.simpleName),
            )
            host.beginForegroundRun("正在追问 · ${report.datasetName}")
            RunTraceStore.begin("followup-${context.tag.runId}")
            TaskCheckpoints.stage(taskId, "run", title = report.datasetName)
            var followupTrace = RunTrace()
            val outcome = try {
                withContext(Dispatchers.IO) {
                    host.analysisRunPort.followup(
                        FollowupRunCall(
                            agentDir = host.agentDir,
                            client = followupLlm,
                            dataset = dataset,
                            request = request,
                        ),
                    )
                }
            } catch (e: CancellationException) {
                WorkflowErrors.report(
                    workflow = "FOLLOWUP",
                    stage = "run",
                    cause = e,
                    userMessage = "追问已停止：这次追问的结果没有落地成回答。",
                    correlationId = report.datasetId,
                    fields = mapOf("elapsedMs" to System.currentTimeMillis() - followupStarted),
                )
                AppRuntimeLog.log(
                    "followup_cancelled",
                    fields = mapOf("datasetId" to report.datasetId, "elapsedMs" to System.currentTimeMillis() - followupStarted),
                    error = e,
                )
                host.state.update {
                    it.copy(
                        followupRunning = false,
                        followupStreamText = "",
                        agentStopped = "已停止：这次追问的结果没有落地成回答。",
                    )
                }
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "FOLLOWUP",
                    stage = "run",
                    cause = e,
                    userMessage = "这一轮追问没成功：${e.message ?: e.javaClass.simpleName}；数据没动，可以再问一次。",
                    correlationId = report.datasetId,
                    fields = mapOf("elapsedMs" to System.currentTimeMillis() - followupStarted),
                )
                AppRuntimeLog.log(
                    "followup_failed",
                    level = "ERROR",
                    fields = mapOf("datasetId" to report.datasetId, "elapsedMs" to System.currentTimeMillis() - followupStarted),
                    error = e,
                )
                InProcessFollowup.Unavailable(failure.userMessage)
            } finally {
                followupTrace = RunTraceStore.snapshot()
                RunTraceStore.end()
                if (prepared.activeSlot != null) host.activeClients.clear(ActiveClients.Slot.FOLLOWUP, prepared.activeSlot)
                host.endForegroundRun()
            }
            AppRuntimeLog.log(
                "followup_finished",
                fields = mapOf(
                    "datasetId" to report.datasetId,
                    "outcome" to outcome::class.simpleName,
                    "elapsedMs" to System.currentTimeMillis() - followupStarted,
                ),
            )
            Telemetry.record(
                "followup_finished",
                mapOf(
                    "outcome" to outcome::class.simpleName,
                    "elapsedMs" to System.currentTimeMillis() - followupStarted,
                ),
            )
            if (host.stopFollowupIfCancelled(context.tag)) {
                TaskCheckpoints.cancel(taskId, "run", "用户停止追问")
                modelAction?.let { host.failModelAction(it, IllegalStateException("CANCELLED")) }
                return@launch
            }
            if (host.runIdentity.settle(context.tag) !is Settled.Apply) {
                modelAction?.let { host.failModelAction(it, IllegalStateException("STALE_RESULT")) }
                return@launch
            }
            when (outcome) {
                is InProcessFollowup.Answered -> {
                    val answer = AgentAnswer(
                        agentId = report.agentId,
                        agentName = report.agentName,
                        datasetId = report.datasetId,
                        datasetName = report.datasetName,
                        question = text,
                        answer = outcome.result.content,
                        // 这一路既没复用引擎缓存也没重算分析：两个布尔都取 false，
                        // 卡面上"是哪条路"由 executor 那句说，不由布尔值默认打印。
                        reused = false,
                        rerun = false,
                        calls = 0,
                        failed = 0,
                        generatedAt = formatEngineTime(java.time.Instant.now().toString()),
                        // 由谁生成随那份报告一起带出（Models.kt:801 的既有口径），不另发明一套说法
                        engine = report.engine,
                        evidence = outcome.evidence,
                        /* 追问回合的「本轮窗」：台账与进程内计数两本账各自现数（T-MODEL-HEADER-SCOPE-2）。 */
                        usageLine = host.usageWindowLine(followupStartedAt, "追问"),
                        diagnostics = listOf(
                            outcome.diagnostics,
                            followupTrace.takeIf { it.calls.isNotEmpty() }?.reasoningText().orEmpty(),
                        ).filter { it.isNotBlank() }.joinToString("\n\n"),
                    )
                    host.state.update {
                        it.copy(followupRunning = false, followupAnswer = answer, followupError = null, followupStreamText = "")
                    }
                    host.recordFollowupMessages(snapshot.currentSessionId, text, answer)
                    val archived = host.verifyFollowupArchived(snapshot.currentSessionId, answer.answer)
                    if (modelAction != null) {
                        if (archived == null) host.failModelAction(modelAction, IllegalStateException("ANSWER_NOT_ARCHIVED"))
                        else host.completeModelAction(modelAction, archived)
                    }
                }
                is InProcessFollowup.Unavailable -> {
                    modelAction?.let { host.failModelAction(it, IllegalStateException(outcome.why)) }
                    host.state.update {
                        it.copy(
                            followupRunning = false,
                            followupError = host.providerFailureText(plan, access, outcome.why),
                            followupStreamText = "",
                        )
                    }
                }
            }
            when (outcome) {
                is InProcessFollowup.Answered -> {
                    TaskCheckpoints.complete(taskId, metadata = mapOf("runId" to context.tag.runId.toString()))
                }
                is InProcessFollowup.Unavailable -> {
                    TaskCheckpoints.fail(taskId, "UNAVAILABLE", true, outcome.why, "run")
                }
            }
        }
    }
}

/** I-15（2026-12-29）：流式正文回写节流闸——首帧必发，之后每 50ms 至多一次（不吞最终结果）。 */
private fun streamTick(clock: LongArray): Boolean {
    val now = System.currentTimeMillis()
    if (now - clock[0] < 50L) return false
    clock[0] = now
    return true
}
