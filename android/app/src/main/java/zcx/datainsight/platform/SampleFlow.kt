package zcx.datainsight.platform

/**
 * 样例「导入并分析」一键动线（P1-3）的一次性交接协调器（D12 · EX-03，根因 D11 F03）。
 *
 * 零 Android 依赖、零副作用：它只记账并裁决"这一步该做什么"，真正的 /exec、选数据、
 * 开分析、跳页全由调用方（[AppViewModel] 与数据集页）执行——所以这把尺子能在没有设备、
 * 没有 Compose 的 JVM 里被正反两试（D3-D-045 口径：判据住在纯模块）。
 *
 * 它守住的形状只有一句话：**一次用户动作 ⇒ 至多一轮导入、一轮分析、一跳导航**。
 * 旧写法把"导入完成"事件也接回"开始导入"那颗按钮的回调上（`DatasetsScreen` 的
 * `LaunchedEffect` 调 `onSampleAnalyze`），于是成功回写之后又发起一次导入；这里用
 * **阶段锁 + 轮代号**把那条路堵死：完成事件只能要到一个 `NavigateOnce`，第二次要就是
 * `Ignore`（返回本页不重发），迟到的旧回写因为代号对不上同样什么都做不了。
 */

/** 样例动线所处的阶段——也就是那颗操作锁的形状。 */
enum class SamplePhase {
    /** 空闲：可以接受一次新的点击。 */
    Idle,

    /** 导入在途：快速双击、重组、返回都不该在这里再发起第二次。 */
    Importing,

    /** 导入成功、分析已开跑，等界面把"这一跳"消费掉；交接没完成不放行新流程。 */
    AwaitingHandoff,
}

/**
 * 协调器对一次调用的裁决。调用方照单执行，不自作主张，也不"顺手再做一次"。
 *
 * 每个分支都只描述**一件事**，所以测试能按类型数次数（导入几次 / 分析几次 / 跳页几次），
 * 而不是去看"大概是这个状态"。
 */
sealed class SampleStep {
    /** 什么都不做，并说明为什么（锁未释放 / 代号对不上的迟到回写 / 这一轮已经跳过页）。 */
    data class Ignore(val reason: String) : SampleStep()

    /** 真的发起第 [generation] 轮导入；回写时必须把同一个代号带回来。 */
    data class StartImport(val generation: Int) : SampleStep()

    /** 交接给智能体：选中 [datasetId]，用 [agentId] 这份档案开**一轮**分析。 */
    data class HandoffToAgent(val datasetId: String, val agentId: String) : SampleStep()

    /** 留在原页，把 [reason] 说给用户；锁已在协调器里释放，按钮恢复可用。 */
    data class StayWithError(val reason: String) : SampleStep()

    /** 界面可以跳**一次**页去智能体；再要一次就是 [Ignore]。 */
    data class NavigateOnce(val datasetId: String, val agentId: String) : SampleStep()
}

/**
 * 一次样例流程的状态机。
 *
 * @param agentsProvider 当前可用的智能体档案（由调用方给；冷启动时可能还没拉到清单）。
 * 做成注入而不读全局，是为了让"无档案 / 档案不能报告"这两条分支在没有引擎的机器上也能试。
 */
