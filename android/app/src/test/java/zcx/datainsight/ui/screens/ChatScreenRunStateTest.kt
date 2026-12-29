package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runner.RunWith
import org.junit.runners.model.Statement
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import zcx.datainsight.AppUiState
import zcx.datainsight.AppViewModel
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.InProcessReports
import zcx.datainsight.platform.InProcessRunContext
import zcx.datainsight.platform.ReportHighlight
import zcx.datainsight.platform.evidence.ReportEvidenceBuilder
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.agent.AgentProgress
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ColumnRoles
import zcx.datainsight.platform.agent.DeterministicNarration
import zcx.datainsight.platform.agent.FactLedgerBuilder
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.RestoredMessage
import zcx.datainsight.platform.RestoredSession
import zcx.datainsight.ui.DataInsightTheme

/**
 * S1-4 与批次C 的真实渲染取证（路线 S1-4 验收：受控客户端覆盖运行/取消/异常；S5 第 1 项：不只 grep 源码）。
 *
 * 用**受控状态**驱动真的 ChatScreen 渲染：不需要模型授权，也不把"不使用 AI 模型毫秒级完成"当成运行态证据。
 * 设备侧那两格仍是 NOT_RUN（见 s5-quality 记录），本件是另一条独立证据。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ChatScreenRunStateTest {
    val compose = createComposeRule()

    /* Compose 的测试宿主是 androidx.activity.ComponentActivity，而产品清单里没有它
     * （也不该为测试往分发清单里塞一颗空 Activity）。这里只在 Robolectric 的影子包里登记，
     * 让 ActivityScenario 解析得到——APK 的清单一个字节都不动。
     * 必须用 RuleChain 排在 compose 规则**外层**：JUnit 的 @Before 晚于 @Rule 的 before()，
     * 而 ActivityScenario 正是在 compose 规则的 before() 里启动宿主的（首跑就是这么红的）。 */
    private val hostRule = object : TestRule {
        override fun apply(base: Statement, description: Description): Statement =
            object : Statement() {
                override fun evaluate() {
                    val app = ApplicationProvider.getApplicationContext<Application>()
                    val component = ComponentName(app, ComponentActivity::class.java)
                    Shadows.shadowOf(app.packageManager).addActivityIfNotPresent(component)
                    base.evaluate()
                }
            }
    }

    @get:Rule
    val chain: TestRule = RuleChain.outerRule(hostRule).around(compose)

    private val dataset = DatasetSummary(
        datasetId = "ds-1",
        name = "销售表",
        rows = 12,
        columns = 3,
        importedAt = 0L,
        hasTime = false,
    )

    private fun reportOf(datasetId: String) = AgentReport(
        agentId = "a1",
        agentName = "分析智能体",
        datasetId = datasetId,
        datasetName = "销售表",
        goal = "",
        report = "# 结论\n\n正文一句。",
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = false,
        highlights = listOf(ReportHighlight("结论", "正文一句。")),
        generatedAt = "2026-11-19 10:00",
    )

    private fun sampleReportOf(datasetId: String): AgentReport {
        val sample = datasetFromParsed(
            AppViewModel.SAMPLE_NAME,
            0L,
            Csv.parseDelimited(AppViewModel.SAMPLE_CSV),
        )
        val ledger = FactLedgerBuilder.build(sample, ColumnRoles())
        return InProcessReports.narrated(
            DeterministicNarration.of(ledger, null),
            ledger,
            InProcessRunContext(
                datasetId = datasetId,
                goal = "",
                generatedAt = "2026-11-27 00:00",
                brief = emptyMap(),
                model = "",
                plan = ChannelPlan.Deterministic("没选模型通道"),
                roles = emptyMap(),
                rolesSource = "auto",
            ),
            reason = null,
            evidence = ReportEvidenceBuilder.deterministic(
                sample,
                DatasetIdentity(datasetId, "a".repeat(64)),
                ledger,
            ),
        )
    }

    private val sampleDataset = dataset.copy(
        name = AppViewModel.SAMPLE_NAME,
        rows = 12,
        columns = 5,
    )

    private fun render(
        state: AppUiState,
        onStop: () -> Unit = {},
        sessionId: String? = null,
        restored: RestoredSession? = null,
        dataset: DatasetSummary = this.dataset,
    ) {
        render({ state }, onStop, sessionId, restored, dataset)
    }

    private fun render(
        state: () -> AppUiState,
        onStop: () -> Unit = {},
        sessionId: String? = null,
        restored: RestoredSession? = null,
        dataset: DatasetSummary = this.dataset,
    ) {
        compose.setContent {
            DataInsightTheme {
                ChatScreen(
                    state = state(),
                    dataset = dataset,
                    actions = ChatActions(
                        onBack = {},
                        onSelectAnalysisOption = { _, _ -> },
                        onGoalChange = {},
                        onRun = {},
                        onStop = onStop,
                        onAsk = {},
                        onSelectModel = {},
                        onOpenSettings = {},
                        onExportReport = { _, _ -> },
                    ),
                    session = ChatSession(sessionId = sessionId, restored = restored),
                )
            }
        }
    }

    /* LazyColumn 不组成视口外的项：屏外那句连语义树都不在，assertExists 会假红。
     * 要断言"够得着"就先让列表滚到它，再断言可见。 */
    private fun reveal(text: String, substring: Boolean = false) {
        compose.onNode(hasScrollAction()).performScrollToNode(hasText(text, substring = substring))
    }

    @Test
    fun running_showsStopOutsideSettings_andClickReachesOnStop() {
        var stops = 0
        // 有报告 ⇒ 进页自动贴底，设置气泡可能已被滚出视口（LazyColumn 连项都不组成）；
        // 停止条在 LazyColumn **之外**，所以它必须仍然可见可点——这正是"不展开设置也停得下来"。
        render(
            AppUiState(
                agentRunning = true,
                agentReport = reportOf("ds-1"),
                selectedDatasetId = "ds-1",
            ),
            onStop = { stops += 1 },
        )
        compose.onNodeWithText("停止").assertIsDisplayed().performClick()
        assertEquals(1, stops)
    }

    @Test
    fun idle_hasNoStopStrip() {
        render(AppUiState(agentReport = reportOf("ds-1"), selectedDatasetId = "ds-1"))
        compose.onNodeWithText("停止").assertDoesNotExist()
    }

    @Test
    fun reportArrival_scrollsToReportHeader_notLastItem() {
        /* D-109：空态一键/新报告到达时，报告卡顶部（自动调用）与紧随的「分析要点」必须同屏；
         * 旧逻辑只在 atBottom 时滚最后一项，空态起点一格都不滚（真机第四轮 D-109 的现场）。 */
        render(AppUiState(agentReport = reportOf("ds-1"), selectedDatasetId = "ds-1"))
        compose.waitForIdle()
        compose.onAllNodesWithText("报告正文", substring = true).onFirst().assertIsDisplayed()
        compose.onNodeWithText("分析要点").assertDoesNotExist()
        compose.onNodeWithText("过程与口径", substring = true).performClick()
        compose.onNodeWithText("分析要点").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w369dp-h822dp-port")
    fun builtInSampleReport_showsIdentityStepsAndHighlightsTogether() {
        val report = sampleReportOf("ds-1")
        render(
            AppUiState(agentReport = report, selectedDatasetId = "ds-1"),
            dataset = sampleDataset,
        )
        compose.waitForIdle()
        compose.onNodeWithText(report.headline).assertIsDisplayed()
        compose.onAllNodesWithText("报告正文", substring = true).onFirst().assertIsDisplayed()
        compose.onNodeWithText("分析要点").assertDoesNotExist()
        compose.onNodeWithText("过程与口径", substring = true).performClick()
        compose.onNodeWithText("分析要点").assertIsDisplayed()
        reveal("数字证据：Verified", substring = true)
        compose.onNodeWithText("数字证据：Verified", substring = true).assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w369dp-h822dp-port")
    fun builtInSampleReportArrival_scrollsToIdentityStepsAndHighlightsTogether() {
        val state = mutableStateOf(
            AppUiState(
                agentRunning = true,
                agentProgress = AgentProgress("analyzing", done = 1, total = 2, title = "初稿"),
                selectedDatasetId = "ds-1",
            ),
        )
        render({ state.value }, dataset = sampleDataset)
        compose.runOnIdle {
            state.value = AppUiState(agentReport = sampleReportOf("ds-1"), selectedDatasetId = "ds-1")
        }
        compose.waitForIdle()
        compose.onNodeWithText(state.value.agentReport?.headline.orEmpty()).assertIsDisplayed()
        compose.onAllNodesWithText("报告正文", substring = true).onFirst().assertIsDisplayed()
        compose.onNodeWithText("分析要点").assertDoesNotExist()
        compose.onNodeWithText("过程与口径", substring = true).performClick()
        compose.onNodeWithText("分析要点").assertIsDisplayed()
    }

    @Test
    fun agentError_isVisibleWithoutOpeningSettings() {
        render(
            AppUiState(
                agentError = "报告生成被语义校验闸拒绝：测试原因",
                selectedDatasetId = "ds-1",
            ),
            dataset = sampleDataset,
        )
        compose.onNodeWithText("操作失败：报告生成被语义校验闸拒绝：测试原因").assertIsDisplayed()
    }

    @Test
    fun agentErrorArrival_isFollowedIntoView_withoutOpeningSettings() {
        val state = mutableStateOf(
            AppUiState(
                agentRunning = true,
                agentProgress = AgentProgress("analyzing", done = 1, total = 2, title = "初稿"),
                selectedDatasetId = "ds-1",
            ),
        )
        render({ state.value }, dataset = sampleDataset)
        compose.runOnIdle {
            state.value = AppUiState(
                agentError = "报告生成被语义校验闸拒绝：运行中转失败",
                selectedDatasetId = "ds-1",
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText("操作失败：报告生成被语义校验闸拒绝：运行中转失败").assertIsDisplayed()
    }

    @Test
    fun agentErrorArrival_fromScrolledChat_isFollowedIntoView() {
        val state = mutableStateOf(AppUiState(selectedDatasetId = "ds-1"))
        val restored = RestoredSession(
            id = "s1",
            datasetId = "ds-1",
            messages = (1..30).map { RestoredMessage("user", "消息$it") },
            reportId = null,
        )
        render({ state.value }, sessionId = "s1", restored = restored)
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("消息20"))
        compose.runOnIdle {
            state.value = AppUiState(
                followupError = "长会话中途掉线",
                selectedDatasetId = "ds-1",
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText("追问失败：长会话中途掉线").assertIsDisplayed()
        compose.onNodeWithText("重试").assertIsDisplayed()
    }

    @Test
    fun agentError_withReport_isFollowedIntoView() {
        render(
            AppUiState(
                agentReport = reportOf("ds-1"),
                followupError = "连接中断",
                selectedDatasetId = "ds-1",
            ),
        )
        compose.onNodeWithText("追问失败：连接中断").assertIsDisplayed()
        compose.onNodeWithText("重试").assertIsDisplayed()
    }

    @Test
    fun running_streamText_isHiddenBehindProgress() {
        render(
            AppUiState(
                agentRunning = true,
                agentStreamText = "内部推理不应直接展示",
                selectedDatasetId = "ds-1",
            ),
        )
        reveal("正在生成报告正文…")
        compose.onNodeWithText("正在生成报告正文…").assertIsDisplayed()
        compose.onNodeWithText("内部推理不应直接展示").assertDoesNotExist()
    }

    @Test
    fun running_agentProgress_isComposedIntoTheFlow() {
        render(
            AppUiState(
                agentRunning = true,
                agentProgress = AgentProgress("analyzing", done = 1, total = 2, title = "初稿"),
                selectedDatasetId = "ds-1",
            ),
        )
        reveal("正在分析 · 第 1/2 章：初稿")
        compose.onNodeWithText("正在分析 · 第 1/2 章：初稿").assertIsDisplayed()
    }

    @Test
    fun running_processBubble_defaultCollapsedSummary_andFullReasoningOnDemand() {
        val tail = "推理尾部标记-只在展开全部后出现"
        val reasoning = "先核对数字与锚点。" + "中间推理内容。".repeat(40) + tail
        val trace = zcx.datainsight.platform.agent.RunTrace(
            runId = "run-1",
            stage = "撰写",
            done = 1,
            total = 2,
            title = "概述",
            calls = listOf(
                zcx.datainsight.platform.agent.CallTrace(
                    id = 1,
                    model = "hy4-flash",
                    stage = "撰写",
                    tokens = 123,
                    elapsedMs = 456,
                    reasoning = reasoning,
                ),
            ),
        )
        render(
            AppUiState(
                agentRunning = true,
                agentProgress = AgentProgress("analyzing", done = 1, total = 2, title = "概述", trace = trace),
                selectedDatasetId = "ds-1",
            ),
        )
        reveal("展开分析过程")
        compose.onNodeWithText("展开分析过程").assertIsDisplayed()
        compose.onAllNodesWithText(tail, substring = true).fetchSemanticsNodes().let { assertTrue(it.isEmpty()) }
        compose.onNodeWithText("展开分析过程").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("调用 1 次 · 重试 0 · 已记录 123 tokens").assertExists()
        compose.onNodeWithText("推理摘录（默认折叠）").assertExists()
        assertTrue(compose.onAllNodesWithText(tail, substring = true).fetchSemanticsNodes().isEmpty())
        reveal("展开全部推理", substring = true)
        compose.onNodeWithText("展开全部推理", substring = true).performClick()
        compose.waitForIdle()
        compose.onNodeWithText(tail, substring = true).assertExists()
        compose.onNodeWithText("收起推理").assertExists()
    }

    @Test
    fun reportDiagnostics_defaultCollapsedSummaryLine_andExpandShowsFullReasoning() {
        val full = "推理过程：捕获 1 次调用 / 18 字（默认折叠，展开看全文）\n\n── 调用 1 · 撰写 · hy4-flash ──\n先核对数字，再给结论。"
        val report = reportOf("ds-1").copy(diagnostics = full)
        render(AppUiState(agentReport = report, selectedDatasetId = "ds-1"))
        reveal("推理过程：捕获 1 次调用", substring = true)
        compose.onNodeWithText("推理过程：捕获 1 次调用", substring = true).assertIsDisplayed()
        compose.onNodeWithText("先核对数字，再给结论。").assertDoesNotExist()
        compose.onNode(hasClickAction() and hasText("推理过程：捕获 1 次调用", substring = true)).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("先核对数字，再给结论。", substring = true).assertExists()
    }

    @Test
    fun runError_isFollowedIntoView_withoutOpeningSettings() {
        render(
            AppUiState(
                agentReport = reportOf("ds-1"),
                runError = "网络断了",
                selectedDatasetId = "ds-1",
            ),
        )
        // 失败那条必须自己被滚进视口：贴底跟随的项数若漏算它，用户看到的还是报告尾。
        compose.onNodeWithText("上一次执行失败：网络断了").assertIsDisplayed()
    }

    @Test
    fun stopped_isFollowedIntoView() {
        render(
            AppUiState(
                agentReport = reportOf("ds-1"),
                agentStopped = "这一轮已停止，没有结果",
                selectedDatasetId = "ds-1",
            ),
        )
        compose.onNodeWithText("这一轮已停止，没有结果").assertIsDisplayed()
    }

    @Test
    fun `followupRunning 时气泡渲染增量文本 而不是固定占位`() {
        render(
            AppUiState(
                agentReport = reportOf("ds-1"),
                followupRunning = true,
                followupStreamText = "第一段增量文本",
                selectedDatasetId = "ds-1",
            ),
        )
        /* 增量文本必须真的被渲染出来；旧写法只摆固定占位，这条会红。
         * 气泡在列表末尾，LazyColumn 不组视口外的项 ⇒ 先滚到它再断言可见。 */
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("第一段增量文本"))
        compose.onNodeWithText("第一段增量文本").assertIsDisplayed()
    }

    @Test
    fun followupRunning_composerStopReachesOnStop() {
        var stops = 0
        render(
            AppUiState(
                agentReport = reportOf("ds-1"),
                followupRunning = true,
                followupStreamText = "正在组织回答",
                selectedDatasetId = "ds-1",
            ),
            onStop = { stops += 1 },
        )
        compose.onNodeWithText("停止").assertIsDisplayed().performClick()
        assertEquals(1, stops)
    }

    @Test
    fun reportOfAnotherDataset_isNotShownHere() {
        render(
            AppUiState(
                agentReport = reportOf("ds-2"),
                selectedDatasetId = "ds-1",
            ),
        )
        // 全局最近一轮属于别的记录 ⇒ 这条聊天仍是"待开始"，不摆别人的报告。
        compose.onNodeWithText("待开始").assertExists()
    }

    @Test
    fun restoredSession_showsMessagesAndReadOnlyArchive() {
        val archive = ArchivedReport(
            id = "r1",
            savedAt = 0L,
            title = "分析智能体 · 销售表",
            subtitle = "不使用 AI 模型",
            markdown = "## 分析要点\n\n- 生成时间：2026-11-19\n\n**结论**：一句。",
        )
        render(
            AppUiState(reportHistory = listOf(archive), selectedDatasetId = "ds-1"),
            sessionId = "s1",
            restored = RestoredSession(
                id = "s1",
                datasetId = "ds-1",
                messages = listOf(RestoredMessage("user", "问题一"), RestoredMessage("assistant", "回答一")),
                reportId = "r1",
            ),
        )
        compose.onNodeWithText("问题一").assertExists()
        compose.onNodeWithText("回答一").assertExists()
        compose.onNodeWithText("历史归档（只读）", substring = true).assertExists()
        // 阅读版：标题去标记；裸标记不许出现在这一屏。
        compose.onNodeWithText("分析要点").assertExists()
        compose.onNodeWithText("## 分析要点", substring = true).assertDoesNotExist()
    }

    @Test
    fun restoredSession_loadingAndError_eachSaysItsOwn() {
        render(
            AppUiState(sessionViewLoading = true, selectedDatasetId = "ds-1"),
            sessionId = "s1",
        )
        reveal("正在读取这段会话…")
        compose.onNodeWithText("正在读取这段会话…").assertIsDisplayed()
    }

    @Test
    fun restoredSession_unreadableShowsError() {
        render(
            AppUiState(sessionViewError = "这份会话读不出：文件坏了", selectedDatasetId = "ds-1"),
            sessionId = "s1",
        )
        reveal("这份会话读不出：文件坏了")
        compose.onNodeWithText("这份会话读不出：文件坏了").assertIsDisplayed()
    }

    @Test
    fun followupDiagnostics_defaultFoldedAndExpandable() {
        val answer = zcx.datainsight.platform.AgentAnswer(
            agentId = "a1",
            agentName = "分析智能体",
            datasetId = "ds-1",
            datasetName = "销售表",
            question = "再看看",
            answer = "回答正文",
            reused = false,
            rerun = false,
            calls = 0,
            failed = 0,
            generatedAt = "2026-11-28 12:00",
            diagnostics = "模型原始稿",
        )
        render(AppUiState(selectedDatasetId = "ds-1", followupAnswer = answer))
        reveal("过程与调试信息", substring = true)
        compose.onNodeWithText("模型原始稿").assertDoesNotExist()
        compose.onNode(hasClickAction() and hasText("过程与调试信息", substring = true)).performClick()
        compose.onNodeWithText("模型原始稿").assertExists()
    }

    @Test
    fun followupEvidence_lineIsVisibleAndHonest() {
        val answer = zcx.datainsight.platform.AgentAnswer(
            agentId = "a1",
            agentName = "分析智能体",
            datasetId = "ds-1",
            datasetName = "销售表",
            question = "再看看",
            answer = "回答正文",
            reused = false,
            rerun = false,
            calls = 0,
            failed = 0,
            generatedAt = "2026-11-28 12:00",
            evidence = zcx.datainsight.platform.evidence.ReportEvidenceBuilder.followup(
                zcx.datainsight.platform.agent.DatasetIdentity("ds-1", "a".repeat(64)),
                "r1",
                "原报告",
            ),
        )
        render(AppUiState(selectedDatasetId = "ds-1", followupAnswer = answer))
        reveal("数字证据", substring = true)
        compose.onNodeWithText("数字证据", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Insufficient", substring = true).assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w369dp-h822dp-port")
    fun 首屏常驻模型与开始分析_高级设定默认收起可展开() {
        val profile = zcx.datainsight.platform.agent.InProcessAgents.profile()
        render(
            AppUiState(
                selectedDatasetId = "ds-1",
                agents = listOf(profile),
                selectedAgentId = profile.id,
            ),
            dataset = sampleDataset,
        )
        compose.onNodeWithText("开始分析").assertIsDisplayed()
        compose.onNodeWithText("不使用 AI 模型（按固定规则计算）").assertIsDisplayed()
        compose.onNodeWithText("当前未接入 AI 模型", substring = true).assertIsDisplayed()
        compose.onNodeWithText("分析设定").assertDoesNotExist()
        compose.onNodeWithText("改设置").assertIsDisplayed().performClick()
        compose.onNodeWithText("分析设定").assertExists()
        compose.onNodeWithText("收起设置").assertExists()
    }

    @Test
    fun localModel_showsBriefOnlyNote() {
        render(AppUiState(selectedDatasetId = "ds-1", selectedModelId = "local"))
        reveal("本地模型仅支持简略报告", substring = true)
        compose.onNodeWithText("本地模型仅支持简略报告", substring = true).assertIsDisplayed()
    }
}