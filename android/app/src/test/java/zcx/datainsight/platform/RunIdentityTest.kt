package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.loadRoleColumns
import zcx.datainsight.selectRole

/** 造一份档案：追问要先在清单里找得到产生报告的那个 id。 */
private fun identityProfile(
    id: String,
    reportMethod: String = "insight_agent_report",
    followupMethod: String = "insight_agent_followup",
) = AgentProfile(
    id = id,
    name = "档案 $id",
    summary = "",
    focus = emptyList(),
    reportMethod = reportMethod,
    followupMethod = followupMethod,
    pluginId = "str_agent",
    pluginName = "数洞智能体",
    transport = "stdio",
)

/** 造一份报告：只填判据用得到的字段，goal / brief 就是"这一轮实际用的那套"。 */
private fun identityReport(
    agentId: String,
    datasetId: String,
    goal: String,
    brief: Map<String, String>,
    tag: String,
) = AgentReport(
    agentId = agentId,
    agentName = "档案 $agentId",
    datasetId = datasetId,
    datasetName = "数据 $datasetId",
    goal = goal,
    report = "报告 $tag",
    steps = emptyList(),
    calls = 1,
    failed = 0,
    degraded = false,
    generatedAt = tag,
    brief = brief,
)

/**
 * 异步结果的轮次身份（D12 · EX-04，根因 D11 **F06**）的排序判据。
 *
 * 缺陷形状有三条，都长在 ViewModel 那六个异步入口上：画像的迟到守卫只比 `datasetId`
 * （A → B → A 会重新对上号）、分析与追问根本没有请求代号（旧的那份回来会把新轮的
 * "正在分析"关掉、覆盖报告与错误、还以"本轮成功"的身份自动进历史）、追问取的是
 * "此刻下拉框里的档案"而不是"产生这份报告的档案与设定"。
 *
 * 口径与 [SampleFlowTest] 一致：**[Stage.ops] 是唯一权威**——每条字符串就一次真实动作，
 * 断言不看"大概到了哪个状态"。这里不需要协程：协调器是同步的，"手工完成队列"就是按任意
 * 顺序调用 [Stage.complete]，于是逆序回写在 JVM 里就能试（D3-D-045：判据住在纯模块）。
 * [Stage] 是 AppViewModel 那六个入口的最小明细副本，接线形状一一对应，所以这里的结论
 * 能搬回界面侧读。
 */
class RunIdentityTest {

    // ---------------------------------------------------------------- 假世界

    /**
     * AppViewModel 异步入口的明细副本：三类请求各自记账，完成由测试手工触发。
     *
     * [complete] 就是那一句 `if (runIdentity.settle(tag) !is Settled.Apply) return@launch`——
     * 通过与否决定这一份结果能不能改界面状态，所以"旧结果一个字都改不动"是**数出来的**，
     * 不是看出来的。
     */
    private class Stage {
        val ids = RunIdentityCoordinator()
        val ops = mutableListOf<String>()

        var agents: List<AgentProfile> = listOf(identityProfile("analyst"), identityProfile("trend"))
        var selectedAgentId: String? = "analyst"
        var selectedDatasetId: String? = null
        var agentGoal = ""
        var analysisChoices = mapOf("industry" to "零售")
        var roleChoices = mapOf("metric" to "销售额")
        var rememberedRoles = true

        var roleLoading = false
        var roleColumns: List<String> = emptyList()
        var agentRunning = false
        var followupRunning = false
        var report: AgentReport? = null
        var answer: String? = null
        var error: String? = null

        /** 自动归档（P1-1）：VM 里就是 `rememberReport(report)`，一轮成功进一条。 */
        val archive = mutableListOf<String>()
        var lastDiscard: String? = null
        var analysisCalls = 0
        var followupCalls = 0
        var roleCalls = 0

        private val contexts = LinkedHashMap<RequestTag, RunContext>()

        /** 每次调用**实际发出去**的参数（发起那一刻的快照，之后不回读界面状态）。 */
        val sent = LinkedHashMap<RequestTag, Map<String, Any?>>()

