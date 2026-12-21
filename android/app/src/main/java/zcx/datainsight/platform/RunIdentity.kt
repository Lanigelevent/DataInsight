package zcx.datainsight.platform

/**
 * 异步结果的轮次身份（D12 · EX-04，根因 D11 **F06**）。
 *
 * 要修的形状有三处，都长在 [AppViewModel] 那六个异步入口上：
 * ① 列画像的迟到守卫**只比数据集编号**——A → B → A 快速切回去，A 的第一份画像回来时
 *    编号又对上了，于是旧结果被当成当前轮落地；
 * ② 分析与追问**没有请求代号**——两轮报告倒序回来时，旧的那轮会把新轮的"正在分析"关掉、
 *    覆盖报告与错误，还会把上一轮的产物**自动归档到当前轮**；
 * ③ 追问取的是"此刻下拉框里的档案"，不是"产生这份报告的档案与设定"——目标改过之后追问
 *    会拿着新设定去问旧结果。
 *
 * 落法是**只记账、不动手**：这一层给出代号、判断结果属于哪一轮、拒绝并发请求；真正的
 * /exec、状态写入、归档都由调用方执行（D3-D-045 口径：判据住在零 Android 依赖的纯模块，
 * 所以这些分支能在没有设备的 JVM 里逐条正反两试，而不是"只能上真机赌一次"）。
 *
 * 语义约定（写在这是为了让界面与测试同一口径）：
 * - **配置轮（selectionRound）**＝这一套选择（数据 + 档案 + 角色 + 设定）；任何"会让已发出的
 *   结果失效"的变更都 +1。分析与追问绑它。
 * - **数据集轮（datasetRound）**：只在换数据时 +1；列画像绑它——换智能体不该把在途画像判死，
 *   而 A → B → A **必须**判死（回到同一份数据也是新一轮画像，这正是"只比 datasetId"漏掉的那条）。
 * - **序号（runId）**＝同一类请求的先后（全局递增，跨类共用一个序列，"谁先谁后"用同一把尺子量）；
 *   只有最新那一枚可以落地，替它的那枚之后到的旧结果一律丢弃。
 * - **分析在途只拒绝同轮的第二枚**：换选择后旧轮已被代号作废，不再挡新的开始——否则一次
 *   慢响应就能把"开始分析"锁死到超时。
 */

/** 三类会迟到的异步结果。 */
enum class RequestKind {
    /** 列画像（`insight_get_column_profile`）。 */
    Roles,

    /** 一轮分析（报告能力）。 */
    Analysis,

    /** 一次追问（追问能力）。 */
    Followup,
}

/**
 * 发起请求时的身份快照，回写时原样带回来。
 *
 * [generation] 是发起那刻的选择轮次，[runId] 是全局递增的序号（跨类共用一个序列，
 * 这样"谁先谁后"在任何一类里都是同一个尺子量的）。
 */
data class RequestTag(
    val kind: RequestKind,
    val generation: Int,
    val runId: Int,
    val datasetId: String,
) {
    /** 只按数据集编号取的东西（列画像就只要这一样）。 */
    fun datasetParams(): Map<String, Any?> = mapOf("datasetId" to datasetId)
}

/** 协调器对"现在能不能发起"的裁决。 */
sealed class Admission {
    /** 放行：带着这枚身份去调用，回写时交回 [settle]。 */
    data class Start(val tag: RequestTag) : Admission()

    /** 拒绝：[reason] 是要说给用户的话（不是日志话术，界面直接显示）。 */
    data class Refuse(val reason: String) : Admission()
}

/** 协调器对"这份结果能不能落地"的裁决。 */
sealed class Settled {
    /** 属于当前轮：可以写状态，也可以自动归档到本轮。 */
    data object Apply : Settled()

    /** 不属于当前轮（旧轮 / 已被同类取代 / 已取消）：**一个字段都不许改**。 */
    data class Discard(val reason: String) : Settled()
}

