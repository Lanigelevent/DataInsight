package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.importSampleAndAnalyze

/** 造一份档案：只关心"它有没有声明出报告能力"，其余字段按引擎清单的形状给个合法值。 */
private fun agentProfile(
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

/**
 * 样例一键动线（D12 · EX-03，根因 D11 F03）的动作序列判据。
 *
 * 缺陷形状：数据集页的完成事件（`LaunchedEffect(state.sampleImportSucceeded)`）调的是
 * **发起导入**那颗回调，于是"导入成功 ⇒ 置位 ⇒ 又发起一次导入"。这一面原来只能靠读代码看出来，
 * 因为导入、分析、跳页三件事全焊在 Android 的 ViewModel 与 Compose 里。抽成
 * [SampleFlowCoordinator] 之后，假世界按类型数动作次数，一次点击到底是 1 次还是 2 次当场见分晓。
 *
 * 口径与引擎生命周期那组测试一致（该组随批 CT-1-f 运行面退役）：**动作序列（`ops`）是唯一权威**——每条字符串就一次真实动作，
 * 断言不看"大概到了哪个状态"；期望序列写在这把外部尺子里，而不是被测模块里（D3-D-045）。
 */
class SampleFlowTest {

    // ---------------------------------------------------------------- 假世界

    /**
     * AppViewModel + 数据集页的最小明细副本：只做三件事——发起导入、交接给智能体、消费完成事件跳页。
     *
     * 三个计数器 [imports] / [analyses] / [navigations] 就是验收口径本身
     * （「一次动作至多一轮分析、一条归档、一跳导航」），[ops] 记下顺序。
     */
    private class Stage(
        var agents: List<AgentProfile> = listOf(agentProfile("insight_agent")),
        /** 假引擎的回写内容：（数据集编号, 失败原因）。 */
        var outcome: Pair<String?, String?> = "ds-sample" to null,
    ) {
        val flow = SampleFlowCoordinator { agents }
        val ops = mutableListOf<String>()
        var imports = 0
        var analyses = 0
        var navigations = 0
        var error: String? = null
        var succeeded = false

        /** 按钮的 onClick：`AppRoot` 里 `onSampleAnalyze = viewModel::importSampleAndAnalyze` 的形状。 */
        fun tap() {
            when (val step = flow.userTapped()) {
                is SampleStep.StartImport -> {
                    imports += 1
                    ops += "import#${step.generation}"
                    settle(flow.importReturned(step.generation, outcome.first, outcome.second))
                }
                is SampleStep.Ignore -> ops += "tap-ignored"
                else -> ops += "tap-unexpected($step)"
            }
        }

        /** 导入回写的落地：与 AppViewModel 里的 `when (step)` 一一对应。 */
        private fun settle(step: SampleStep) {
            when (step) {
                is SampleStep.HandoffToAgent -> {
                    ops += "select:${step.datasetId}"
                    ops += "agent:${step.agentId}"
                    analyses += 1
                    ops += "analyze"
                    error = null
                    succeeded = true
                }
                is SampleStep.StayWithError -> {
                    error = step.reason
                    succeeded = false
                    ops += "stay"
                }
                is SampleStep.Ignore -> ops += "return-ignored"
                else -> ops += "return-unexpected($step)"
            }
        }

        /** 完成事件的**正确**接法：只问协调器要一跳，绝不回指 [tap]。 */
        fun complete() {
            if (!succeeded) {
                ops += "complete-noop"
                return
            }
            if (flow.handoffConsumed() is SampleStep.NavigateOnce) {
                navigations += 1
                ops += "navigate"
            }
            succeeded = false
        }

        /** 缺陷形状（D11 F03）：完成事件回调又指回「开始导入」。用来证明阶段锁真的拦得住。 */
        fun completeWithOldWiring() {
            if (!succeeded) return
            succeeded = false
            tap()
        }
    }

    // ---------------------------------------------------------------- ① 成功：三类动作各一次

    @Test
    fun `一次点击只导入一次、只开一轮分析、只跳一次页`() {
        val s = Stage()
        s.tap()
        s.complete()
        assertEquals(listOf("import#1", "select:ds-sample", "agent:insight_agent", "analyze", "navigate"), s.ops)
        assertEquals(1, s.imports)
        assertEquals(1, s.analyses)
        assertEquals(1, s.navigations)
        assertNull(s.error)
        // 锁在交接完成后放回空闲：用户可以真的再点一次（那是新一轮，不是重放）。
        assertEquals(SamplePhase.Idle, s.flow.phase)
    }

    @Test
    fun `完成事件即使被错接回开始导入，也只有一次导入（D11 F03 的缺陷形状）`() {
        val s = Stage()
        s.tap()
        // 旧写法：LaunchedEffect 里调 onSampleAnalyze —— 于是成功之后又"点"了一次开始导入。
        s.completeWithOldWiring()
        s.completeWithOldWiring()
        assertEquals("完成事件回指导入 ⇒ 导入次数必须仍然是 1", 1, s.imports)
        assertEquals(1, s.analyses)
        assertEquals(0, s.navigations)
        assertEquals(
            "第二轮被阶段锁拒在门外（一次点击 ⇒ 一轮流程）",
            listOf("import#1", "select:ds-sample", "agent:insight_agent", "analyze"),
            s.ops.filterNot { it == "tap-ignored" },
        )
    }

    // ---------------------------------------------------------------- ② 失败：留在原页，不跳页，锁释放

    @Test
    fun `导入失败留在原页：不选数据、不开分析、不跳页，按钮恢复可用`() {
        val s = Stage(outcome = null to "引擎拒绝：表头没有可用列")
        s.tap()
        s.complete()
        assertEquals(listOf("import#1", "stay", "complete-noop"), s.ops)
        assertEquals(0, s.analyses)
        assertEquals(0, s.navigations)
        assertEquals("引擎拒绝：表头没有可用列", s.error)
        assertEquals("失败分支必须释放锁", SamplePhase.Idle, s.flow.phase)
        // 用户可以立刻重试一次，而且重试是**新的一轮**（代号推进）。
        s.outcome = "ds-sample" to null
        s.tap()
        assertEquals(
            listOf("import#1", "stay", "complete-noop", "import#2", "select:ds-sample", "agent:insight_agent", "analyze"),
            s.ops,
        )
        assertEquals(2, s.imports)
    }

    // ---------------------------------------------------------------- ③ 缺编号：不伪成功

    @Test
    fun `导入成功但没有数据集编号时不开空调用`() {
        val s = Stage(outcome = "" to null)
        s.tap()
        s.complete()
        assertEquals(0, s.analyses)
        assertEquals(0, s.navigations)
        assertEquals(listOf("import#1", "stay", "complete-noop"), s.ops)
        assertTrue("缺编号要说清原因而不是静默成功：${s.error}", s.error?.contains("没有返回数据集编号") == true)
        assertEquals(SamplePhase.Idle, s.flow.phase)
    }

    @Test
    fun `编号两侧的空格不算缺编号，交接时交出去的是去掉空格的编号`() {
        val blank = SampleFlowCoordinator { listOf(agentProfile("insight_agent")) }
        blank.userTapped()
        val blankStep = blank.importReturned(1, "   ", null)
        assertTrue("纯空白编号按缺编号处理：$blankStep", blankStep is SampleStep.StayWithError)
        val flow = SampleFlowCoordinator { listOf(agentProfile("insight_agent")) }
        flow.userTapped()
        assertEquals(SampleStep.HandoffToAgent("ds-9", "insight_agent"), flow.importReturned(1, "  ds-9  ", null))
    }

    // ---------------------------------------------------------------- ④ 档案：按声明选，不硬编码

    @Test
    fun `冷启动按声明挑能报告的档案，不按 id 猜、不按到场顺序猜`() {
        val agents = listOf(
            agentProfile("zzz_reporter"),
            agentProfile("aaa_no_report", reportMethod = ""),
            agentProfile("mmm_reporter"),
        )
        assertEquals(
            "同一份清单每次选到同一份（按 id 定序），且跳过没有报告能力的档案",
            "mmm_reporter",
            SampleFlowCoordinator.pickReportableAgent(agents)?.id,
        )
        assertNull(
            "全都不能报告 ⇒ 返回 null，由界面说原因，不硬塞一份",
            SampleFlowCoordinator.pickReportableAgent(listOf(agentProfile("solo", reportMethod = ""))),
        )
        assertNull(SampleFlowCoordinator.pickReportableAgent(emptyList()))
    }

    @Test
    fun `没有可报告档案时给原因、不跳页、不启动分析`() {
        val s = Stage(agents = emptyList())
        s.tap()
        s.complete()
        assertEquals(0, s.analyses)
        assertEquals(0, s.navigations)
        assertEquals(listOf("import#1", "stay", "complete-noop"), s.ops)
        assertTrue("清单没拉到要说清：${s.error}", s.error?.contains("智能体清单还没拉到") == true)
        assertFalse("原因不许指认已退役的引擎：${s.error}", s.error?.contains("引擎") == true)
    }

    @Test
    fun `清单里全是不能报告的档案时，原因写明几份而不是空泛失败`() {
        val s = Stage(agents = listOf(agentProfile("a", reportMethod = ""), agentProfile("b", reportMethod = "")))
        s.tap()
        assertTrue("原因要说「2 份档案都没声明出报告能力」：${s.error}", s.error?.contains("2 份档案都没声明出报告能力") == true)
        assertEquals(0, s.navigations)
        assertEquals(0, s.analyses)
    }

    // ---------------------------------------------------------------- ⑤ 快速双击：只发起一次

    @Test
    fun `导入在途时的第二次点击被阶段锁拒掉，不产生第二轮导入`() {
        val flow = SampleFlowCoordinator { listOf(agentProfile("insight_agent")) }
        assertEquals(SampleStep.StartImport(1), flow.userTapped())
        val second = flow.userTapped()
        assertTrue("在途时再点必须 Ignore：$second", second is SampleStep.Ignore)
        assertTrue((second as SampleStep.Ignore).reason.contains("还在途"))
        assertEquals("拒绝不推进代号", 1, flow.generation)
        assertEquals(SamplePhase.Importing, flow.phase)
    }

    @Test
    fun `等待交接期间的点击也被拒：完成事件绝不变成第二次导入`() {
        val flow = SampleFlowCoordinator { listOf(agentProfile("insight_agent")) }
        flow.userTapped()
        flow.importReturned(1, "ds-1", null)
        assertEquals(SamplePhase.AwaitingHandoff, flow.phase)
        val again = flow.userTapped()
        assertTrue("等待交接时再点必须 Ignore：$again", again is SampleStep.Ignore)
        assertTrue((again as SampleStep.Ignore).reason.contains("完成事件不再发起导入"))
    }

    // ---------------------------------------------------------------- ⑥ 返回 / ⑦ 重组：导航只给一次

    @Test
    fun `返回数据集页不重发导航：第二次消费事件只剩空转`() {
        val s = Stage()
        s.tap()
        s.complete()
        // 从能力页返回：succeeded 已被消费，effect 再跑也只是空转。
        s.complete()
        assertEquals(1, s.navigations)
        assertEquals(
            listOf("import#1", "select:ds-sample", "agent:insight_agent", "analyze", "navigate", "complete-noop"),
            s.ops,
        )
    }

    @Test
    fun `重组把同一个完成事件重放两次也只跳一次页`() {
        val flow = SampleFlowCoordinator { listOf(agentProfile("insight_agent")) }
        flow.userTapped()
        flow.importReturned(1, "ds-1", null)
        val first = flow.handoffConsumed()
        assertTrue("第一次消费拿到跳页：$first", first is SampleStep.NavigateOnce)
        assertEquals("跳的是这一轮的编号与档案", SampleStep.NavigateOnce("ds-1", "insight_agent"), first)
        val replay = flow.handoffConsumed()
        assertTrue("重放必须拿不到第二跳：$replay", replay is SampleStep.Ignore)
        assertEquals(SamplePhase.Idle, flow.phase)
    }

    @Test
    fun `导入在途时问导航要不到：没交接就不许跳页`() {
        val flow = SampleFlowCoordinator { listOf(agentProfile("insight_agent")) }
        flow.userTapped()
        val early = flow.handoffConsumed()
        assertTrue("在途就跳页必须是 Ignore：$early", early is SampleStep.Ignore)
        assertTrue((early as SampleStep.Ignore).reason.contains("导入还没回来"))
    }

    // ---------------------------------------------------------------- 迟到回写：代号对不上什么都不做

    @Test
    fun `迟到的旧轮回写不改状态、不二次交接、不释放当前锁`() {
        val flow = SampleFlowCoordinator { listOf(agentProfile("insight_agent")) }
        flow.userTapped()
        // 假想一条**更旧**的回写晚到：代号对不上就一条状态也不改。
        val stale = flow.importReturned(0, "ds-stale", null)
        assertTrue("代号对不上必须 Ignore：$stale", stale is SampleStep.Ignore)
        assertTrue((stale as SampleStep.Ignore).reason.contains("迟到或重复"))
        assertEquals("迟到的回写不能把在途的锁放开", SamplePhase.Importing, flow.phase)
        assertEquals(SampleStep.HandoffToAgent("ds-1", "insight_agent"), flow.importReturned(1, "ds-1", null))
    }

    @Test
    fun `同一轮的重复回写只交接一次`() {
        val flow = SampleFlowCoordinator { listOf(agentProfile("insight_agent")) }
        flow.userTapped()
        assertEquals(SampleStep.HandoffToAgent("ds-1", "insight_agent"), flow.importReturned(1, "ds-1", null))
        val twice = flow.importReturned(1, "ds-1", null)
        assertTrue("阶段已离开在途 ⇒ 第二次回写必须 Ignore：$twice", twice is SampleStep.Ignore)
    }

    @Test
    fun `失败原因与编号同时在场时以失败为准，不拿编号去交接`() {
        val flow = SampleFlowCoordinator { listOf(agentProfile("insight_agent")) }
        flow.userTapped()
        assertEquals(SampleStep.StayWithError("部分列没能落盘"), flow.importReturned(1, "ds-1", "部分列没能落盘"))
        assertTrue("失败已释放锁，第二次消费拿不到跳页", flow.handoffConsumed() is SampleStep.Ignore)
    }

    /** EX-11 第 3 步点名的三种导航守卫负测之一：**断完成导航**。
     *  另两种（重接导入、去消费事件）各有上面的用例，这条原来没有离线行为测试——
     *  界面少了消费者时，产品语义是"停在数据集页，看不见自己刚跑出来的报告"，
     *  而这句只能靠动作序列说清：导入与分析照样各一次，导航**零次**。
     *  顺带钉住另一头：断掉的是消费，不是锁——那唯一一跳还留在协调器里，接回来仍恰好一次。 */
    @Test
    fun `完成事件没人消费时一次都不跳页，但那唯一一跳不会被凭空吃掉`() {
        val s = Stage()
        s.tap()
        assertEquals(listOf("import#1", "select:ds-sample", "agent:insight_agent", "analyze"), s.ops)
        assertEquals(1, s.imports)
        assertEquals(1, s.analyses)
        assertEquals("没人消费完成事件 ⇒ 一跳也不许凭空记上", 0, s.navigations)
        // 把消费者接回来：还是恰好一跳，重放要不出第二跳（与 `重组把同一个完成事件重放两次` 同一口径）。
        s.complete()
        assertEquals(1, s.navigations)
        s.complete()
        assertEquals("重放不能再要出第二跳", 1, s.navigations)
        assertEquals(listOf("import#1", "select:ds-sample", "agent:insight_agent", "analyze", "navigate", "complete-noop"), s.ops)
    }
}