        /** 发出去的每一枚代号，按先后顺序——倒序完成就是从这个列表里挑。 */
        val tags = mutableListOf<RequestTag>()

        /** 某一类请求按发起顺序的第 n 枚。 */
        fun tagsOf(kind: RequestKind): List<RequestTag> = tags.filter { it.kind == kind }

        // ---- 与 ViewModel 同名同形状的动作 ----------------------------------------

        fun onDatasetChanged() {
            ids.datasetChanged()
            agentRunning = false
            followupRunning = false
            roleLoading = false
        }

        fun onSelectionChanged() {
            ids.selectionChanged()
            agentRunning = false
            followupRunning = false
        }

        fun selectDataset(datasetId: String) {
            onDatasetChanged()
            selectedDatasetId = datasetId
            report = null
            answer = null
            error = null
            roleColumns = emptyList()
            roleChoices = emptyMap()
            loadRoleColumns(datasetId)
        }

        fun selectAgent(agentId: String) {
            onSelectionChanged()
            selectedAgentId = agentId
            report = null
            answer = null
            error = null
        }

        fun selectRole(column: String) {
            onSelectionChanged()
            roleChoices = mapOf("metric" to column)
            report = null
            answer = null
        }

        fun selectAnalysisOption(value: String) {
            onSelectionChanged()
            analysisChoices = mapOf("industry" to value)
            report = null
            answer = null
            error = null
        }

        fun typeGoal(goal: String) {
            // 编辑目标不作废旧轮（EX-04 第 6 步选定"标明"而不是"作废"）。
            agentGoal = goal
        }

        fun loadRoleColumns(datasetId: String) {
            val tag = when (val admit = ids.admit(RequestKind.Roles, datasetId)) {
                is Admission.Refuse -> {
                    ops += "roles-refuse"
                    error = admit.reason
                    return
                }
                is Admission.Start -> admit.tag
            }
            roleCalls += 1
            ops += "roles#${tag.runId}"
            roleLoading = true
            error = null
            tags += tag
            sent[tag] = tag.datasetParams()
        }

        fun runAgentAnalysis(): Boolean {
            val datasetId = selectedDatasetId
            val agentId = selectedAgentId
            if (datasetId == null || agentId == null) {
                error = "先选数据与智能体。"
                return false
            }
            val gate = RunIdentityCoordinator.analysisGate(roleLoading, rememberedRoles)
            if (gate != null) {
                ops += "analysis-gate"
                error = gate
                return false
            }
            val context = when (val admit = ids.admit(RequestKind.Analysis, datasetId)) {
                is Admission.Refuse -> {
                    ops += "analysis-refuse"
                    error = admit.reason
                    return false
                }
                is Admission.Start -> RunContext(
                    tag = admit.tag,
                    agentId = agentId,
                    reportMethod = "insight_agent_report",
                    brief = analysisChoices,
                    roleChoices = roleChoices,
                    goal = agentGoal.trim(),
                )
            }
            contexts[context.tag] = context
            sent[context.tag] = context.params()
            tags += context.tag
            analysisCalls += 1
            ops += "analyze#${context.tag.runId}"
            agentRunning = true
            error = null
            answer = null
            return true
        }

        fun askFollowup(question: String): Boolean {
            val refusal = RunIdentityCoordinator.followupRefusal(report, selectedAgentId, selectedDatasetId)
            if (refusal != null) {
                ops += "followup-refuse"
                error = refusal
                return false
            }
            val shown = report ?: return false
            val context = when (val admit = ids.admit(RequestKind.Followup, shown.datasetId)) {
                is Admission.Refuse -> {
                    ops += "followup-busy"
                    error = admit.reason
                    return false
                }
                is Admission.Start -> FollowupContext(
                    tag = admit.tag,
                    agentId = shown.agentId,
                    followupMethod = "insight_agent_followup",
                    brief = shown.brief,
                    question = question.trim(),
                )
            }
            sent[context.tag] = context.params()
            tags += context.tag
            followupCalls += 1
            ops += "followup#${context.tag.runId}"
            followupRunning = true
            error = null
            return true
        }