/**
 * 一轮分析的**不可变请求上下文**（EX-04 第 1 步的七样东西都在里面）。
 *
 * 关键是"运行快照与当前编辑状态分开"：这份快照在 [RunIdentityCoordinator.admit] 之后
 * 立刻构造，参数从它取、不再回读界面状态；用户在分析期间改了什么，都不会改写**这一轮**
 * 实际发出去的东西，也不会让回写看起来对不上号。
 */
data class RunContext(
    val tag: RequestTag,
    val agentId: String,
    val reportMethod: String,
    val brief: Map<String, String>,
    val roleChoices: Map<String, String>,
    val goal: String,
    /** 会话编号（D5-T-199 接线）：可空，为空时引擎侧按旧行为处理（不记录到会话）。 */
    val sessionId: String? = null,
) {
    /** 交给引擎的参数（数据集编号 + 档案 + 设定 + 角色 + 目标 + 会话），一次成型。 */
    fun params(): Map<String, Any?> {
        val out = LinkedHashMap<String, Any?>()
        out["datasetId"] = tag.datasetId
        out["agentId"] = agentId
        for ((name, value) in brief) out[name] = value
        for ((role, column) in roleChoices) if (column.isNotBlank()) out[role] = column
        // 空目标（含只有空白的）不发：留空 = "按该智能体的常规流程分析"，传空串是替引擎决定口径。
        if (goal.isNotBlank()) out["goal"] = goal
        // 会话编号：可空，为空时不传——引擎侧按 inputSchema 可选处理。
        if (!sessionId.isNullOrBlank()) out["sessionId"] = sessionId
        return out
    }
}

/**
 * 一次追问的不可变请求上下文。
 *
 * [brief] 来自**产生这份追问的那份报告**，不是"此刻界面选的设定"——引擎在没有缓存需要重跑时，
 * 按用户当初的视角/结构/篇幅重算才是对的（D3-D-038 的追问沿用口径）。
 *
 * [goal] 与 [roles] 同一来源、同一理由（EX-07 第 6 步）：三轴只决定报告"长什么样"，
 * 目标与列角色决定的是"算的是哪件事、用哪一列算"。引擎重启后追问要重跑时，只带回三轴
 * 等于换了一件事——用户看着追问卡上"沿用设定"，实际发出去的是空目标 + 自动挑选的列。
 * 调用方只该把**用户确认过**的列放进来（自动挑选的重发会把重跑那轮的来源记成 user）；
 * 空值一律不发，与 [RunContext] 同一口径。
 */
data class FollowupContext(
    val tag: RequestTag,
    val agentId: String,
    val followupMethod: String,
    val brief: Map<String, String>,
    val question: String,
    val goal: String = "",
    val roles: Map<String, String> = emptyMap(),
    /** 会话编号（D5-T-199 接线）：沿用分析时创建的那条会话。 */
    val sessionId: String? = null,
) {
    /** 交给引擎的参数。 */
    fun params(): Map<String, Any?> {
        val out = LinkedHashMap<String, Any?>()
        out["datasetId"] = tag.datasetId
        out["agentId"] = agentId
        out["question"] = question
        for ((name, value) in brief) if (value.isNotBlank()) out[name] = value
        // 与 RunContext 同一口径：空目标/空白角色都不发出去，留空 = 让那一轮按它自己的缺省跑。
        if (goal.isNotBlank()) out["goal"] = goal
        for ((role, column) in roles) if (column.isNotBlank()) out[role] = column
        if (!sessionId.isNullOrBlank()) out["sessionId"] = sessionId
        return out
    }
}

/**
 * 轮次账本。
 *
 * 界面状态里那些 `xxxRunning` 布尔是**给用户看的**（按钮置灰、转圈），不是锁：
 * 真正的锁是这里的 `open`——所以"只靠禁用按钮防重复"在这层会被看见（EX-04 第 4 步）。
 */
