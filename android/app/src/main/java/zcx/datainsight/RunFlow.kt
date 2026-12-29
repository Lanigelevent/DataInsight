package zcx.datainsight

import kotlinx.coroutines.flow.update
import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.platform.Admission
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.InProcessRequest
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.LocalReportPolicy
import zcx.datainsight.platform.AnalysisOption
import zcx.datainsight.platform.AnalysisOptions
import zcx.datainsight.platform.RequestKind
import zcx.datainsight.platform.RunContext
import zcx.datainsight.platform.RunIdentityCoordinator

/* P2.6：分析/追问的运行流程（从 AppViewModel 搬出的函数体；行为逐字未变）。 */

internal fun AppViewModel.reportSpecsOf(snapshot: AppUiState): List<AnalysisOption> {
    val profile = snapshot.agents.firstOrNull { it.id == snapshot.selectedAgentId } ?: return emptyList()
    val specs = AnalysisOptions.specs(snapshot.catalog.byMethod(profile.reportMethod))
    return LocalReportPolicy.forSelection(specs, snapshot.selectedModelId)
}

internal fun AppViewModel.inProcessRequest(
    datasetId: String,
    datasetDigest: String,
    snapshot: AppUiState,
    access: AccessSnapshot,
    readiness: ChannelReadiness,
    plan: ChannelPlan,
): InProcessRequest = analysisRequestFactory.build(
    datasetId, datasetDigest, snapshot, access, readiness, plan,
)

internal fun AppViewModel.runAgentAnalysisFlow() {
    val snapshot = stateFlow.value
    val profile = snapshot.agents.firstOrNull { it.id == snapshot.selectedAgentId }
    val datasetId = snapshot.selectedDatasetId
    if (profile == null) {
        val failure = WorkflowErrors.report(
            workflow = "ANALYSIS",
            stage = "prepare_agent",
            cause = null,
            userMessage = "本机还没合成出智能体档案——这一步不用你选，重开一次分析页让它再读一遍。",
            code = "NO_AGENT",
            nextStep = "重开分析页或重新选择一份数据。",
        )
        stateFlow.update { it.copy(agentError = failure.userMessage) }
        return
    }
    if (datasetId.isNullOrBlank()) {
        val failure = WorkflowErrors.report(
            workflow = "ANALYSIS",
            stage = "prepare_dataset",
            cause = null,
            userMessage = "先选一份数据，再开始分析。",
            code = "NO_DATASET",
            nextStep = "先在分析页选择一份数据。",
        )
        stateFlow.update { it.copy(agentError = failure.userMessage) }
        return
    }
    val gate = RunIdentityCoordinator.analysisGate(
        snapshot.roleLoading,
        roleMemory[datasetId].orEmpty().isNotEmpty(),
    )
    if (gate != null) {
        val failure = WorkflowErrors.report(
            workflow = "ANALYSIS",
            stage = "gate",
            cause = null,
            userMessage = gate,
            correlationId = datasetId,
            code = "BUSY",
            retryable = true,
            nextStep = "等当前准备步骤结束后再开始分析。",
        )
        stateFlow.update { it.copy(agentError = failure.userMessage) }
        return
    }
    /* 占用这一枚代号：这一轮还在跑就又点一次，第二次会被拒绝——
     * 界面置灰只是给人看的，真正的锁在账本里（EX-04 第 4 步）。 */
    val context = when (val admit = runIdentity.admit(RequestKind.Analysis, datasetId)) {
        is Admission.Refuse -> {
            val failure = WorkflowErrors.report(
                workflow = "ANALYSIS",
                stage = "admit",
                cause = null,
                userMessage = admit.reason,
                correlationId = datasetId,
                code = "BUSY",
                retryable = true,
                nextStep = "等待当前任务结束或重新选择后再试。",
            )
            stateFlow.update { it.copy(agentError = failure.userMessage) }
            return
        }
        is Admission.Start -> RunContext(
            tag = admit.tag,
            agentId = profile.id,
            reportMethod = profile.reportMethod,
            // 分析设定按声明归一化后原样交给引擎：提示词由引擎按它生成，客户端不拼提示词。
            brief = AnalysisOptions.resolve(reportSpecs(snapshot), snapshot.analysisChoices),
            // 用户确认过的列角色（P1-2）：没确认的角色不传——"自动"是引擎的默认行为。
            roleChoices = snapshot.roleChoices,
            goal = snapshot.agentGoal.trim(),
        )
    }
    /* 分支点在代号**之后**：两路共用同一套轮次身份（拒绝第二次点击、拦住迟到的旧结果），
     * 而不是各写各的——进程内那路一旦绕开这里，它交回的报告就能覆盖新一轮的在跑状态。 */
    analysisRunCoordinator.runInProcessAnalysis(datasetId, snapshot, context)
}

internal fun AppViewModel.askFollowup(question: String) {
    val snapshot = stateFlow.value
    val text = question.trim()
    if (text.isEmpty()) {
        val failure = WorkflowErrors.report(
            workflow = "FOLLOWUP",
            stage = "validate",
            cause = null,
            userMessage = "追问得写点什么。",
            code = "EMPTY_QUESTION",
            nextStep = "在追问输入框里写下问题后再发送。",
        )
        stateFlow.update { it.copy(followupError = failure.userMessage) }
        return
    }
    val refusal = RunIdentityCoordinator.followupRefusal(
        snapshot.agentReport,
        // 与报告构造侧同一个出处（决策 D-1）：报告里的 id 就是本机那枚，
        // 这里若改传目录里的 selectedAgentId，每一次追问都会被误拒——症状长得像"追问逻辑坏了"。
        AnalysisPaths.IN_PROCESS_AGENT_ID,
        snapshot.selectedDatasetId,
    )
    if (refusal != null) {
        val failure = WorkflowErrors.report(
            workflow = "FOLLOWUP",
            stage = "admit",
            cause = null,
            userMessage = refusal,
            correlationId = snapshot.selectedDatasetId,
            code = "REFUSED",
            nextStep = "先完成一份报告，或重新选择对应数据集后再追问。",
        )
        stateFlow.update { it.copy(followupError = failure.userMessage) }
        return
    }
    // 上面放行就说明报告在场；取它而不是取下拉框，追问才问的是这一份结果。
    val report = snapshot.agentReport ?: return
    /* 批 CT-1-f：引擎运行面退役后追问只有本机这一条路（core 的 `askFollowup`，
     * 原料走沙箱）；逐字流式由本机装饰器 `StreamingFollowupClient` 接。 */
    analysisRunCoordinator.runInProcessFollowup(report, text, snapshot)
}
