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

internal data class PreparedAnalysis(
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
internal suspend fun prepareAnalysis(
    host: AnalysisRunCoordinator.Host,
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
    val request = host.inProcessRequest(
        InProcessCall(datasetId, datasetDigest, snapshot, access, readiness, plan),
    )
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

internal data class PreparedFollowup(
    val access: AccessSnapshot,
    val plan: ChannelPlan,
    val modelAction: ActionExecutionStart.Approved?,
    val followupLlm: LlmClient,
    val activeSlot: CancellableLlmClient?,
    val request: InProcessFollowupRequest,
    val dataset: Dataset?,
)

/** 追问准备阶段的异常同样要交回代号、清掉运行位，不能让追问卡在"正在回答"上。 */
internal suspend fun prepareFollowup(
    host: AnalysisRunCoordinator.Host,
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
internal fun egressPreview(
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