        /** 协程被取消（界面离开）：交回代号、原样抛出——**不写错误**（EX-04 第 7 步）。 */
        fun cancel(tag: RequestTag) {
            ids.abandon(tag)
            ops += "cancel#${tag.runId}"
        }

        // ---- 手工完成队列 --------------------------------------------------------

        /** 一次回写落地：先问账本，不属于当前轮就一个字段都不改。 */
        fun complete(tag: RequestTag, value: String) {
            ops += "complete#${tag.runId}"
            val settled = ids.settle(tag)
            if (settled is Settled.Discard) {
                lastDiscard = settled.reason
                ops += "discard#${tag.runId}"
                return
            }
            when (tag.kind) {
                RequestKind.Roles -> {
                    roleLoading = false
                    roleColumns = listOf(value)
                    roleChoices = mapOf("metric" to value)
                }
                RequestKind.Analysis -> {
                    val context = contexts.getValue(tag)
                    agentRunning = false
                    report = identityReport(context.agentId, tag.datasetId, context.goal, context.brief, value)
                    error = null
                    archive += value
                }
                RequestKind.Followup -> {
                    followupRunning = false
                    answer = value
                }
            }
        }

        /** 一次失败回写：同样要先过账本，旧轮的失败不许盖掉新轮的状态。 */
        fun completeFailure(tag: RequestTag, reason: String) {
            ops += "fail#${tag.runId}"
            val settled = ids.settle(tag)
            if (settled is Settled.Discard) {
                lastDiscard = settled.reason
                ops += "discard#${tag.runId}"
                return
            }
            when (tag.kind) {
                RequestKind.Roles -> {
                    roleLoading = false
                    roleColumns = emptyList()
                    error = "列画像没拉到（$reason）"
                }
                RequestKind.Analysis -> {
                    agentRunning = false
                    error = reason
                }
                RequestKind.Followup -> {
                    followupRunning = false
                    error = reason
                }
            }
        }

        /** 当前在途的这一枚画像请求（测试要拿它的代号去手工完成）。 */
        fun openRoles(): RequestTag = ids.openRun(RequestKind.Roles)!!

        fun openAnalysis(): RequestTag = ids.openRun(RequestKind.Analysis)!!

        fun openFollowup(): RequestTag = ids.openRun(RequestKind.Followup)!!
    }

    // ---------------------------------------------------------------- 画像：数据集轮

    @Test
    fun `A 到 B 到 A 三次画像倒序，只有最后一次能落地`() {
        val s = Stage()
        s.selectDataset("A")
        val a1 = s.openRoles()
        s.selectDataset("B")
        s.selectDataset("A")
        val a2 = s.openRoles()
        // 回到同一份数据也是新的一轮：编号看起来一样，轮次不一样（这就是只比 datasetId 漏的那条）。
        assertEquals("A", a1.datasetId)
        assertEquals("A", a2.datasetId)
        assertEquals(a1.generation + 2, a2.generation)
        s.roleColumns = emptyList()
        // 迟到的第一份先回来：数据集此刻仍是 A，但那一轮已经作废。
        s.complete(a1, "旧销售额")
        assertEquals(listOf<String>(), s.roleColumns)
        assertTrue("旧画像不该把加载状态关掉", s.roleLoading)
        // 丢弃的理由必须是**轮次**对不上（不是"这枚已经收过了"）——负向对照要靠这条确认是轮次守卫在干活。
        assertTrue(s.lastDiscard.orEmpty(), s.lastDiscard.orEmpty().contains("发起于第 1 轮"))
        assertTrue(s.lastDiscard.orEmpty(), s.lastDiscard.orEmpty().contains("现在已经走到第 3 轮"))
        // 当前这一份回来才落地。
        s.complete(a2, "新销售额")
        assertEquals(listOf("新销售额"), s.roleColumns)
        assertFalse(s.roleLoading)
        assertEquals(
            listOf("roles#1", "roles#2", "roles#3", "complete#1", "discard#1", "complete#3"),
            s.ops,
        )
    }

