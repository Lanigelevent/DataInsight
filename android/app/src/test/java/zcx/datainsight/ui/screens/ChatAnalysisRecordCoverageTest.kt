package zcx.datainsight.ui.screens

import zcx.datainsight.copy

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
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
import zcx.datainsight.platform.AbilityCatalog
import zcx.datainsight.platform.AbilityDescriptor
import zcx.datainsight.platform.AgentAnswer
import zcx.datainsight.platform.AgentProfile
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.DestructiveWording
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.ParamDoc
import zcx.datainsight.platform.ParamSpec
import zcx.datainsight.platform.ReportHighlight
import zcx.datainsight.platform.RestoredMessage
import zcx.datainsight.platform.RestoredSession
import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.platform.Surfaces
import zcx.datainsight.platform.agent.AgentProgress
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.evidence.ReportEvidenceState
import zcx.datainsight.platform.evidence.ReportEvidenceSummary
import zcx.datainsight.platform.text.CheckedNumber
import zcx.datainsight.platform.text.CheckedPoint
import zcx.datainsight.platform.text.CiteState
import zcx.datainsight.platform.text.TextChapterReview
import zcx.datainsight.platform.text.TextFollowupTurn
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.platform.text.TextReportKind
import zcx.datainsight.platform.text.TextSummaryReport
import zcx.datainsight.ui.DataInsightTheme