class RunIdentityCoordinator {

    /** 配置轮次：任何"会让已发出的分析/追问结果失效"的变更都 +1（换数据集也算）。 */
    var selectionRound: Int = 0
        private set

    /**
     * 数据集轮次：只在换数据集时 +1。
     *
     * 列画像**属于这份数据**、不属于"选了哪个智能体"——所以换智能体、改设定不该把在途的画像
     * 判死（那会让角色区凭空空掉），而 A → B → A 必须判死（回到同一份数据也是新一轮画像）。
     */
    var datasetRound: Int = 0
        private set

    private var sequence: Int = 0
    private val open: MutableMap<RequestKind, RequestTag> = HashMap()

    /** 这一类结果绑哪个计数器——画像绑数据集轮，分析与追问绑配置轮。 */
    private fun boundRound(kind: RequestKind): Int = if (kind == RequestKind.Roles) datasetRound else selectionRound

    /**
     * 一次会让**分析/追问**结果失效的变更：换智能体、确认列角色、改分析设定。
     *
     * 调用方在改状态之前调它，于是同一时刻在途的分析与追问全部变成旧轮；
     * 在途的列画像**不受影响**（它属于这份数据本身）。
     */
    fun selectionChanged(): Int {
        selectionRound += 1
        return selectionRound
    }

    /**
     * 换了一份数据集：数据集轮与配置轮同时递增，三类在途结果全部作废。
     *
     * 只递增配置轮是不够的——画像守卫原来就在比 `datasetId`，A → B → A 会重新对上号；
     * 这里比的是"第几轮选到它"，所以回到 A 的那份旧画像同样被认成旧轮（EX-04 第 3 步）。
     */
    fun datasetChanged(): Int {
        datasetRound += 1
        return selectionChanged()
    }

    /**
     * 这一类**最近发出**的那枚代号（没有就 null）。
     *
     * 换轮次时不把它抹掉：留着，[settle] 才有东西可比——轮次守卫因此是**干活的那一条**，
     * 而不是序号守卫的装饰（负向对照去掉它，A → B → A 那条测试必须红）。
     * 界面要问"这一轮还在跑吗"看的是状态里的 `xxxRunning`，不是这里。
     */
    fun openRun(kind: RequestKind): RequestTag? = open[kind]

    /**
     * 能不能发起第 [kind] 类请求。
     *
     * 只有**同一轮**里已经有一枚在途才拒绝；新一轮的发起不再被旧轮的尾巴挡住——否则一次慢响应
     * 就能把"开始分析"锁死到超时。新一轮分析开跑会同时作废在途追问：追问绑的是上一份报告，
     * 新报告出来后那一次回答已经没有地方放。
     */
    fun admit(kind: RequestKind, datasetId: String): Admission {
        val pending = open[kind]
        if (pending != null && pending.generation == boundRound(kind)) {
            return Admission.Refuse(busyReason(kind))
        }
        if (kind == RequestKind.Analysis) open.remove(RequestKind.Followup)
        sequence += 1
        val tag = RequestTag(kind = kind, generation = boundRound(kind), runId = sequence, datasetId = datasetId)
        open[kind] = tag
        return Admission.Start(tag)
    }

    /**
     * 这份结果属于当前轮吗？
     *
     * 三条都过才 `Apply`：**轮次还是这一轮**、**序号还是这一类里最新的那枚**、**没有被取消**。
     * 任何一条不过都是 [Settled.Discard]——包括"编号看起来一样"的那种（A → B → A 回到同一份数据，
     * 旧结果仍然属于旧轮，这正是只比 `datasetId` 会漏的情形）。
     */
    fun settle(tag: RequestTag): Settled {
        if (tag.generation != boundRound(tag.kind)) {
            return Settled.Discard(
                "${label(tag.kind)}第 ${tag.runId} 号发起于第 ${tag.generation} 轮，现在已经走到第 ${boundRound(tag.kind)} 轮：不落地。",
            )
        }
        val current = open[tag.kind]
        if (current == null) {
            return Settled.Discard("第 ${tag.runId} 号${label(tag.kind)}已取消或已收场，迟到的结果不重复落地。")
        }
        if (current.runId != tag.runId) {
            return Settled.Discard("已经有更新的一枚在途（${current.runId} 号），第 ${tag.runId} 号的结果不落地。")
        }
        open.remove(tag.kind)
        return Settled.Apply
    }