    @Test
    fun `换智能体不砍在途画像，画像属于这份数据`() {
        val s = Stage()
        s.selectDataset("A")
        val tag = s.openRoles()
        s.selectAgent("trend")
        s.complete(tag, "销售额")
        // 换档案改的是"谁来分析"，不是"这份数据有哪些列"——把它判死会让角色区凭空空掉。
        assertEquals(listOf("销售额"), s.roleColumns)
        assertFalse(s.roleLoading)
        assertNull(s.error)
    }

    @Test
    fun `同一份数据的第二次画像被账本拒绝，不会发第二次调用`() {
        val s = Stage()
        s.selectDataset("A")
        val before = s.roleCalls
        s.loadRoleColumns("A")
        assertEquals(before, s.roleCalls)
        assertEquals("roles-refuse", s.ops.last())
        assertTrue(s.error.orEmpty().contains("列画像还在拉"))
    }

    // ---------------------------------------------------------------- 报告：配置轮

    @Test
    fun `两份报告倒序回来，旧的关不掉新的正在分析也不覆盖报告`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        assertTrue(s.runAgentAnalysis())
        val first = s.openAnalysis()
        s.selectRole("利润")
        assertTrue(s.runAgentAnalysis())
        val second = s.openAnalysis()
        // 旧的那份先迟到：此刻新轮还在跑，它一个字都改不动。
        s.complete(first, "旧报告")
        assertTrue("旧结果不许把新轮的转圈关掉", s.agentRunning)
        assertNull("旧结果不许冒充当前轮的报告", s.report)
        assertEquals(listOf<String>(), s.archive)
        // 当前这一份回来才算数：转圈停、报告落地、自动归档进这一格（P1-1 的"本轮"就是这个意思）。
        s.complete(second, "新报告")
        assertFalse(s.agentRunning)
        assertEquals("报告 新报告", s.report?.report)
        assertEquals(listOf("新报告"), s.archive)
        assertEquals(
            listOf(
                "roles#1", "complete#1", "analyze#2", "analyze#3",
                "complete#2", "discard#2", "complete#3",
            ),
            s.ops,
        )
    }

    @Test
    fun `旧轮的失败不覆盖新轮状态，也不关掉新轮的正在分析`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        s.runAgentAnalysis()
        val first = s.openAnalysis()
        s.selectAgent("trend")
        s.runAgentAnalysis()
        val second = s.openAnalysis()
        // 旧的那份带着一句"超时"迟到：这句错此刻已经没有地方放了——新轮还在跑。
        s.completeFailure(first, "超时")
        assertTrue(s.agentRunning)
        assertNull("旧轮的失败不该出现在界面上", s.error)
        s.complete(second, "新报告")
        assertEquals("报告 新报告", s.report?.report)
        assertFalse(s.agentRunning)
    }

    @Test
    fun `同一份报告重复回写只归档一次`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        s.runAgentAnalysis()
        val tag = s.openAnalysis()
        s.complete(tag, "报告一")
        s.complete(tag, "报告一")
        assertEquals(listOf("报告一"), s.archive)
        assertTrue(s.ops.contains("discard#${tag.runId}"))
    }

    @Test
    fun `快慢两种顺序给出同一结论`() {
        // 同一串逻辑动作，只是网络把先后换了个个儿 ⇒ 终态必须一致，这才叫"以轮次为准"。
        val ordered = Stage()
        val reversed = Stage()
        for (s in listOf(ordered, reversed)) {
            s.selectDataset("A")
            s.complete(s.openRoles(), "销售额")
            s.runAgentAnalysis()
            s.selectRole("利润")
            s.runAgentAnalysis()
        }
        val old = ordered.tagsOf(RequestKind.Analysis)
        val young = reversed.tagsOf(RequestKind.Analysis)
        assertEquals(2, old.size)
        assertEquals(old.map { it.runId }, young.map { it.runId })
        ordered.complete(old[1], "快的那份")
        ordered.complete(old[0], "慢的那份")
        reversed.complete(young[0], "慢的那份")
        reversed.complete(young[1], "快的那份")
        assertEquals(ordered.report?.report, reversed.report?.report)
        assertEquals(ordered.archive, reversed.archive)
        assertEquals(listOf("快的那份"), ordered.archive)
        assertEquals("报告 快的那份", reversed.report?.report)
        assertFalse(reversed.agentRunning)
    }

    @Test
    fun `换角色期间旧报告返回，那一份已经不属于任何当前设置`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        s.runAgentAnalysis()
        val tag = s.openAnalysis()
        s.selectRole("利润")
        s.complete(tag, "旧角色算的")
        assertNull(s.report)
        assertEquals(listOf<String>(), s.archive)
        // 换角色不撤销代号，只让轮次失效：账本上还是那一枚，但它已经属于走过的那一轮。
        assertEquals(tag.runId, s.ids.openRun(RequestKind.Analysis)?.runId)
        assertTrue(s.lastDiscard.orEmpty(), s.lastDiscard.orEmpty().contains("轮"))
    }

    @Test
    fun `同一轮里点两次开始分析，第二次被拒绝且没有第二次调用`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        assertTrue(s.runAgentAnalysis())
        val calls = s.analysisCalls
        assertFalse("第二次必须被拒", s.runAgentAnalysis())
        assertEquals(calls, s.analysisCalls)
        assertTrue(s.error.orEmpty().contains("这一轮分析还在跑"))
        // 界面置灰只是给人看的：把 running 抹掉也照样拦得住——真正的锁在账本里。
        s.agentRunning = false
        assertFalse(s.runAgentAnalysis())
        assertEquals(calls, s.analysisCalls)
    }

    @Test
    fun `取消不是调用失败，但迟到的真结果仍然不落地`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        s.runAgentAnalysis()
        val tag = s.openAnalysis()
        s.cancel(tag)
        assertNull("取消不写错误：界面上没有用户没见过的一句错", s.error)
        assertTrue(s.runAgentAnalysis())
        val next = s.openAnalysis()
        // 取消 HTTP 不保证服务端也停了：这一枚即使回来也已经被更新的一枚取代。
        s.complete(tag, "取消后才到的")
        assertNull(s.report)
        assertEquals(listOf<String>(), s.archive)
        s.complete(next, "新一轮")
        assertEquals("报告 新一轮", s.report?.report)
        assertEquals(listOf("新一轮"), s.archive)
        assertTrue(s.ops.contains("discard#${tag.runId}"))
    }

    // ---------------------------------------------------------------- 追问：绑报告

    @Test
    fun `新一轮分析作废在途追问，旧回答不贴到新报告下面`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        s.runAgentAnalysis()
        s.complete(s.openAnalysis(), "第一份")
        assertTrue(s.askFollowup("哪个门店最好"))
        val followup = s.openFollowup()
        // 用户没等回答就又跑了一轮。
        s.runAfterRoleChange("利润")
        s.complete(s.openAnalysis(), "第二份")
        s.complete(followup, "上一份的回答")
        assertNull("旧追问的回答不能贴到新一轮报告下", s.answer)
        assertFalse(s.followupRunning)
        assertEquals(listOf("第一份", "第二份"), s.archive)
    }

    /** 换角色后再开一轮（换角色会作废旧轮，所以这里要连着做两件事）。 */
    private fun Stage.runAfterRoleChange(column: String) {
        selectRole(column)
        assertTrue(runAgentAnalysis())
    }

    @Test
    fun `追问绑定的是报告，不是此刻的下拉框`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        s.runAgentAnalysis()
        s.complete(s.openAnalysis(), "第一份")
        // 报告用的是 analyst，此刻下拉框已经换到 trend：问不了，就直说问不了。
        s.selectedAgentId = "trend"
        assertFalse(s.askFollowup("哪个门店最好"))
        assertEquals(0, s.followupCalls)
        assertTrue(s.error.orEmpty().contains("不是当前这轮选择的产物"))
        // 换回来之后能问，而且带出去的是**报告里那套设定**，不是此刻界面上的设定。
        s.selectedAgentId = "analyst"
        s.analysisChoices = mapOf("industry" to "制造")
        assertTrue(s.askFollowup(" 哪个门店最好 "))
        val params = s.sent.getValue(s.openFollowup())
        assertEquals("零售", params["industry"])
        assertEquals("哪个门店最好", params["question"])
        assertEquals("analyst", params["agentId"])
        assertEquals("A", params["datasetId"])
    }

    @Test
    fun `没有报告就没有可追问的东西`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        assertFalse(s.askFollowup("随便问点什么"))
        assertTrue(s.error.orEmpty().contains("还没有可追问的报告"))
        assertEquals(0, s.followupCalls)
    }

    @Test
    fun `同一条追问还在途时第二次被拒绝`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        s.runAgentAnalysis()
        s.complete(s.openAnalysis(), "第一份")
        assertTrue(s.askFollowup("第一问"))
        val calls = s.followupCalls
        assertFalse(s.askFollowup("第二问"))
        assertEquals(calls, s.followupCalls)
        assertTrue(s.error.orEmpty().contains("上一条追问还在等回答"))
    }

    // ---------------------------------------------------------------- 快照与闸

    @Test
    fun `分析参数取发起那一刻的快照，在途改目标不改这一轮发出去的东西`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        s.typeGoal("看门店")
        s.roleChoices = mapOf("metric" to "销售额")
        assertTrue(s.runAgentAnalysis())
        val tag = s.openAnalysis()
        val before = s.sent.getValue(tag).toString()
        // 分析期间用户改目标、改设定、改角色——这一轮实际发出去的东西一个字没变。
        s.agentGoal = "看品类"
        s.analysisChoices = mapOf("industry" to "制造")
        s.roleChoices = mapOf("metric" to "利润")
        assertEquals(before, s.sent.getValue(tag).toString())
        val params = s.sent.getValue(tag)
        assertEquals("看门店", params["goal"])
        assertEquals("零售", params["industry"])
        assertEquals("销售额", params["metric"])
        // 落地后的报告带的也是当时那个目标 ⇒ 界面据此说"这份报告用的还是旧目标"。
        s.complete(tag, "第一份")
        assertEquals("看门店", s.report?.goal)
        assertTrue(s.reportUsesOldGoal())
    }

    /** 与 [AppUiState.reportUsesOldGoal] 同一口径的派生判定。 */
    private fun Stage.reportUsesOldGoal(): Boolean =
        RunIdentityCoordinator.goalDiverged(report, agentGoal)

    @Test
    fun `目标改过之后标明旧报告，没改过就不标`() {
        val s = Stage()
        s.selectDataset("A")
        s.complete(s.openRoles(), "销售额")
        s.typeGoal("看门店")
        s.runAgentAnalysis()
        s.complete(s.openAnalysis(), "第一份")
        assertFalse("没改过就别挂提示", s.reportUsesOldGoal())
        s.typeGoal("  看门店  ")
        assertFalse("只差空白算同一个目标，不制造假提示", s.reportUsesOldGoal())
        s.typeGoal("看品类")
        assertTrue(s.reportUsesOldGoal())
        s.typeGoal("")
        assertTrue("把目标清空也是改了目标", s.reportUsesOldGoal())
    }

    @Test
    fun `有角色记忆才拦下开始分析，没有就按引擎自动挑选放行`() {
        // 这条数据有你确认过的角色，画像还在途 ⇒ 放任开跑等于默默换了口径，必须拦。
        val s = Stage()
        s.selectDataset("A")
        assertTrue(s.roleLoading)
        assertFalse(s.runAgentAnalysis())
        assertTrue(s.error.orEmpty().contains("等画像落地再开跑"))
        assertFalse("拦下的话也不许再指认已退役的引擎：${s.error}", s.error.orEmpty().contains("引擎"))
        assertEquals(0, s.analysisCalls)
        // 新数据（含样例一键动线）本来就没有角色记忆 ⇒ 按引擎自动挑选跑，拦它就是把动线堵死。
        val fresh = Stage()
        fresh.rememberedRoles = false
        fresh.selectDataset("A")
        assertTrue(fresh.roleLoading)
        assertTrue("没有角色记忆就别拦：这一轮按引擎自动挑选跑", fresh.runAgentAnalysis())
        assertEquals(1, fresh.analysisCalls)
        // 画像落地之后，有记忆的那条也放行。
        s.complete(s.openRoles(), "销售额")
        assertTrue(s.runAgentAnalysis())
    }

    @Test
    fun `数据集轮与配置轮各自递增`() {
        val s = Stage()
        s.selectDataset("A")
        val datasetRound = s.ids.datasetRound
        val selectionRound = s.ids.selectionRound
        s.selectAgent("trend")
        assertEquals(datasetRound, s.ids.datasetRound)
        assertEquals(selectionRound + 1, s.ids.selectionRound)
        s.selectDataset("B")
        assertEquals(datasetRound + 1, s.ids.datasetRound)
        assertEquals(selectionRound + 2, s.ids.selectionRound)
    }

    @Test
    fun `参数一次成型：没确认的角色与空目标都不发出去`() {
        val context = RunContext(
            tag = RequestTag(RequestKind.Analysis, 1, 7, "ds-1"),
            agentId = "analyst",
            reportMethod = "insight_agent_report",
            brief = mapOf("industry" to "零售"),
            roleChoices = mapOf("metric" to "销售额", "dimension" to "  "),
            goal = "  ",
        )
        assertEquals(
            mapOf("datasetId" to "ds-1", "agentId" to "analyst", "industry" to "零售", "metric" to "销售额"),
            context.params(),
        )
        val followup = FollowupContext(
            tag = RequestTag(RequestKind.Followup, 1, 8, "ds-1"),
            agentId = "analyst",
            followupMethod = "insight_agent_followup",
            brief = mapOf("industry" to "零售", "detail" to ""),
            question = "哪个门店最好",
        )
        // 空设定的值不传：传空串等于替引擎决定"这一项按空跑"。
        assertEquals(
            mapOf(
                "datasetId" to "ds-1",
                "agentId" to "analyst",
                "question" to "哪个门店最好",
                "industry" to "零售",
            ),
            followup.params(),
        )
    }

    /**
     * 追问快照要带得上"那一轮算的是哪件事"（D12 EX-07 第 6 步）。
     *
     * 三轴（industry/reportType/detail）只决定报告长什么样；目标与列角色决定算的是什么、
     * 用哪一列算。引擎重启后追问会重跑（D3-D-035 的进程内缓存口径），只带回三轴的那一次
     * 重跑换的是另一件事——抬头与提示词却还写着用户确认过的那一列。
     * 空值不发：留空 = 让那一轮按常规流程/自动挑选跑，传空串是替引擎决定口径。
     */
    @Test
    fun `追问带上一轮的目标与列角色，空值不发`() {
        val followup = FollowupContext(
            tag = RequestTag(RequestKind.Followup, 1, 9, "ds-1"),
            agentId = "analyst",
            followupMethod = "insight_agent_followup",
            brief = mapOf("industry" to "零售", "detail" to "详尽"),
            question = "走势怎么看",
            goal = "按门店看谁在走强",
            roles = mapOf("metric" to "销售额", "dimension" to "  ", "secondDimension" to ""),
        )
        val params = followup.params()
        assertEquals("按门店看谁在走强", params["goal"])
        assertEquals("销售额", params["metric"])
        assertTrue("只有空白的角色不发出去（界面那格选的是「自动」）", "dimension" !in params)
        assertTrue("空串角色不发出去：传空串等于替引擎决定按空跑", "secondDimension" !in params)
        val bare = FollowupContext(
            tag = RequestTag(RequestKind.Followup, 1, 10, "ds-1"),
            agentId = "analyst",
            followupMethod = "insight_agent_followup",
            brief = mapOf("industry" to "零售"),
            question = "整体再看看",
        )
        // 老调用方一条都不传也要能问：缺省就是"不带"，而不是带一个空目标去覆盖那一轮。
        val bareParams = bare.params()
        assertTrue("没给目标时不发 goal（发空串会盖掉那一轮的目标）", "goal" !in bareParams)
        assertTrue(
            "没给角色时一个角色参数都不发",
            listOf("metric", "dimension", "secondDimension", "dateColumn").none { it in bareParams },
        )
    }
}
