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
internal class AnalysisRunCoordinator(private val host: Host) {
    internal interface Host {
        val state: MutableStateFlow<AppUiState>
        val scope: CoroutineScope
        var inProcessCanceled: Boolean
        val runIdentity: RunIdentityCoordinator
        val activeClients: ActiveClients
        val analysisRunPort: AnalysisRunPort
        val reportPublisher: ReportPublisher
        val agentDir: File
        fun beginForegroundRun(label: String) = Unit
        fun endForegroundRun() = Unit
        fun beginAnalysisRun()
        suspend fun createSession(datasetId: String, datasetName: String, goal: String): String?
        suspend fun loadAnalysisDataset(datasetId: String): Dataset?
        suspend fun contentDigest(datasetId: String): String?
        suspend fun accessSnapshot(): AccessSnapshot
        fun readinessOf(access: AccessSnapshot): ChannelReadiness
        fun plan(access: AccessSnapshot): ChannelPlan
        suspend fun beginModelAction(datasetId: String): ActionExecutionStart.Approved?
        suspend fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable)
        suspend fun completeModelAction(start: ActionExecutionStart.Approved, sha: String)
        fun clientFor(plan: ChannelPlan, access: AccessSnapshot): LlmClient
        fun inProcessRequest(
            datasetId: String,
            datasetDigest: String,
            snapshot: AppUiState,
            access: AccessSnapshot,
            readiness: ChannelReadiness,
            plan: ChannelPlan,
        ): InProcessRequest
        fun actionSha(text: String): String
        fun providerFailureText(plan: ChannelPlan, access: AccessSnapshot, reason: String): String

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
                prepareAnalysis(datasetId, summary.name, snapshot, context)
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
                    fields = mapOf("runId" to context.tag.runId, "datasetId" to datasetId, "elapsedMs" to System.currentTimeMillis() - runStartedAt),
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
                    fields = mapOf("runId" to context.tag.runId, "elapsedMs" to System.currentTimeMillis() - runStartedAt),
                )
                InProcessOutcome.Unavailable(failure.userMessage).also {
                    AppRuntimeLog.log(
                        "analysis_failed",
                        level = "ERROR",
                        fields = mapOf("runId" to context.tag.runId, "datasetId" to datasetId, "elapsedMs" to System.currentTimeMillis() - runStartedAt),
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

    private data class PreparedAnalysis(
        val sessionId: String?,
        val dataset: Dataset,
        val datasetDigest: String,
        val access: AccessSnapshot,
        val readiness: ChannelReadiness,
        val plan: ChannelPlan,
        val modelAction: ActionExecutionStart.Approved?,
        val client: LlmClient,
        val activeSlot: CancellableLlmClient?,
        val narration: ((String) -> String?)?,
        val request: InProcessRequest,
    )

    /** 分析准备阶段全部收进可排障路径：任一依赖抛错都要交回代号并放开界面占位，不能卡在"正在分析"。 */
    private suspend fun prepareAnalysis(
        datasetId: String,
        datasetName: String,
        snapshot: AppUiState,
        context: RunContext,
    ): PreparedAnalysis? {
        /* 会话创建（CT-1-d）：进程内那一路以前**根本不建会话**——六件供给方早在 CT-1-c 就换成本机，
         * 缺的只是这一格调用点。与引擎分支同形：建不上就当"这一轮不记录会话"，不阻断分析。 */
        val sessionId = host.createSession(datasetId, datasetName, context.goal)
        host.state.update { it.copy(currentSessionId = sessionId) }
        val dataset = host.loadAnalysisDataset(datasetId)
        if (dataset == null) {
            val why = "本机沙箱里读不到这份数据的原始行或正文（原件可能损坏或已被删除）"
            // 这一轮没有结果可落地：把代号交回账本，别让它占着"还在跑"挡住下一次点击。
            host.runIdentity.abandon(context.tag)
            val failure = WorkflowErrors.report(
                workflow = "ANALYSIS",
                stage = "load_dataset",
                cause = null,
                userMessage = "进程内这一路取不到分析材料：$why",
                correlationId = datasetId,
                code = "STORAGE",
                nextStep = "检查原始材料是否还在，或重新导入后再试。",
            )
            host.state.update { it.copy(agentRunning = false, agentError = failure.userMessage) }
            return null
        }
        /* 通道与就绪度都在这一格**现读**（批 CW-2）。`InProcessAnalysis.run` 会拿同一对输入
         * 再算一次 plan，所以造客户端与它分支走的是同一个判断——两边输入不同源的话，
         * "界面选了 API Key、实际出的是确定性叙述"这种形状没有任何一格会红。 */
        val datasetDigest = host.contentDigest(datasetId).orEmpty()
        val access = host.accessSnapshot()
        val readiness = host.readinessOf(access)
        val plan = host.plan(access)
        val request = host.inProcessRequest(datasetId, datasetDigest, snapshot, access, readiness, plan)
        EgressPolicy.egressChannel(plan)?.let { channel ->
            val preview = try {
                egressPreview(
                    dataset = dataset,
                    datasetId = datasetId,
                    datasetDigest = datasetDigest,
                    goal = request.ctx.goal,
                    brief = request.ctx.brief,
                    context = request.context,
                    channel = channel,
                    host = access.base.takeIf { it.isNotBlank() },
                )
            } catch (e: Exception) {
                host.runIdentity.abandon(context.tag)
                TaskCheckpoints.cancel("ANALYSIS:${context.tag.runId}", "prepare", "外发预览生成失败")
                val failure = WorkflowErrors.report(
                    workflow = "ANALYSIS",
                    stage = "egress_preview",
                    cause = e,
                    userMessage = "外发预览生成失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = datasetId,
                    nextStep = "检查模型服务地址与数据是否可读后再试。",
                )
                host.state.update { it.copy(agentRunning = false, agentError = failure.userMessage, agentProgress = null) }
                return null
            }
            if (!host.ensureEgressConsent(preview)) {
                host.runIdentity.abandon(context.tag)
                TaskCheckpoints.cancel("ANALYSIS:${context.tag.runId}", "prepare", "用户未同意外发")
                host.state.update {
                    it.copy(
                        agentRunning = false,
                        agentError = null,
                        agentStopped = "未同意外发：这一轮没有发送任何数据。",
                        agentProgress = null,
                        agentStreamText = "",
                        agentStreamDamaged = false,
                    )
                }
                return null
            }
        }
        val modelAction = if (plan is ChannelPlan.Deterministic) null else host.beginModelAction(datasetId)
        if (plan !is ChannelPlan.Deterministic && modelAction == null) {
            host.runIdentity.abandon(context.tag)
            val failure = WorkflowErrors.report(
                workflow = "ANALYSIS",
                stage = "preflight",
                cause = null,
                userMessage = "模型动作没有通过执行前重验",
                correlationId = datasetId,
                code = "PREFLIGHT_DENIED",
                nextStep = "查看数据动作回执或重新选择模型后再试。",
            )
            host.state.update {
                it.copy(agentRunning = false, agentError = it.agentError ?: failure.userMessage)
            }
            return null
        }
        return try {
            val client = host.clientFor(plan, access)
            host.activeClients.register(ActiveClients.Slot.ANALYSIS, client as? CancellableLlmClient)
            /* T-AMOO-NARRATE-1（2026-12-05，用户拍板「沿用现有版式」）：只有 FactNarration(AMOO)
             * 才把概览叙述交给屏幕通道；其它路径 narration 为 null，零行为差异。 */
            val narration: ((String) -> String?)? =
                if (plan is ChannelPlan.FactNarration && plan.channel == Channel.AMOO) {
                    { prompt -> client.chat("amoo", listOf("user" to prompt), 0.0, 0).text }
                } else {
                    null
                }
            PreparedAnalysis(
                sessionId = sessionId,
                dataset = dataset,
                datasetDigest = datasetDigest,
                access = access,
                readiness = readiness,
                plan = plan,
                modelAction = modelAction,
                client = client,
                activeSlot = client as? CancellableLlmClient,
                narration = narration,
                request = request,
            )
        } catch (e: CancellationException) {
            modelAction?.let { host.failModelAction(it, e) }
            throw e
        } catch (e: Exception) {
            // beginModelAction 之后若准备阶段抛错，STARTED 回执会占住目标直到重启，先收口再上抛。
            modelAction?.let { host.failModelAction(it, e) }
            throw e
        }
    }

    private data class PreparedFollowup(
        val access: AccessSnapshot,
        val plan: ChannelPlan,
        val modelAction: ActionExecutionStart.Approved?,
        val followupLlm: LlmClient,
        val activeSlot: CancellableLlmClient?,
        val request: InProcessFollowupRequest,
        val dataset: Dataset?,
    )

    /** 追问准备阶段的异常同样要交回代号、清掉运行位，不能让追问卡在"正在回答"上。 */
    private suspend fun prepareFollowup(
        report: AgentReport,
        text: String,
        snapshot: AppUiState,
        context: FollowupContext,
    ): PreparedFollowup? {
        val summary = snapshot.datasets.firstOrNull { it.datasetId == report.datasetId }
        val access = host.accessSnapshot()
        val readiness = host.readinessOf(access)
        val plan = host.plan(access)
        // 取消位单独起名：不重复既有锚文本，也不与报告那一路共用同一个形状去改状态
        val followupCancelFlag: () -> Boolean = { host.inProcessCanceled }
        var modelAction: ActionExecutionStart.Approved? = null
        return try {
            /* 长会话历史（A7）：从会话文件读回完整消息；读不到就退回原来那两条，
             * 近 6 轮全文、更早的确定性折成「已做/结论/待办」。 */
            val session = snapshot.currentSessionId?.let { host.readSession(it) }
            val historyTurns = FollowupHistory.ofSessionMessages(session).ifEmpty {
                listOf(
                    ChatTurn("user", report.goal.ifBlank { "请解读这份数据" }),
                    ChatTurn("assistant", report.report),
                )
            }
            val datasetDigest = host.contentDigest(report.datasetId).orEmpty()
            val history = FollowupHistory.compress(historyTurns).turns
            val request = InProcessFollowupRequest(
                datasetId = report.datasetId,
                datasetDigest = datasetDigest,
                sourceReportId = "${report.datasetId}:${report.generatedAt}",
                sourceReportMarkdown = report.report,
                history = history,
                question = text,
                model = access.model,
                chosen = access.chosen,
                readiness = readiness,
                agentName = report.agentName,
                context = ProductionContextBuilder.followup(
                    FollowupContextInput(
                        datasetId = report.datasetId,
                        datasetDigest = datasetDigest,
                        sourceReportId = "${report.datasetId}:${report.generatedAt}",
                        sourceReportMarkdown = report.report,
                        question = text,
                        history = history,
                        channel = access.chosen,
                        model = access.model,
                    ),
                ),
                cancel = followupCancelFlag,
            )
            val dataset = summary?.takeIf { it.datasetId == request.datasetId }?.let { host.loadAnalysisDataset(it.datasetId) }
            EgressPolicy.egressChannel(plan)?.let { channel ->
                val preview = try {
                    egressPreview(
                        dataset = dataset,
                        datasetId = report.datasetId,
                        datasetDigest = datasetDigest,
                        goal = report.goal,
                        brief = report.brief,
                        context = request.context,
                        channel = channel,
                        host = access.base.takeIf { it.isNotBlank() },
                        extraText = "追问：$text\n报告节选：${report.report.take(300)}",
                    )
                } catch (e: Exception) {
                    host.runIdentity.abandon(context.tag)
                    TaskCheckpoints.cancel("FOLLOWUP:${context.tag.runId}", "prepare", "外发预览生成失败")
                    val failure = WorkflowErrors.report(
                        workflow = "FOLLOWUP",
                        stage = "egress_preview",
                        cause = e,
                        userMessage = "外发预览生成失败：${e.message ?: e.javaClass.simpleName}",
                        correlationId = report.datasetId,
                        nextStep = "检查模型服务地址与数据是否可读后再试。",
                    )
                    host.state.update {
                        it.copy(followupRunning = false, followupError = failure.userMessage, followupStreamText = "")
                    }
                    return null
                }
                if (!host.ensureEgressConsent(preview)) {
                    host.runIdentity.abandon(context.tag)
                    TaskCheckpoints.cancel("FOLLOWUP:${context.tag.runId}", "prepare", "用户未同意外发")
                    host.state.update {
                        it.copy(
                            followupRunning = false,
                            followupError = "未同意外发：这次追问没有发送任何数据。",
                            followupStreamText = "",
                        )
                    }
                    return null
                }
            }
            modelAction = if (plan is ChannelPlan.Deterministic) null else host.beginModelAction(report.datasetId)
            if (plan !is ChannelPlan.Deterministic && modelAction == null) {
                host.runIdentity.abandon(context.tag)
                val failure = WorkflowErrors.report(
                    workflow = "FOLLOWUP",
                    stage = "preflight",
                    cause = null,
                    userMessage = "模型动作没有通过执行前重验",
                    correlationId = report.datasetId,
                    code = "PREFLIGHT_DENIED",
                    nextStep = "查看数据动作回执或重新选择模型后再试。",
                )
                host.state.update {
                    it.copy(followupRunning = false, followupError = failure.userMessage)
                }
                return null
            }
            /* 只包追问这一路：分析那一路已有 bodyListener → ChapterStream，再包会双写同一格。
             * 增量按到达序追加（进程内回调是有序的，不像引擎 SSE 那样带 offset 需要重组），
             * 落地时清空 ⇒ 拼接与最终值若有差也不会在屏上留下假账。 */
            val streamed = StringBuilder()
            val rawClient = host.clientFor(plan, access)
            host.activeClients.register(ActiveClients.Slot.FOLLOWUP, rawClient as? CancellableLlmClient)
            val followupLlm = StreamingFollowupClient(rawClient) { token ->
                streamed.append(token)
                val soFar = streamed.toString()
                host.state.update { it.copy(followupStreamText = soFar) }
            }
            PreparedFollowup(
                access = access,
                plan = plan,
                modelAction = modelAction,
                followupLlm = followupLlm,
                activeSlot = rawClient as? CancellableLlmClient,
                request = request,
                dataset = dataset,
            )
        } catch (e: CancellationException) {
            modelAction?.let { host.failModelAction(it, e) }
            host.runIdentity.abandon(context.tag)
            host.state.update { it.copy(followupRunning = false, followupStreamText = "") }
            throw e
        } catch (e: Exception) {
            modelAction?.let { host.failModelAction(it, e) }
            throw e
        }
    }

    /** 构造脱敏前的载荷节选：用户看到的是打过码的预览，同意键绑到内容摘要。 */
    private fun egressPreview(
        dataset: Dataset?,
        datasetId: String,
        datasetDigest: String,
        goal: String,
        brief: Map<String, String>,
        context: ContextEnvelope?,
        channel: Channel,
        host: String?,
        extraText: String = "",
    ): EgressPreview {
        val payload = buildString {
            appendLine("分析目标：$goal")
            if (brief.isNotEmpty()) appendLine("分析设定：" + brief.entries.joinToString("；") { "${it.key}=${it.value}" })
            if (extraText.isNotBlank()) appendLine(extraText)
            if (dataset != null) {
                if (dataset.rows.isNotEmpty()) {
                    appendLine("表格列：" + dataset.columns.joinToString(" | "))
                    appendLine("数据节选（前 ${minOf(5, dataset.rows.size)} 行）：")
                    dataset.rows.take(5).forEach { appendLine(it.joinToString(" | ")) }
                }
                if (dataset.text != null) appendLine("含正文材料")
            }
            context?.blocks?.take(6)?.forEach { appendLine("上下文 ${it.id}：${it.content.take(300)}") }
        }
        return EgressConsent.preview(
            dataset = DatasetIdentity(datasetId, datasetDigest),
            channel = channel,
            host = host,
            payload = payload,
            includesSampleRows = dataset?.rows?.isNotEmpty() == true,
        )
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
                prepareFollowup(report, text, snapshot, context)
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