    /**
     * 协程被取消（界面离开、viewModel 清理）：释放这一枚，让界面不必等超时。
     *
     * **取消不等于调用失败**（EX-04 第 7 步）——调用方不得因此写 `agentError`，
     * 也不得把 running 关掉之后又开一轮。取消 HTTP 不保证服务端也停了，所以这枚释放后
     * 真结果若回来，仍然走 [settle] 被丢弃。
     */
    fun abandon(tag: RequestTag) {
        if (open[tag.kind]?.runId == tag.runId) open.remove(tag.kind)
    }

    private fun busyReason(kind: RequestKind): String = when (kind) {
        RequestKind.Analysis -> "这一轮分析还在跑，先等它结束再点一次——同时要两轮会把结果对到不知道哪一轮上。"
        RequestKind.Followup -> "上一条追问还在等回答，先等它回来。"
        RequestKind.Roles -> "这份数据的列画像还在拉。"
    }

    private fun label(kind: RequestKind): String = when (kind) {
        RequestKind.Analysis -> "分析"
        RequestKind.Followup -> "追问"
        RequestKind.Roles -> "画像"
    }

    companion object {

        /**
         * 列画像还没回来时要不要拦住"开始分析"（EX-04 第 4 步：禁跑或显式等待，**不默用旧角色**）。
         *
         * 只在"这份数据本来有你确认过的角色"时拦——那种情况下放任开跑，嘴上说按你选的走、
         * 实际发出去的是空角色，属于**默默换了口径**。没有角色记忆的新数据（含样例一键动线）
         * 本来就该按引擎自动挑选跑，拦它等于把已经验收过的动线堵死。
         */
        fun analysisGate(roleLoading: Boolean, hasRememberedRoles: Boolean): String? = when {
            roleLoading && hasRememberedRoles ->
                "这份数据的列画像还没回来，而它有你上次确认过的角色——等画像落地再开跑，" +
                    "否则这一轮会按本机自动挑选跑，不是你选的那套角色。"
            else -> null
        }

        /**
         * 追问该绑谁（EX-04 第 6 步）：绑**产生它的那份报告**，不是此刻的下拉框。
         *
         * 返回 null = 可以问（调用方按 [FollowupContext] 发）；返回非 null = 拒绝并把原因说清。
         */
        fun followupRefusal(report: AgentReport?, currentAgentId: String?, currentDatasetId: String?): String? = when {
            report == null -> "还没有可追问的报告——先跑一轮分析。"
            report.agentId != currentAgentId || report.datasetId != currentDatasetId ->
                "这份报告不是当前这轮选择的产物（${report.agentName} · ${report.datasetName}），" +
                    "先按现在的选择跑一轮再追问。"
            else -> null
        }

        /**
         * 当前目标与**这份报告所用的目标**是否已经不同。
         *
         * 选定的语义是「保留旧报告 + 标明它仍是旧目标」而不是作废：报告是那一轮真实算出来的东西，
         * 改掉一个字就把它清空反而不属实。界面据此挂一行提示，追问仍按报告里的目标问（见
         * [followupRefusal] 与 [FollowupContext.brief]）。
         */
        fun goalDiverged(report: AgentReport?, currentGoal: String): Boolean =
            report != null && report.goal.trim() != currentGoal.trim()
    }
}