class SampleFlowCoordinator(
    private val agentsProvider: () -> List<AgentProfile>,
) {
    /** 当前阶段；界面据此决定按钮是"正在导入"还是"恢复可用"。 */
    var phase: SamplePhase = SamplePhase.Idle
        private set

    /** 已经发起过几轮导入（第 1 轮从 1 开始）。回写靠它对号，迟到结果一律 [SampleStep.Ignore]。 */
    var generation: Int = 0
        private set

    private var datasetId: String = ""
    private var agentId: String = ""

    /**
     * ① 用户点「导入样例并立即分析」。
     *
     * 只有 [SamplePhase.Idle] 放行；在途（快速双击）与等待交接（完成事件被错接回这里）
     * 都拒绝——**这是"一次点击只发起一次导入"的唯一凭据**，不靠界面把按钮置灰。
     */
    fun userTapped(): SampleStep {
        if (phase != SamplePhase.Idle) return SampleStep.Ignore(whyBusy())
        generation += 1
        phase = SamplePhase.Importing
        return SampleStep.StartImport(generation)
    }

    /**
     * ② 导入回写。[datasetId] 与 [error] 二选一：先判失败原因，再判编号，两者都空按"没有编号"处理。
     *
     * 只有**当前这一轮**（阶段在途 + 代号相同）的回写才作数；编号非空且存在能报告的档案，
     * 才换到等待交接并交出一次 `HandoffToAgent`——选数据与开分析各只这一次。
     */
    fun importReturned(requestedGeneration: Int, datasetId: String?, error: String?): SampleStep {
        if (phase != SamplePhase.Importing) {
            return SampleStep.Ignore("样例动线不在导入途中（当前 $phase），这一轮回写不改任何状态")
        }
        if (requestedGeneration != generation) {
            return SampleStep.Ignore("迟到或重复的回写：请求代号 $requestedGeneration，当前是第 $generation 轮")
        }
        val message = error?.trim().orEmpty()
        if (message.isNotEmpty()) {
            release()
            return SampleStep.StayWithError(message)
        }
        val id = datasetId?.trim().orEmpty()
        if (id.isEmpty()) {
            release()
            return SampleStep.StayWithError("导入成功但没有返回数据集编号，无法自动分析")
        }
        val picked = pickReportableAgent(agentsProvider())
        if (picked == null) {
            release()
            return SampleStep.StayWithError(noProfileReason(agentsProvider()))
        }
        this.datasetId = id
        this.agentId = picked.id
        phase = SamplePhase.AwaitingHandoff
        return SampleStep.HandoffToAgent(id, picked.id)
    }

    /**
     * ③ 界面消费"导入完成"事件、准备跳页前问一句：这一跳该不该发生。
     *
     * 每个交接只给一次 [SampleStep.NavigateOnce]，给完就把锁放回 [SamplePhase.Idle]；
     * 同一轮里第二次来问（重组、旋转、从能力页返回数据集页）只能拿到 [SampleStep.Ignore]。
     */
    fun handoffConsumed(): SampleStep {
        if (phase != SamplePhase.AwaitingHandoff) {
            return SampleStep.Ignore(
                if (phase == SamplePhase.Importing) "导入还没回来，不跳页" else "没有等待交接的样例流程，不跳页",
            )
        }
        val step = SampleStep.NavigateOnce(datasetId, agentId)
        datasetId = ""
        agentId = ""
        phase = SamplePhase.Idle
        return step
    }

    /** 失败/拒绝分支的统一收尾：把锁放回空闲，编号与档案不留残留。 */
    private fun release() {
        datasetId = ""
        agentId = ""
        phase = SamplePhase.Idle
    }

    private fun whyBusy(): String = when (phase) {
        SamplePhase.Importing -> "上一轮样例导入还在途：不重复导入、不重复开分析"
        SamplePhase.AwaitingHandoff -> "上一轮样例已经交接给智能体，只等界面消费这一跳：完成事件不再发起导入"
        SamplePhase.Idle -> ""
    }

    companion object {
        /**
         * 冷启动该用哪份档案：**按声明挑能报告的那一个**，不硬编码任何 id（EX-03 第 4 步）。
         *
         * 候选按档案 id 字典序取第一个——同一份清单每次选到同一个，不是"谁先回来选谁"。
         * 一份都选不出来时返回 null，由调用方给原因，不伪成功、不发起空调用。
         */
        fun pickReportableAgent(agents: List<AgentProfile>): AgentProfile? =
            agents.filter { it.canReport }.minByOrNull { it.id }

        /** 没选到档案时该说什么：区分"清单还没拉到"与"清单里全是不能报告的"。 */
        fun noProfileReason(agents: List<AgentProfile>): String = when {
            agents.isEmpty() ->
                "智能体清单还没拉到（本机没给出任何档案）：样例表格已在库里，等清单到位再点一次"
            else ->
                "清单里的 ${agents.size} 份档案都没声明出报告能力：客户端不猜能力，也不发起一次空的分析"
        }
    }
}