/**
 * Q-3 分支补测：ChatScreen / AnalysisScreen（报告历史 + 会话历史）/ TextRecordScreen 的
 * 真实 Robolectric + Compose 渲染分支覆盖（空态 / 有数据 / 运行中 / 错误 / 弹层 / 回调）。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ChatAnalysisRecordCoverageTest {
    val compose = createComposeRule()

    private val hostRule = object : TestRule {
        override fun apply(base: Statement, description: Description): Statement =
            object : Statement() {
                override fun evaluate() {
                    val app = ApplicationProvider.getApplicationContext<Application>()
                    Shadows.shadowOf(app.packageManager)
                        .addActivityIfNotPresent(ComponentName(app, ComponentActivity::class.java))
                    base.evaluate()
                }
            }
    }

    @get:Rule
    val chain: TestRule = RuleChain.outerRule(hostRule).around(compose)

    // ------------------------------------------------------------------ 通用夹具

    private val tableDataset = DatasetSummary(
        datasetId = "ds-1",
        name = "销售表",
        rows = 12,
        columns = 3,
        importedAt = 0L,
        hasTime = false,
    )

    private fun reportOf(
        datasetId: String,
        goal: String = "",
        datasetName: String = "销售表",
        diagnostics: String = "",
    ) = AgentReport(
        agentId = "a1",
        agentName = "分析智能体",
        datasetId = datasetId,
        datasetName = datasetName,
        goal = goal,
        report = "# 结论\n\n正文一句。",
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = false,
        generatedAt = "2026-12-30 10:00",
        highlights = listOf(ReportHighlight("结论", "正文一句。")),
        diagnostics = diagnostics,
    )

    private fun archiveOf(
        id: String,
        title: String,
        datasetId: String,
        savedAt: Long = 1_700_000_000_000L,
        markdown: String = "## 旧结论\n\n这是上一份报告正文。",
        auxiliary: String = "",
    ) = ArchivedReport(
        id = id,
        savedAt = savedAt,
        title = title,
        subtitle = "不使用 AI 模型 · 11-19 01:23:30",
        markdown = markdown,
        auxiliary = auxiliary,
        datasetId = datasetId,
    )

    private fun chatRender(
        state: AppUiState,
        dataset: DatasetSummary = tableDataset,
        actions: ChatActions = ChatActions(),
        session: ChatSession = ChatSession(),
    ) = chatRender({ state }, dataset, actions, session)

    private fun chatRender(
        state: () -> AppUiState,
        dataset: DatasetSummary = tableDataset,
        actions: ChatActions = ChatActions(),
        session: ChatSession = ChatSession(),
    ) {
        compose.setContent {
            DataInsightTheme {
                ChatScreen(
                    state = state(),
                    dataset = dataset,
                    actions = actions,
                    session = session,
                )
            }
        }
    }

    private fun revealChat(text: String, substring: Boolean = false) {
        compose.onAllNodes(hasScrollAction()).onFirst()
            .performScrollToNode(hasText(text, substring = substring))
    }

    private fun expandChatProcessLogAndAssert(text: String) {
        revealChat("过程与调试信息（", substring = true)
        compose.onNode(hasClickAction() and hasText("过程与调试信息（", substring = true)).performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText(text, substring = true).onFirst().assertExists()
    }

    // ==================================================================
    // ChatScreen
    // ==================================================================

    @Test
    fun chat_emptyState_settingsModelSetupGoalAndBackCallbacks() {
        var backs = 0
        var opens = 0
        var runs = 0
        val pins = mutableListOf<String>()
        val goals = mutableListOf<String>()
        val dataset = tableDataset.copy(name = "")
        chatRender(
            AppUiState(selectedDatasetId = "ds-other"),
            dataset = dataset,
            actions = ChatActions(
                onBack = { backs += 1 },
                onSelectDataset = { pins.add(it) },
                onGoalChange = { goals.add(it) },
                onRun = { runs += 1 },
                onOpenSettings = { opens += 1 },
            ),
        )
        compose.waitForIdle()
        assertEquals(listOf("ds-1"), pins)
        compose.onNodeWithText("ds-1").assertIsDisplayed()
        compose.onNodeWithText("待开始").assertExists()
        revealChat("改设置")
        compose.onNodeWithText("改设置").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("分析设定").assertExists()
        compose.onNodeWithText("收起设置").assertExists()
        compose.onNodeWithText("报告引擎").assertDoesNotExist()
        revealChat("当前材料：ds-1", substring = true)
        compose.onNodeWithText("当前材料：ds-1", substring = true).assertExists()
        compose.onNodeWithText("当前未接入 AI 模型", substring = true).assertExists()
        revealChat("还没配好任何模型来源", substring = true)
        compose.onNodeWithText("还没配好任何模型来源", substring = true).assertExists()
        compose.onNodeWithText("去设置接入模型").performClick()
        compose.waitForIdle()
        assertEquals(1, opens)
        revealChat("分析目标（可留空）")
        compose.onNode(hasSetTextAction() and hasText("分析目标（可留空）")).performTextInput("目标一")
        compose.waitForIdle()
        revealChat("开始分析")
        compose.onNodeWithText("开始分析").performClick()
        compose.waitForIdle()
        assertTrue(goals.contains("目标一"))
        assertEquals(1, runs)
        revealChat("收起设置")
        compose.onNodeWithText("收起设置").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("分析设定").assertDoesNotExist()
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()
        assertEquals(1, backs)
    }

    @Test
    fun chat_runningHeaderStopProgressStreamAndErrorBanners() {
        var stops = 0
        chatRender(
            AppUiState(
                agentRunning = true,
                agentProgress = AgentProgress("analyzing", done = 1, total = 2, title = "初稿"),
                agentStreamText = "内部增量不应展示",
                agentError = "炸了",
                actionError = "小错",
                runError = "上次失败",
                agentStopped = "这一轮已停止",
                selectedDatasetId = "ds-1",
            ),
            actions = ChatActions(onStop = { stops += 1 }),
        )
        compose.waitForIdle()
        compose.onAllNodesWithText("正在分析…").onFirst().assertExists()
        compose.onNodeWithText("停止").performClick()
        compose.waitForIdle()
        assertEquals(1, stops)
        revealChat("正在分析 · 第 1/2 章：初稿")
        compose.onNodeWithText("正在分析 · 第 1/2 章：初稿").assertIsDisplayed()
        revealChat("正在生成报告正文…")
        compose.onNodeWithText("正在生成报告正文…").assertIsDisplayed()
        compose.onNodeWithText("内部增量不应展示").assertDoesNotExist()
        revealChat("操作失败：炸了")
        compose.onNodeWithText("操作失败：炸了").assertIsDisplayed()
        revealChat("上一次执行失败：上次失败")
        compose.onNodeWithText("上一次执行失败：上次失败").assertIsDisplayed()
        revealChat("这一轮已停止")
        compose.onNodeWithText("这一轮已停止").assertIsDisplayed()
        revealChat("操作未完成：小错")
        compose.onNodeWithText("操作未完成：小错").assertIsDisplayed()
        revealChat("上一次分析未完成：炸了")
        compose.onNodeWithText("上一次分析未完成：炸了").assertIsDisplayed()
        compose.onNodeWithText("继续追问").assertDoesNotExist()
    }

    @Test
    fun chat_followupRunning_blankStreamStopAndImeBlocked() {
        var stops = 0
        val asks = mutableListOf<String>()
        chatRender(
            AppUiState(
                agentReport = reportOf("ds-1"),
                selectedDatasetId = "ds-1",
                followupRunning = true,
                followupStreamText = "",
            ),
            actions = ChatActions(onStop = { stops += 1 }, onAsk = { asks.add(it) }),
        )
        compose.waitForIdle()
        compose.onNodeWithText("有报告").assertExists()
        revealChat("正在组织回答…")
        compose.onNodeWithText("正在组织回答…").assertIsDisplayed()
        compose.onNode(hasClickAction() and hasText("正在回答…")).assertIsNotEnabled()
        compose.onNodeWithText("停止").performClick()
        compose.waitForIdle()
        assertEquals(1, stops)
        compose.onNode(hasSetTextAction()).performTextInput("跑着问一句")
        compose.waitForIdle()
        compose.onNode(hasSetTextAction()).performImeAction()
        compose.waitForIdle()
        assertTrue(asks.isEmpty())
    }

    @Test
    fun chat_followupStreamingText_isRendered() {
        chatRender(
            AppUiState(
                agentReport = reportOf("ds-1"),
                selectedDatasetId = "ds-1",
                followupRunning = true,
                followupStreamText = "第一段增量答复",
            ),
        )
        compose.waitForIdle()
        revealChat("第一段增量答复")
        compose.onNodeWithText("第一段增量答复").assertIsDisplayed()
        compose.onNodeWithText("正在组织回答…").assertDoesNotExist()
    }

    @Test
    fun chat_composerSendTrimmedAnswerMergeMismatchAndDuplicateGuard() {
        val asks = mutableListOf<String>()
        val state = mutableStateOf(
            AppUiState(agentReport = reportOf("ds-1"), selectedDatasetId = "ds-1"),
        )
        chatRender({ state.value }, actions = ChatActions(onAsk = { asks.add(it) }))
        compose.waitForIdle()
        compose.onNode(hasClickAction() and hasText("继续追问")).assertIsNotEnabled()
        val field = compose.onNode(hasSetTextAction())
        field.performImeAction()
        compose.waitForIdle()
        assertTrue(asks.isEmpty())
        field.performTextInput("  追问一  ")
        compose.waitForIdle()
        compose.onNode(hasClickAction() and hasText("继续追问")).performClick()
        compose.waitForIdle()
        assertEquals(listOf("追问一"), asks)
        revealChat("追问一")
        compose.onNodeWithText("追问一").assertIsDisplayed()
        val evidence = ReportEvidenceSummary(ReportEvidenceState.INSUFFICIENT, emptyList(), "FOLLOWUP_UNSTRUCTURED")
        compose.runOnIdle {
            state.value = state.value.copy(
                followupAnswer = AgentAnswer(
                    agentId = "a1", agentName = "分析智能体", datasetId = "ds-1", datasetName = "销售表",
                    question = "追问一", answer = "答复正文", reused = false, rerun = false,
                    calls = 0, failed = 0, generatedAt = "2026-12-30 10:00",
                    evidence = evidence, usageLine = "本轮窗 1", diagnostics = "原始稿内容",
                ),
            )
        }
        compose.waitForIdle()
        revealChat("答复正文")
        compose.onNodeWithText("答复正文").assertIsDisplayed()
        compose.onNodeWithText("数字证据：Insufficient（证据不足）").assertExists()
        compose.onNodeWithText("这次追问没有结构化数字主张，引用仍指向原报告").assertExists()
        compose.onNodeWithText("本轮窗 1").assertExists()
        revealChat("过程与调试信息（${"原始稿内容".length} 字 · 默认折叠）")
        compose.onNodeWithText("过程与调试信息（${"原始稿内容".length} 字 · 默认折叠）").assertExists()
        compose.runOnIdle {
            state.value = state.value.copy(
                followupAnswer = AgentAnswer(
                    agentId = "a1", agentName = "分析智能体", datasetId = "other", datasetName = "别的",
                    question = "境外问", answer = "境外答", reused = false, rerun = false,
                    calls = 0, failed = 0, generatedAt = "2026-12-30 10:01",
                ),
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText("境外问").assertDoesNotExist()
        compose.runOnIdle {
            state.value = state.value.copy(
                followupAnswer = AgentAnswer(
                    agentId = "a1", agentName = "分析智能体", datasetId = "ds-1", datasetName = "销售表",
                    question = "追问二", answer = "答二", reused = false, rerun = false,
                    calls = 0, failed = 0, generatedAt = "2026-12-30 10:02",
                ),
            )
        }
        compose.waitForIdle()
        revealChat("答二")
        compose.onNodeWithText("追问二").assertExists()
        compose.onNodeWithText("答二").assertExists()
        compose.runOnIdle {
            state.value = state.value.copy(
                followupAnswer = AgentAnswer(
                    agentId = "a1", agentName = "分析智能体", datasetId = "ds-1", datasetName = "销售表",
                    question = "追问二", answer = "答二", reused = false, rerun = false,
                    calls = 0, failed = 0, generatedAt = "2026-12-30 10:03",
                ),
            )
        }
        compose.waitForIdle()
        compose.onAllNodesWithText("追问二").assertCountEquals(1)
        compose.onAllNodesWithText("答二").assertCountEquals(1)
    }

    @Test
    fun chat_restoredSession_showsArchiveMessagesEvidenceAndProcessLog() {
        val archive = archiveOf("r1", "旧方案报告", "ds-1")
        val otherArchive = archiveOf("r2", "别的记录", "ds-2")
        val evOk = ReportEvidenceSummary(ReportEvidenceState.INSUFFICIENT, emptyList(), "FOLLOWUP_UNSTRUCTURED")
        val evNoReason = ReportEvidenceSummary(ReportEvidenceState.INSUFFICIENT, emptyList(), "UNKNOWN_CODE")
        val diag = "推理过程：x\n细节"
        val restored = RestoredSession(
            id = "s1",
            datasetId = "ds-1",
            messages = listOf(
                RestoredMessage("user", "问一"),
                RestoredMessage("assistant", "答一", evidence = evOk, usage = "本轮窗 1", diagnostics = diag),
                RestoredMessage("user", "问二"),
                RestoredMessage("assistant", "答二", evidence = evNoReason, evidenceUnreadable = true),
                RestoredMessage("user", "只在问"),
                RestoredMessage("assistant", "助手单条"),
                RestoredMessage("system", "系统提示"),
            ),
            reportId = "r1",
        )
        chatRender(
            AppUiState(reportHistory = listOf(archive, otherArchive), selectedDatasetId = "ds-1"),
            session = ChatSession(sessionId = "s1", restored = restored),
        )
        compose.waitForIdle()
        revealChat("历史报告（1 份）")
        compose.onNodeWithText("历史报告（1 份）").assertExists()
        revealChat("历史归档（只读）", substring = true)
        compose.onNodeWithText("旧方案报告").assertExists()
        compose.onNodeWithText("历史归档（只读）", substring = true).assertExists()
        compose.onNodeWithText("旧结论").assertExists()
        compose.onNodeWithText("## 旧结论", substring = true).assertDoesNotExist()
        revealChat("问一")
        compose.onNodeWithText("答一").assertExists()
        compose.onNodeWithText("这次追问没有结构化数字主张，引用仍指向原报告").assertExists()
        compose.onAllNodesWithText("数字证据：Insufficient（证据不足）").onFirst().assertExists()
        compose.onNodeWithText("本轮窗 1").assertExists()
        revealChat("数字证据：记录读不出（不当作无证据）")
        compose.onNodeWithText("数字证据：记录读不出（不当作无证据）").assertExists()
        revealChat("只在问")
        compose.onNodeWithText("这一轮追问未完成").assertDoesNotExist()
        // 折叠诊断与系统/单条留言进入过程日志
        val logText = "助手单条\n系统：系统提示"
        revealChat("过程与调试信息", substring = true)
        compose.onAllNodesWithText("过程与调试信息", substring = true).onFirst().performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("助手单条", substring = true).onFirst().assertExists()
        revealChat("收起过程与调试信息", substring = true)
        compose.onAllNodesWithText("收起过程与调试信息", substring = true).onFirst().performClick()
        compose.waitForIdle()
        revealChat("过程与调试信息", substring = true)
        compose.onAllNodesWithText("过程与调试信息", substring = true).onFirst().performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("推理过程：x", substring = true).onFirst().assertExists()
        compose.onNodeWithText("继续追问").assertDoesNotExist()
    }

    @Test
    fun chat_sessionLoadingErrorAndUnreadableStates() {
        val state = mutableStateOf(AppUiState(sessionViewLoading = true, selectedDatasetId = "ds-1"))
        chatRender({ state.value }, session = ChatSession(sessionId = "s1"))
        compose.waitForIdle()
        revealChat("正在读取这段会话…")
        compose.onNodeWithText("正在读取这段会话…").assertIsDisplayed()
        compose.runOnIdle {
            state.value = state.value.copy(
                sessionViewLoading = false,
                sessionViewError = "这份会话读不出：文件坏了",
            )
        }
        compose.waitForIdle()
        revealChat("这份会话读不出：文件坏了")
        compose.onNodeWithText("这份会话读不出：文件坏了").assertIsDisplayed()
        compose.runOnIdle { state.value = state.value.copy(sessionViewError = null) }
        compose.waitForIdle()
        revealChat("这份会话读不出")
        compose.onNodeWithText("这份会话读不出").assertIsDisplayed()
    }

    @Test
    fun chat_sessionMismatchedRestore_fallsBackToAwaiting() {
        val restored = RestoredSession(
            id = "other",
            datasetId = "ds-1",
            messages = listOf(RestoredMessage("user", "不该出现的问题")),
            reportId = null,
        )
        chatRender(
            AppUiState(selectedDatasetId = "ds-1"),
            session = ChatSession(sessionId = "s1", restored = restored),
        )
        compose.waitForIdle()
        revealChat("这份会话读不出")
        compose.onNodeWithText("这份会话读不出").assertIsDisplayed()
        compose.onNodeWithText("不该出现的问题").assertDoesNotExist()
    }

    @Test
    fun chat_restoredSessionWithMissingArchive_rendersMessagesWithoutArchiveBlock() {
        val restored = RestoredSession(
            id = "s1",
            datasetId = "ds-1",
            messages = listOf(
                RestoredMessage("user", "问A"),
                RestoredMessage("assistant", "答A"),
            ),
            reportId = "missing-id",
        )
        chatRender(
            AppUiState(selectedDatasetId = "ds-1"),
            session = ChatSession(sessionId = "s1", restored = restored),
        )
        compose.waitForIdle()
        revealChat("问A")
        compose.onNodeWithText("问A").assertExists()
        compose.onNodeWithText("答A").assertExists()
        compose.onNodeWithText("历史归档（只读）", substring = true).assertDoesNotExist()
        compose.onNodeWithText("这份会话读不出").assertDoesNotExist()
        compose.onNodeWithText("这是从会话历史打开的归档", substring = true).assertDoesNotExist()
    }

    @Test
    fun chat_followupError_retryCallbackAndIncompleteLastTurn() {
        val asks = mutableListOf<String>()
        val restored = RestoredSession(
            id = "s1",
            datasetId = "ds-1",
            messages = listOf(
                RestoredMessage("user", "旧问"),
                RestoredMessage("user", "未答之问"),
            ),
            reportId = null,
        )
        chatRender(
            AppUiState(
                followupError = "通道挂了",
                followupQuestion = "重试问题",
                selectedDatasetId = "ds-1",
            ),
            actions = ChatActions(onAsk = { asks.add(it) }),
            session = ChatSession(sessionId = "s1", restored = restored),
        )
        compose.waitForIdle()
        compose.onNodeWithText("追问失败：通道挂了").assertIsDisplayed()
        compose.onNodeWithText("重试").performClick()
        compose.waitForIdle()
        assertEquals(listOf("重试问题"), asks)
        revealChat("未答之问")
        compose.onNodeWithText("未答之问").assertExists()
        compose.onAllNodesWithText("这一轮追问未完成").assertCountEquals(1)
    }

    @Test
    fun chat_reportCard_oldGoalRedactionCopyShareExportAndHistoryPreview() {
        val report = reportOf("ds-1", goal = "旧的目标")
        val archiveFallback = archiveOf(
            id = "a|ds-1|t|1",
            title = "旧归档甲",
            datasetId = "",
            markdown = "## 旧结论甲\n\n甲正文。",
        )
        val archiveDirect = archiveOf(
            id = "a2",
            title = "旧归档乙",
            datasetId = "ds-1",
            savedAt = 1_700_000_100_000L,
            markdown = "## 旧结论乙\n\n乙正文。",
        )
        val archiveOther = archiveOf(id = "a3", title = "别的归档", datasetId = "ds-2")
        var sharedTitle = ""
        var sharedMarkdown = ""
        var exported: Pair<AgentReport, ExportFormat>? = null
        chatRender(
            AppUiState(
                agentReport = report,
                agentGoal = "新的目标",
                egressRedactionHits = 3,
                reportHistory = listOf(archiveFallback, archiveDirect, archiveOther),
                reportHistoryLoaded = true,
                reportEngines = listOf("report-deepdive"),
                selectedDatasetId = "ds-1",
            ),
            actions = ChatActions(
                onExportReport = { r, f -> exported = r to f },
                onShareText = { t, m -> sharedTitle = t; sharedMarkdown = m },
            ),
        )
        compose.waitForIdle()
        compose.onNodeWithText("有报告").assertExists()
        revealChat("开始分析　深挖报告")
        compose.onNodeWithText("开始分析　深挖报告").assertExists()
        revealChat("过程与口径", substring = true)
        compose.onNodeWithText("过程与口径", substring = true).performClick()
        compose.waitForIdle()
        revealChat("这份报告用的是当时的目标「旧的目标」", substring = true)
        compose.onNodeWithText(
            "这份报告用的是当时的目标「旧的目标」；你已经改过目标——要看新目标的结论请再跑一轮，追问仍按这份报告来问。",
        ).assertExists()
        revealChat("出站已脱敏 3 处")
        compose.onNodeWithText("出站已脱敏 3 处").assertExists()
        revealChat("复制 Markdown")
        compose.onNodeWithText("复制 Markdown").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("已复制 Markdown").assertExists()
        revealChat("分享")
        compose.onNodeWithText("分享").performClick()
        compose.waitForIdle()
        assertEquals(report.headline, sharedTitle)
        assertTrue(sharedMarkdown.contains("正文一句。"))
        revealChat("导出文件")
        compose.onNodeWithText("导出文件").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出这份报告").assertExists()
        compose.onNodeWithText("Markdown（.md）").performClick()
        compose.waitForIdle()
        assertEquals(report, exported?.first)
        assertEquals(ExportFormat.MD, exported?.second)
        compose.onNodeWithText("导出这份报告").assertDoesNotExist()
        revealChat("历史报告（2 份）")
        compose.onNodeWithText("历史报告（2 份）").assertExists()
        revealChat("旧归档甲", substring = true)
        compose.onNodeWithText("旧归档甲", substring = true).performClick()
        compose.waitForIdle()
        revealChat("旧结论甲")
        compose.onNodeWithText("旧结论甲").assertExists()
        revealChat("旧归档甲", substring = true)
        compose.onNodeWithText("旧归档甲", substring = true).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("旧结论甲").assertDoesNotExist()
    }

    @Test
    fun chat_reportBlankGoalOldGoalWarningAndUnsetBriefLine() {
        val report = reportOf("ds-1", goal = "")
        chatRender(
            AppUiState(
                agentReport = report,
                agentGoal = "新目标",
                selectedDatasetId = "ds-1",
            ),
        )
        compose.waitForIdle()
        revealChat("开始分析", substring = true)
        compose.onAllNodesWithText("开始分析", substring = true).onFirst().assertExists()
        revealChat("过程与口径", substring = true)
        compose.onNodeWithText("过程与口径", substring = true).performClick()
        compose.waitForIdle()
        revealChat("你已经改过分析目标，而这份报告没有回显它用的目标", substring = true)
        compose.onNodeWithText(
            "你已经改过分析目标，而这份报告没有回显它用的目标——它不是按现在这句话算的；要看新目标的结论请再跑一轮，追问仍按这份报告来问。",
        ).assertExists()
    }

    @Test
    fun chat_reportOfAnotherDataset_isNotShown() {
        chatRender(
            AppUiState(
                agentReport = reportOf("ds-2"),
                selectedDatasetId = "ds-1",
            ),
        )
        compose.waitForIdle()
        compose.onNodeWithText("待开始").assertExists()
        compose.onNodeWithText("报告正文", substring = true).assertDoesNotExist()
        compose.onNodeWithText("开始分析　", substring = true).assertDoesNotExist()
    }

    @Test
    fun chat_settingsModelPickerAnalysisOptionsAndEngineCallbacks() {
        val profile = AgentProfile(
            id = "agent1",
            name = "分析智能体",
            summary = "",
            focus = emptyList(),
            reportMethod = "stragent_generate_report",
            followupMethod = "",
            pluginId = "p",
            pluginName = "P",
            transport = "local",
            tools = listOf("stragent_generate_report", "unknown_tool"),
            kind = "report",
        )
        val ability = AbilityDescriptor(
            method = "stragent_generate_report",
            description = "出报告。",
            keywords = emptyList(),
            params = listOf(
                ParamSpec(
                    name = "industry",
                    type = "string",
                    required = false,
                    doc = ParamDoc("", "", ""),
                    enumValues = listOf("retail", "finance"),
                    enumTitles = mapOf("retail" to "零售", "finance" to "金融"),
                    title = "行业",
                    defaultValue = "retail",
                ),
            ),
            timeoutSeconds = 60,
            execType = "LOCAL",
            confirmRequired = false,
            displayName = "智能体·分析报告",
            surface = Surfaces.AGENT,
        )
        val models = listOf(
            ModelOption("rule", ModelSources.RULE_LABEL, "本机", null, "规则", true, null),
            ModelOption("openai:p1", "GPT-X", "API Key", Channel.OPENAI, "已配 Key", true, null),
            ModelOption("studio:m", "Studio 模型", "Step Studio", Channel.STUDIO, "站点", false, "未登录"),
        )
        var settingsOpened = 0
        val modelPicks = mutableListOf<String>()
        val optionPicks = mutableListOf<Pair<String, String>>()
        val enginePicks = mutableListOf<String>()
        chatRender(
            AppUiState(
                agents = listOf(profile),
                selectedAgentId = "agent1",
                catalog = AbilityCatalog(listOf(ability)),
                reportEngines = listOf("report-deepdive", "report-standard", "classic"),
                selectedReportEngineId = "report-deepdive",
                modelChoices = models,
                selectedModelId = "rule",
                selectedDatasetId = "ds-1",
            ),
            actions = ChatActions(
                onSelectModel = { modelPicks.add(it) },
                onSelectAnalysisOption = { name, value -> optionPicks.add(name to value) },
                onSelectReportEngine = { enginePicks.add(it) },
                onOpenSettings = { settingsOpened += 1 },
            ),
        )
        compose.waitForIdle()
        compose.onNodeWithText("当前未接入 AI 模型", substring = true).assertDoesNotExist()
        revealChat("自带 2 个工具：智能体·分析报告、unknown_tool", substring = true)
        compose.onNodeWithText("自带 2 个工具：智能体·分析报告、unknown_tool", substring = true).assertExists()

        revealChat(ModelSources.RULE_LABEL)
        compose.onNodeWithText(ModelSources.RULE_LABEL).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("选模型（这一轮由谁写报告）").assertExists()
        compose.onNodeWithText("未就绪（不计入可选模型）").assertExists()
        compose.onNodeWithText("Studio 模型：未登录").assertExists()
        compose.onNodeWithText("GPT-X").performClick()
        compose.waitForIdle()
        assertEquals(listOf("openai:p1"), modelPicks)
        compose.onNodeWithText("选模型（这一轮由谁写报告）").assertDoesNotExist()
        expandChatProcessLogAndAssert("由谁生成改为 GPT-X")

        revealChat(ModelSources.RULE_LABEL)
        compose.onNodeWithText(ModelSources.RULE_LABEL).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("去设置接入模型").performClick()
        compose.waitForIdle()
        assertEquals(1, settingsOpened)
        compose.onNodeWithText("选模型（这一轮由谁写报告）").assertDoesNotExist()

        revealChat("改设置")
        compose.onNodeWithText("改设置").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("分析设定").assertExists()
        revealChat("当前：零售")
        compose.onNodeWithText("当前：零售").assertExists()
        compose.onNodeWithText("行业").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("金融").performClick()
        compose.waitForIdle()
        assertEquals(listOf("industry" to "finance"), optionPicks)
        expandChatProcessLogAndAssert("分析设定：行业 → 金融")

        revealChat("报告引擎")
        compose.onNodeWithText("当前：深挖报告").assertExists()
        compose.onNodeWithText("报告引擎").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("标准报告").performClick()
        compose.waitForIdle()
        assertEquals(listOf("report-standard"), enginePicks)
        expandChatProcessLogAndAssert("报告引擎改为 标准报告")
        revealChat("收起设置")
        compose.onNodeWithText("收起设置").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("分析设定").assertDoesNotExist()
    }

    @Test
    fun chat_textAndLocalMaterial_showReportEngineNotes() {
        val textDataset = tableDataset.copy(name = "方案.docx", proseChars = 120)
        chatRender(
            AppUiState(selectedModelId = "local", selectedDatasetId = "ds-1"),
            dataset = textDataset,
        )
        compose.waitForIdle()
        revealChat("本地模型仅支持简略报告（一页纸执行摘要 · 简要）")
        compose.onNodeWithText("本地模型仅支持简略报告（一页纸执行摘要 · 简要）").assertExists()
        revealChat("改设置")
        compose.onNodeWithText("改设置").performClick()
        compose.waitForIdle()
        revealChat("当前材料含正文且选中本地模型：仅使用经典简略报告；多 Agent 引擎不用于本地模型。")
        compose.onNodeWithText("当前材料含正文且选中本地模型：仅使用经典简略报告；多 Agent 引擎不用于本地模型。")
            .assertExists()
        revealChat("当前：经典综述（正文/混合材料）")
        compose.onNodeWithText("当前：经典综述（正文/混合材料）").assertExists()
    }

    @Test
    fun chat_textMaterialWithoutLocalModel_showsTextEngineNote() {
        val textDataset = tableDataset.copy(name = "方案.docx", proseChars = 120)
        chatRender(
            AppUiState(selectedDatasetId = "ds-1"),
            dataset = textDataset,
        )
        compose.waitForIdle()
        revealChat("改设置")
        compose.onNodeWithText("改设置").performClick()
        compose.waitForIdle()
        revealChat("当前材料含正文，已使用经典综述；多 Agent 引擎仅支持纯表格。")
        compose.onNodeWithText("当前材料含正文，已使用经典综述；多 Agent 引擎仅支持纯表格。").assertExists()
        compose.onNodeWithText("本地模型仅支持简略报告", substring = true).assertDoesNotExist()
    }

    @Test
    fun chat_tableDatasetWithLocalModel_showsLocalEngineNote() {
        chatRender(
            AppUiState(selectedModelId = "local", selectedDatasetId = "ds-1"),
            dataset = tableDataset,
        )
        compose.waitForIdle()
        revealChat("改设置")
        compose.onNodeWithText("改设置").performClick()
        compose.waitForIdle()
        revealChat("本地模型仅支持经典简略报告；多 Agent 引擎不用于本地模型。")
        compose.onNodeWithText("本地模型仅支持经典简略报告；多 Agent 引擎不用于本地模型。").assertExists()
    }

    // ==================================================================
    // AnalysisScreen：报告历史
    // ==================================================================

    private fun reportArchive(
        id: String,
        title: String,
        markdown: String = "## 标题\n\n- 要点一\n\n**结论**：一句。",
        savedAt: Long = 1_700_000_000_000L,
        auxiliary: String = "",
        subtitle: String = "不使用 AI 模型 · 11-19 01:23:30",
    ) = ArchivedReport(
        id = id,
        savedAt = savedAt,
        title = title,
        subtitle = subtitle,
        markdown = markdown,
        auxiliary = auxiliary,
        datasetId = "ds1",
    )

    private fun renderReports(
        entries: List<ArchivedReport>,
        loaded: Boolean,
        actions: ReportHistoryActions,
    ) {
        compose.setContent {
            DataInsightTheme {
                ReportsScreen(entries = entries, loaded = loaded, actions = actions)
            }
        }
    }

    @Test
    fun reports_loadedEmpty_showsEmptyWordingAndDismiss() {
        var dismisses = 0
        renderReports(
            entries = emptyList(),
            loaded = true,
            actions = ReportHistoryActions(onDismiss = { dismisses += 1 }),
        )
        compose.waitForIdle()
        compose.onNodeWithText("报告历史（0 份）").assertExists()
        compose.onNodeWithText("还没有归档的报告：每轮成功的分析会自动存一份。").assertExists()
        compose.onNodeWithText("正在读取本机报告归档…").assertDoesNotExist()
        compose.onNodeWithText("批量选择").assertDoesNotExist()
        compose.onNodeWithText("清空历史", substring = true).assertDoesNotExist()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, dismisses)
    }

    @Test
    fun reports_notLoadedEmpty_doesNotClaimEmpty() {
        renderReports(
            entries = emptyList(),
            loaded = false,
            actions = ReportHistoryActions(),
        )
        compose.waitForIdle()
        compose.onNodeWithText("正在读取本机报告归档…").assertExists()
        compose.onNodeWithText("还没有归档的报告：每轮成功的分析会自动存一份。").assertDoesNotExist()
        compose.onNodeWithText("批量选择").assertDoesNotExist()
    }

    @Test
    fun reports_clearConfirmLoadedWordingCancelAndConfirm() {
        val e1 = reportArchive("r1", "报告一", savedAt = 1_000L)
        val e2 = reportArchive("r2", "报告二", savedAt = 2_000L)
        var clears = 0
        var dismisses = 0
        renderReports(
            entries = listOf(e1, e2),
            loaded = true,
            actions = ReportHistoryActions(
                onClear = { clears += 1 },
                onDismiss = { dismisses += 1 },
            ),
        )
        compose.waitForIdle()
        compose.onNodeWithText("清空历史（2 份）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(
            "清空全部 2 份报告历史？最近一份是 ${e2.savedLabel}。清空后不可恢复。",
        ).assertExists()
        compose.onNodeWithText("报告一").assertDoesNotExist()
        compose.onNodeWithText("确认清空").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("报告一").assertExists()
        compose.onNodeWithText("清空历史（2 份）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认清空").performClick()
        compose.waitForIdle()
        assertEquals(1, clears)
        compose.onNodeWithText("报告一").assertExists()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, dismisses)
    }

    @Test
    fun reports_clearConfirmUnloadedWording() {
        val e1 = reportArchive("r1", "报告一")
        var clears = 0
        renderReports(
            entries = listOf(e1),
            loaded = false,
            actions = ReportHistoryActions(onClear = { clears += 1 }),
        )
        compose.waitForIdle()
        compose.onNodeWithText("清空历史（份数没读到）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(
            "清空全部报告历史？（份数没读到）最近一份的时刻没读到。清空后不可恢复。",
        ).assertExists()
        compose.onNodeWithText("确认清空").performClick()
        compose.waitForIdle()
        assertEquals(1, clears)
    }

    @Test
    fun reports_rowPreviewRawAuxCopyShareExportDeleteAndDismiss() {
        val aux = "执行轨迹：步骤 1"
        val e1 = reportArchive("r1", "报告一", auxiliary = aux)
        val e2 = reportArchive(
            id = "r2",
            title = "报告二",
            markdown = "## 另一份\n\n正文。",
            savedAt = 1_700_000_100_000L,
        )
        val deleted = mutableListOf<String>()
        var exported: Pair<ArchivedReport, ExportFormat>? = null
        var shared: Pair<String, String>? = null
        var dismisses = 0
        renderReports(
            entries = listOf(e1, e2),
            loaded = true,
            actions = ReportHistoryActions(
                onDelete = { deleted.add(it) },
                onExport = { entry, format -> exported = entry to format },
                onShareText = { title, markdown -> shared = title to markdown },
                onDismiss = { dismisses += 1 },
            ),
        )
        compose.waitForIdle()
        compose.onNodeWithText("报告历史（2 份）").assertExists()
        compose.onAllNodesWithText("预览").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("收起").assertExists()
        compose.onNodeWithText("标题").assertExists()
        compose.onNodeWithText("## 标题", substring = true).assertDoesNotExist()
        compose.onNodeWithText("原文").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("## 标题", substring = true).assertExists()
        compose.onNodeWithText("阅读版").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("## 标题", substring = true).assertDoesNotExist()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("过程与调试信息（${aux.length} 字 · 默认折叠）"))
        compose.onNodeWithText("过程与调试信息（${aux.length} 字 · 默认折叠）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("执行轨迹：步骤 1").assertExists()
        list.performScrollToNode(hasText("收起过程与调试信息"))
        compose.onNodeWithText("收起过程与调试信息").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("执行轨迹：步骤 1").assertDoesNotExist()
        list.performScrollToIndex(0)
        compose.onAllNodesWithText("复制").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("已复制").assertExists()
        compose.onAllNodesWithText("分享").onFirst().performClick()
        compose.waitForIdle()
        assertEquals("报告一" to e1.markdown, shared)
        compose.onAllNodesWithText("导出").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出「报告一」").assertExists()
        compose.onNodeWithText("当前内容导不了 CSV：数据表，UTF-8 带 BOM").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出「报告一」").assertDoesNotExist()
        compose.onAllNodesWithText("导出").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("PDF（.pdf）").performClick()
        compose.waitForIdle()
        assertEquals(e1 to ExportFormat.PDF, exported)
        compose.onNodeWithText("导出「报告一」").assertDoesNotExist()
        compose.onAllNodesWithText("删除").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(DestructiveWording.deleteReport(e1.title, e1.savedLabel)).assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("删除").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("r1"), deleted)
        compose.onNodeWithText("收起").assertDoesNotExist()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, dismisses)
    }

    @Test
    fun reports_notLoadedRowDeleteWordingSaysTimeUnread() {
        val e1 = reportArchive("r1", "报告一")
        val deleted = mutableListOf<String>()
        renderReports(
            entries = listOf(e1),
            loaded = false,
            actions = ReportHistoryActions(onDelete = { deleted.add(it) }),
        )
        compose.waitForIdle()
        compose.onNodeWithText("删除").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(DestructiveWording.deleteReport(e1.title, null)).assertExists()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("r1"), deleted)
    }

    @Test
    fun reports_searchFilterWarningAndBatchDelete() {
        val entries = (0 until 20).map { i ->
            reportArchive("r$i", "报告$i", markdown = "## 标题$i\n\n正文。")
        }
        val deleted = mutableListOf<String>()
        renderReports(
            entries = entries,
            loaded = true,
            actions = ReportHistoryActions(onDelete = { deleted.add(it) }),
        )
        compose.waitForIdle()
        compose.onNodeWithText("报告历史已有 20 份。达到 20 份只提醒，不自动删除；需要时可按单条删除或清空。")
            .assertExists()
        val search = compose.onNode(hasSetTextAction())
        search.performTextInput("报告1")
        compose.waitForIdle()
        compose.onNodeWithText("报告0").assertDoesNotExist()
        compose.onAllNodesWithText("报告1").onFirst().assertExists()
        search.performTextClearance()
        search.performTextInput("不使用")
        compose.waitForIdle()
        compose.onNodeWithText("报告0").assertExists()
        search.performTextClearance()
        search.performTextInput("没有这种报告")
        compose.waitForIdle()
        compose.onNodeWithText("还没有归档的报告：每轮成功的分析会自动存一份。").assertExists()
        compose.onNodeWithText("报告0").assertDoesNotExist()
        search.performTextClearance()
        compose.waitForIdle()
        compose.onNodeWithText("报告0").assertExists()

        compose.onNodeWithText("批量选择").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消批量").assertExists()
        compose.onNodeWithText("删除所选（0）").assertIsNotEnabled()
        compose.onAllNodesWithText("报告0").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（1）").assertExists()
        compose.onAllNodesWithText("报告0").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（0）").assertIsNotEnabled()
        compose.onAllNodesWithText("报告0").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选 1 份报告？").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（1）").assertExists()
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("r0"), deleted)
        compose.onNodeWithText("批量选择").assertExists()
        compose.onNodeWithText("删除所选", substring = true).assertDoesNotExist()
        compose.onNodeWithText("批量选择").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消批量").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("批量选择").assertExists()
    }

    // ==================================================================
    // AnalysisScreen：会话历史
    // ==================================================================

    private fun sessionSummary(
        id: String,
        title: String,
        datasetId: String = "ds1",
        archived: Boolean = false,
        messageCount: Int = 2,
        reportId: String? = null,
    ) = SessionSummary(
        id = id,
        agentId = "agent",
        datasetId = datasetId,
        title = title,
        createdAt = 1_700_000_000_000L,
        updatedAt = 1_700_000_000_000L,
        archived = archived,
        reportId = reportId,
        messageCount = messageCount,
    )

    private fun renderSessions(
        sessions: List<SessionSummary>,
        loaded: Boolean,
        error: String?,
        actions: SessionHistoryActions,
        datasetNames: Map<String, String> = emptyMap(),
    ) {
        compose.setContent {
            DataInsightTheme {
                SessionsScreen(
                    sessions = sessions,
                    loaded = loaded,
                    error = error,
                    actions = actions,
                    datasetNames = datasetNames,
                )
            }
        }
    }

    @Test
    fun sessions_notLoadedShowsLoadingErrorAndRows() {
        renderSessions(
            sessions = listOf(sessionSummary("s1", "分析会话一")),
            loaded = false,
            error = "列表可能不是最新",
            actions = SessionHistoryActions(),
        )
        compose.waitForIdle()
        compose.onNodeWithText("会话历史（1 条）").assertExists()
        compose.onNodeWithText("正在读取本机会话…").assertExists()
        compose.onNodeWithText("列表可能不是最新").assertExists()
        compose.onNodeWithText("还没有可显示的会话：完成一次分析后，这里会保留报告与追问记录。").assertDoesNotExist()
    }

    @Test
    fun sessions_loadedEmpty_showsEmptyMessage() {
        renderSessions(
            sessions = emptyList(),
            loaded = true,
            error = null,
            actions = SessionHistoryActions(),
        )
        compose.waitForIdle()
        compose.onNodeWithText("会话历史（0 条）").assertExists()
        compose.onNodeWithText("还没有可显示的会话：完成一次分析后，这里会保留报告与追问记录。").assertExists()
        compose.onNodeWithText("批量选择").assertDoesNotExist()
    }

    @Test
    fun sessions_searchMatchesTitleIdDatasetAndNoMatch() {
        val sessions = listOf(
            sessionSummary("s1", "分析会话一", datasetId = "ds1", messageCount = 2),
            sessionSummary("s2", "季度复盘", datasetId = "ds2", messageCount = 1),
        )
        renderSessions(
            sessions = sessions,
            loaded = true,
            error = null,
            actions = SessionHistoryActions(),
            datasetNames = mapOf("ds1" to "销售表"),
        )
        compose.waitForIdle()
        val search = compose.onNode(hasSetTextAction())
        search.performTextInput("季度")
        compose.waitForIdle()
        compose.onNodeWithText("季度复盘").assertExists()
        compose.onNodeWithText("分析会话一").assertDoesNotExist()
        search.performTextClearance()
        search.performTextInput("s2")
        compose.waitForIdle()
        compose.onNodeWithText("季度复盘").assertExists()
        compose.onNodeWithText("分析会话一").assertDoesNotExist()
        search.performTextClearance()
        search.performTextInput("ds1")
        compose.waitForIdle()
        compose.onNodeWithText("分析会话一").assertExists()
        compose.onNodeWithText("季度复盘").assertDoesNotExist()
        search.performTextClearance()
        search.performTextInput("不存在的")
        compose.waitForIdle()
        compose.onNodeWithText("没有匹配的会话。").assertExists()
        search.performTextClearance()
        compose.waitForIdle()
        compose.onNodeWithText("分析会话一").assertExists()
        compose.onNodeWithText("季度复盘").assertExists()
    }

    @Test
    fun sessions_rowOpenRenameArchiveDeleteAndCallbacks() {
        val opened = mutableListOf<String>()
        val renamed = mutableListOf<Pair<String, String>>()
        val archived = mutableListOf<Pair<String, Boolean>>()
        val deleted = mutableListOf<String>()
        var refresh = 0
        var dismiss = 0
        val blank = sessionSummary("s20000000-xxxx", title = "", datasetId = "ds2", archived = true, messageCount = 1)
        val invisible = sessionSummary("s3", "隐藏会话", messageCount = 0, reportId = null)
        val sessions = listOf(
            sessionSummary("s1", "分析会话一", messageCount = 3),
            blank,
            invisible,
        )
        renderSessions(
            sessions = sessions,
            loaded = true,
            error = null,
            datasetNames = mapOf("ds1" to "销售表"),
            actions = SessionHistoryActions(
                onDelete = { deleted.add(it) },
                onRename = { id, title -> renamed.add(id to title) },
                onArchive = { id, archive -> archived.add(id to archive) },
                onRefresh = { refresh += 1 },
                onOpen = { opened.add(it.id) },
                onDismiss = { dismiss += 1 },
            ),
        )
        compose.waitForIdle()
        compose.onNodeWithText("会话历史（2 条）").assertExists()
        compose.onNodeWithText("隐藏会话").assertDoesNotExist()
        compose.onNodeWithText("3 条消息", substring = true).assertExists()
        compose.onNodeWithText("销售表", substring = true).assertExists()
        compose.onNodeWithText("已归档").assertExists()
        compose.onNodeWithText("会话 s2000000").assertExists()
        compose.onNodeWithText("ds2", substring = true).assertExists()
        compose.onNodeWithText("分析会话一").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1"), opened)
        compose.onAllNodesWithText("打开").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1", "s1"), opened)

        compose.onNodeWithContentDescription("分析会话一的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("重命名").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("重命名会话").assertExists()
        compose.onNodeWithText("确认").assertIsNotEnabled()
        compose.onNode(hasSetTextAction() and hasText("标题")).performTextReplacement("")
        compose.waitForIdle()
        compose.onNodeWithText("确认").assertIsNotEnabled()
        compose.onNode(hasSetTextAction() and hasText("标题")).performTextReplacement("改名后")
        compose.waitForIdle()
        compose.onNodeWithText("确认").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1" to "改名后"), renamed)
        compose.onNodeWithText("重命名会话").assertDoesNotExist()
        compose.onNodeWithContentDescription("分析会话一的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("重命名").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("重命名会话").assertDoesNotExist()
        assertEquals(1, renamed.size)

        compose.onNodeWithContentDescription("分析会话一的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("归档").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1" to true), archived)
        compose.onNodeWithContentDescription("分析会话一的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除会话「分析会话一」？删除后不可恢复。").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("分析会话一的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1"), deleted)

        compose.onNodeWithContentDescription("${blank.id}的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消归档").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1" to true, blank.id to false), archived)
        compose.onNodeWithContentDescription("${blank.id}的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(DestructiveWording.deleteSession("", blank.id)).assertExists()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1", blank.id), deleted)

        compose.onNodeWithText("刷新").performClick()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, refresh)
        assertEquals(1, dismiss)
    }

    @Test
    fun sessions_batchSelectionToggleAndDelete() {
        val deleted = mutableListOf<String>()
        val sessions = listOf(
            sessionSummary("s1", "分析会话一", messageCount = 2),
            sessionSummary("s2", "会话二", datasetId = "ds2", messageCount = 1),
        )
        renderSessions(
            sessions = sessions,
            loaded = true,
            error = null,
            actions = SessionHistoryActions(onDelete = { deleted.add(it) }),
        )
        compose.waitForIdle()
        compose.onNodeWithText("批量选择").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消批量").assertExists()
        compose.onNodeWithText("删除所选（0）").assertIsNotEnabled()
        compose.onAllNodesWithText("分析会话一").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（1）").assertExists()
        compose.onAllNodesWithText("会话二").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（2）").assertExists()
        compose.onAllNodesWithText("会话二").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选 1 条会话？").assertExists()
        compose.onNodeWithText("这些会话会从本机记录里一起删除，删了不可恢复；已归档的报告不受影响。").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消批量").assertExists()
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1"), deleted)
        compose.onNodeWithText("批量选择").assertExists()
        compose.onNodeWithText("删除所选", substring = true).assertDoesNotExist()
        compose.onNodeWithText("批量选择").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消批量").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("批量选择").assertExists()
    }

    // ==================================================================
    // TextRecordScreen
    // ==================================================================

    private val prose = "门店销售在本季度回升。东城店贡献最大。\n\n西城店持平，库存周转加快。"
    private val textView = TextRecordView.of("ds_1", "季度综述", prose)

    private fun renderTextRecord(
        ui: TextRecordUi,
        onBack: () -> Unit = {},
        onExport: (TextRecordView, ExportFormat) -> Unit = { _, _ -> },
        onShareText: ((String, String) -> Unit)? = { _, _ -> },
        onSelectSummaryKind: (String) -> Unit = {},
        onRunSummary: () -> Unit = {},
        onStopSummary: () -> Unit = {},
        onRunFollowup: (String) -> Unit = {},
        onStopFollowup: () -> Unit = {},
        onOpenTableAnalysis: () -> Unit = {},
    ) {
        compose.setContent {
            DataInsightTheme {
                TextRecordScreen(
                    ui = ui,
                    onBack = onBack,
                    onExport = onExport,
                    onShareText = onShareText,
                    onSelectSummaryKind = onSelectSummaryKind,
                    onRunSummary = onRunSummary,
                    onStopSummary = onStopSummary,
                    onRunFollowup = onRunFollowup,
                    onStopFollowup = onStopFollowup,
                    onOpenTableAnalysis = onOpenTableAnalysis,
                )
            }
        }
    }

    private fun revealText(text: String, substring: Boolean = false) {
        compose.onAllNodes(hasScrollAction()).onFirst()
            .performScrollToNode(hasText(text, substring = substring))
    }

    private fun revealTextDesc(desc: String) {
        compose.onAllNodes(hasScrollAction()).onFirst()
            .performScrollToNode(hasContentDescription(desc))
    }

    @Test
    fun textRecord_nullViewLoadingErrorAndBack() {
        var backs = 0
        renderTextRecord(
            TextRecordUi(view = null, loading = true, error = "这条记录读不出"),
            onBack = { backs += 1 },
        )
        compose.waitForIdle()
        compose.onNodeWithText("正文记录").assertIsDisplayed()
        compose.onNodeWithText("正文").assertExists()
        compose.onNodeWithText("正在读取正文…").assertIsDisplayed()
        compose.onNodeWithText("这条记录读不出").assertIsDisplayed()
        compose.onNodeWithText("确定性读数").assertDoesNotExist()
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()
        assertEquals(1, backs)
    }

    @Test
    fun textRecord_viewWithLoadingAndErrorStillShowsBannersAndContent() {
        renderTextRecord(TextRecordUi(view = textView, loading = true, error = "仍有警告"))
        compose.waitForIdle()
        compose.onNodeWithText("正在读取正文…").assertIsDisplayed()
        compose.onNodeWithText("仍有警告").assertIsDisplayed()
        revealText("确定性读数")
        compose.onNodeWithText("确定性读数").assertIsDisplayed()
        compose.onNodeWithText("结构树").assertDoesNotExist()
    }

    @Test
    fun textRecord_richViewMixedDuplicateOutlineRawCopyShareExportAndBack() {
        val dupView = TextRecordView.of(
            "ds_1",
            "重复记录",
            "# 标题\n\n重复的话。\n\n重复的话。",
            mixedTable = "表格 2 张 · 图片 1 张（OCR 1 张）",
        )
        var backs = 0
        var openedTable = 0
        var shared: Pair<String, String>? = null
        var exported: Pair<TextRecordView, ExportFormat>? = null
        renderTextRecord(
            TextRecordUi(dupView, false, null),
            onBack = { backs += 1 },
            onExport = { view, format -> exported = view to format },
            onShareText = { title, markdown -> shared = title to markdown },
            onOpenTableAnalysis = { openedTable += 1 },
        )
        compose.waitForIdle()
        compose.onNodeWithText("重复记录").assertIsDisplayed()
        compose.onNodeWithText("正文").assertExists()
        revealText("混合记录", substring = true)
        compose.onNodeWithText("混合记录", substring = true).assertIsDisplayed()
        revealText("进入统一分析（表格 2 张 · 图片 1 张（OCR 1 张））")
        compose.onNodeWithText("进入统一分析（表格 2 张 · 图片 1 张（OCR 1 张））").performClick()
        compose.waitForIdle()
        assertEquals(1, openedTable)
        revealText("确定性分析（未接模型）", substring = true)
        compose.onNodeWithText("确定性分析（未接模型）", substring = true).assertIsDisplayed()
        revealText("重复段（与前面某段逐字相同）", substring = true)
        compose.onNodeWithText("重复段（与前面某段逐字相同）：段 3").assertExists()
        revealText("抽取式要点")
        compose.onNodeWithText("抽取式要点").assertIsDisplayed()
        revealText("结构树")
        compose.onNodeWithText("结构树").assertIsDisplayed()
        compose.onNodeWithText("段 1 · # 标题").assertExists()
        revealText("高频词")
        compose.onNodeWithText("高频词").assertIsDisplayed()
        revealTextDesc("切换原文与阅读版")
        compose.onNodeWithContentDescription("切换原文与阅读版").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("段 2　重复的话。").assertDoesNotExist()
        compose.onNodeWithText(dupView.prose).assertExists()
        revealTextDesc("切换原文与阅读版")
        compose.onNodeWithContentDescription("切换原文与阅读版").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("段 2　重复的话。").assertExists()
        revealText("复制")
        compose.onNodeWithText("复制").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("已复制").assertExists()
        revealText("分享")
        compose.onNodeWithText("分享").performClick()
        compose.waitForIdle()
        assertEquals("重复记录", shared?.first)
        assertTrue(shared?.second?.contains("重复的话。") == true)
        revealText("导出")
        compose.onNodeWithText("导出").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出「重复记录」").assertExists()
        compose.onNodeWithText("当前内容导不了 CSV：数据表，UTF-8 带 BOM").assertExists()
        compose.onNodeWithText("Markdown（.md）").performClick()
        compose.waitForIdle()
        assertEquals(dupView, exported?.first)
        assertEquals(ExportFormat.MD, exported?.second)
        compose.onNodeWithText("导出「重复记录」").assertDoesNotExist()
        revealText("导出")
        compose.onNodeWithText("导出").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出「重复记录」").assertDoesNotExist()
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()
        assertEquals(1, backs)
    }

    @Test
    fun textRecord_shortHeadingNoPointsAndNullShareCallback() {
        val shortView = TextRecordView.of("ds_1", "短记录", "# 只有标题")
        renderTextRecord(
            TextRecordUi(shortView, false, null),
            onShareText = null,
        )
        compose.waitForIdle()
        revealText("没有可抽的句子（正文太短或全是标题）")
        compose.onNodeWithText("没有可抽的句子（正文太短或全是标题）").assertExists()
        revealText("分享")
        compose.onNodeWithText("分享").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确定性读数").assertExists()
    }
    @Test
    fun textRecord_summaryRunningUnknownKindStageErrorAndStop() {
        var stops = 0
        renderTextRecord(
            TextRecordUi(
                view = textView,
                loading = false,
                error = null,
                summaryKind = "bogus-kind",
                summaryRunning = true,
                summaryStage = "",
                summaryError = "通道超时",
            ),
            onStopSummary = { stops += 1 },
        )
        compose.waitForIdle()
        revealText("模型总结")
        compose.onNodeWithText("模型总结").assertIsDisplayed()
        compose.onNodeWithText("● 内容摘要").assertExists()
        compose.onNodeWithText("全文概括，保留主要事实与数字", substring = true).assertExists()
        revealText("要点提取")
        compose.onNodeWithText("要点提取").assertIsNotEnabled()
        revealText("正在总结…")
        compose.onNodeWithText("正在总结…").assertExists()
        compose.onNodeWithText("停止").performClick()
        compose.waitForIdle()
        assertEquals(1, stops)
        compose.onNodeWithText("生成总结").assertDoesNotExist()
        revealText("总结失败：通道超时")
        compose.onNodeWithText("总结失败：通道超时").assertExists()
    }

    @Test
    fun textRecord_summaryNotRunningRunAndKindSelection() {
        var selectedKind = ""
        var runs = 0
        renderTextRecord(
            TextRecordUi(view = textView, loading = false, error = null, summaryKind = "summary"),
            onSelectSummaryKind = { selectedKind = it },
            onRunSummary = { runs += 1 },
        )
        compose.waitForIdle()
        revealText("要点提取")
        compose.onNodeWithText("要点提取").performClick()
        compose.waitForIdle()
        assertEquals("key-points", selectedKind)
        revealText("生成总结")
        compose.onNodeWithText("生成总结").performClick()
        compose.waitForIdle()
        assertEquals(1, runs)
        compose.onNodeWithText("● 内容摘要").assertExists()
    }

    @Test
    fun textRecord_summaryAndReviewResultsRenderedAndMismatchedIgnored() {
        val report = TextSummaryReport(
            kind = TextReportKind.SUMMARY,
            datasetId = "ds_1",
            datasetName = "季度综述",
            channelLabel = "本机",
            model = "m",
            summary = "摘要正文",
            diagnostics = "",
            points = listOf(
                CheckedPoint("要点V", "", 1, CiteState.VERIFIED, ""),
                CheckedPoint("要点U", "引文U", 2, CiteState.UNCHECKED, "未命中"),
            ),
            numbers = listOf(
                CheckedNumber("1", "段 1", CiteState.VERIFIED, ""),
                CheckedNumber("2", "段 2", CiteState.UNCHECKED, "没锚定"),
            ),
            failedChunks = emptyList(),
            route = "direct",
            chunkCount = 1,
            durationMs = 1000,
            totalTokens = 10,
            generatedAt = 1L,
        )
        val review = TextChapterReview(
            datasetId = "ds_1",
            datasetName = "季度综述",
            channelLabel = "Studio",
            model = "step-5",
            markdown = "# 综述标题\n\n- 第一条",
            diagnostics = "",
            gateFailed = false,
            elapsedMs = 2345,
            generatedAt = 1L,
            segmentCount = 2,
        )
        renderTextRecord(
            TextRecordUi(
                view = textView,
                loading = false,
                error = null,
                summaryKind = TextReportKind.CHAPTER_REVIEW.id,
                summaryReport = report,
                chapterReview = review,
            ),
        )
        compose.waitForIdle()
        revealText("摘要正文")
        compose.onNodeWithText("摘要正文").assertIsDisplayed()
        compose.onNodeWithText("模型总结（内容摘要）· 本机 · m").assertExists()
        revealText("要点回指（2 条 · 已核 1 · 未核 1）")
        compose.onNodeWithText("段 1 · 已核").assertExists()
        compose.onNodeWithText("段 2 · 未核（未命中）").assertExists()
        compose.onNodeWithText("引文：引文U").assertExists()
        revealText("数字回指（2 个 · 已核 1 · 未核 1）")
        compose.onNodeWithText("1 · 锚点 段 1 · 已核").assertExists()
        compose.onNodeWithText("2 · 锚点 段 2 · 未核（没锚定）").assertExists()
        revealText("覆盖：direct", substring = true)
        compose.onNodeWithText("覆盖：direct · 分块 1 块 · 用时 1.0s · token 10").assertExists()
        compose.onNodeWithText("失败块", substring = true).assertDoesNotExist()
        compose.onNodeWithText("过程与调试信息", substring = true).assertDoesNotExist()
        revealText("章节综述（程序定章节）· Studio · step-5")
        compose.onNodeWithText("章节综述（程序定章节）· Studio · step-5").assertExists()
        compose.onNodeWithText("材料 2 段 · 用时 2.3s").assertExists()
        revealText("综述标题", substring = true)
        compose.onNodeWithText("综述标题", substring = true).assertExists()
    }

    @Test
    fun textRecord_mismatchedSummaryAndReviewAreIgnored() {
        val report = TextSummaryReport(
            kind = TextReportKind.SUMMARY,
            datasetId = "other",
            datasetName = "别的",
            channelLabel = "本机",
            model = "m",
            summary = "不该出现的摘要",
            diagnostics = "",
            points = emptyList(),
            numbers = emptyList(),
            failedChunks = emptyList(),
            route = "direct",
            chunkCount = 1,
            durationMs = 1000,
            totalTokens = 10,
            generatedAt = 1L,
        )
        val review = TextChapterReview(
            datasetId = "other",
            datasetName = "别的",
            channelLabel = "Studio",
            model = "step-5",
            markdown = "# 不该出现的综述",
            diagnostics = "",
            gateFailed = true,
            elapsedMs = 1000,
            generatedAt = 1L,
            segmentCount = 1,
        )
        renderTextRecord(
            TextRecordUi(
                view = textView,
                loading = false,
                error = null,
                summaryReport = report,
                chapterReview = review,
            ),
        )
        compose.waitForIdle()
        compose.onNodeWithText("不该出现的摘要").assertDoesNotExist()
        compose.onNodeWithText("不该出现的综述", substring = true).assertDoesNotExist()
    }

    @Test
    fun textRecord_reviewGateFailedAndDiagnosticsToggle() {
        val review = TextChapterReview(
            datasetId = "ds_1",
            datasetName = "季度综述",
            channelLabel = "Studio",
            model = "step-5",
            markdown = "# 综述标题\n\n- 第一条",
            diagnostics = "综述诊断内容",
            gateFailed = true,
            elapsedMs = 2345,
            generatedAt = 1L,
            segmentCount = 2,
        )
        renderTextRecord(
            TextRecordUi(view = textView, loading = false, error = null, chapterReview = review),
        )
        compose.waitForIdle()
        revealText("章节综述（程序定章节）· Studio · step-5 · 门禁未过（保留原稿）")
        compose.onNodeWithText("章节综述（程序定章节）· Studio · step-5 · 门禁未过（保留原稿）").assertExists()
        revealText("过程与调试信息（默认折叠）")
        compose.onNodeWithText("过程与调试信息（默认折叠）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("综述诊断内容").assertExists()
        revealText("收起过程与调试信息")
        compose.onNodeWithText("收起过程与调试信息").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("综述诊断内容").assertDoesNotExist()
    }

    @Test
    fun textRecord_summaryDiagnosticsToggleAndQuotedPoint() {
        val report = TextSummaryReport(
            kind = TextReportKind.SUMMARY,
            datasetId = "ds_1",
            datasetName = "季度综述",
            channelLabel = "本机",
            model = "m",
            summary = "摘要正文",
            diagnostics = "摘要诊断内容",
            points = listOf(CheckedPoint("要点", "东城店贡献最大。", 1, CiteState.VERIFIED, "")),
            numbers = emptyList(),
            failedChunks = emptyList(),
            route = "direct",
            chunkCount = 1,
            durationMs = 1000,
            totalTokens = 10,
            generatedAt = 1L,
        )
        renderTextRecord(TextRecordUi(view = textView, loading = false, error = null, summaryReport = report))
        compose.waitForIdle()
        revealText("过程与调试信息（默认折叠）")
        compose.onNodeWithText("过程与调试信息（默认折叠）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("摘要诊断内容").assertExists()
        revealText("收起过程与调试信息")
        compose.onNodeWithText("收起过程与调试信息").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("摘要诊断内容").assertDoesNotExist()
        revealText("引文：东城店贡献最大。")
        compose.onNodeWithText("引文：东城店贡献最大。").assertExists()
        compose.onNodeWithText("数字回指", substring = true).assertDoesNotExist()
    }

    @Test
    fun textRecord_followupTurnsDiagnosticsExpandAndQuestionSubmit() {
        val diag = "细节数据无前缀"
        var asked = ""
        renderTextRecord(
            TextRecordUi(
                view = textView,
                loading = false,
                error = null,
                followupTurns = listOf(
                    TextFollowupTurn(
                        question = "问甲",
                        answer = "答甲",
                        materialLine = "",
                        usageLine = "",
                        diagnostics = diag,
                    ),
                    TextFollowupTurn(
                        question = "问乙",
                        answer = "答乙",
                        materialLine = "材料：段 1",
                        usageLine = "本轮窗 2",
                        diagnostics = "",
                    ),
                ),
            ),
            onRunFollowup = { asked = it },
        )
        compose.waitForIdle()
        revealText("问：问甲")
        compose.onNodeWithText("答甲").assertExists()
        revealText("问：问乙")
        compose.onNodeWithText("材料：段 1").assertExists()
        compose.onNodeWithText("本轮窗 2").assertExists()
        val label = "过程与调试信息（${diag.length} 字 · 默认折叠）"
        revealText(label)
        compose.onNodeWithText(label).performClick()
        compose.waitForIdle()
        compose.onNodeWithText(diag).assertExists()
        revealText("收起过程与调试信息")
        compose.onNodeWithText("收起过程与调试信息").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(diag).assertDoesNotExist()
        revealText("提问")
        compose.onNodeWithText("提问").assertIsNotEnabled()
        val field = compose.onNode(hasSetTextAction())
        field.performTextInput("东城店的数？")
        compose.waitForIdle()
        compose.onNodeWithText("提问").performClick()
        compose.waitForIdle()
        assertEquals("东城店的数？", asked)
        compose.onNodeWithText("提问").assertIsNotEnabled()
    }

    @Test
    fun textRecord_followupRunningAndError() {
        var stops = 0
        renderTextRecord(
            TextRecordUi(
                view = textView,
                loading = false,
                error = null,
                followupRunning = true,
                followupError = "通道拒答",
            ),
            onStopFollowup = { stops += 1 },
        )
        compose.waitForIdle()
        revealText("正在按段落回答…")
        compose.onNodeWithText("正在按段落回答…").assertIsDisplayed()
        revealText("追问失败：通道拒答")
        compose.onNodeWithText("追问失败：通道拒答").assertExists()
        compose.onNodeWithText("提问").assertDoesNotExist()
        compose.onNodeWithText("停止").performClick()
        compose.waitForIdle()
        assertEquals(1, stops)
    }
}
