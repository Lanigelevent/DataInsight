package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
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
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.dataset.DatasetProblem
import zcx.datainsight.ui.DataInsightTheme
import zcx.datainsight.ui.LocalAppWindowSize
import zcx.datainsight.ui.appWindowSizeOf

/** 1.2.30 M2-2：首页有数据/异常/宽屏布局分支。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OverviewRichStateTest {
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

    private fun dataset(
        id: String, name: String, rows: Int, columns: Int, proseChars: Int,
        tableCount: Int = 0, imageCount: Int = 0, ocrImageCount: Int = 0,
    ) = DatasetSummary(
        datasetId = id, name = name, rows = rows, columns = columns,
        importedAt = 1L, hasTime = false, proseChars = proseChars,
        tableCount = tableCount, imageCount = imageCount, ocrImageCount = ocrImageCount,
    )

    private fun model(id: String, channel: Channel?, ready: Boolean) =
        ModelOption(id = id, label = "模型$id", sourceLabel = "本机模型", channel = channel, detail = "d", ready = ready, blockedReason = null)

    private fun session(id: String, messageCount: Int, reportId: String? = null) = SessionSummary(
        id = id, agentId = "a", datasetId = "d", title = "会话$id",
        createdAt = 1L, updatedAt = 1L, archived = false, reportId = reportId, messageCount = messageCount,
    )

    @Test
    fun richOverviewShowsCountsProblemsModelsOutputsAndErrors() {
        var analyze = 0
        var models = 0
        var reports = 0
        var sessions = 0
        var settings = 0
        val state = AppUiState(
            datasets = listOf(
                dataset("t1", "销售表", 10, 3, 0, tableCount = 2, imageCount = 3, ocrImageCount = 1),
                dataset("p1", "方案", 0, 0, 500, imageCount = 1, ocrImageCount = 1),
                dataset("m1", "混合", 2, 2, 200, tableCount = 1, imageCount = 2, ocrImageCount = 0),
            ),
            dataProblems = listOf(DatasetProblem("bad.json", "损坏的数据集")),
            sandboxUsed = 3,
            sandboxCapacity = 20,
            sandboxDir = "/data/files/datasets",
            keyReady = true,
            accessChannel = "local",
            modelChoices = listOf(
                model("1", Channel.LOCAL, true),
                model("2", Channel.LOCAL, true),
                model("3", Channel.OPENAI, true),
                model("4", Channel.STUDIO, true),
                model("5", null, true),
                model("6", Channel.LOCAL, false),
            ),
            reportHistory = listOf(
                ArchivedReport("r1", 1L, "报告一", "不使用 AI 模型", "正文"),
                ArchivedReport("r2", 2L, "报告二", "本机模型", "正文"),
            ),
            reportHistoryLoaded = true,
            sessionCache = listOf(
                session("s1", messageCount = 1),
                session("s2", messageCount = 0, reportId = "r1"),
                session("s3", messageCount = 0, reportId = null),
            ),
            runError = "第一次失败",
            agentError = "模型错误",
        )
        compose.setContent {
            DataInsightTheme {
                OverviewScreen(
                    state = state,
                    onOpenAnalyze = { analyze += 1 },
                    onOpenModels = { models += 1 },
                    onOpenReports = { reports += 1 },
                    onOpenSessions = { sessions += 1 },
                    onOpenSettings = { settings += 1 },
                )
            }
        }
        compose.waitForIdle()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        compose.onNodeWithText("本机工作台").assertExists()
        compose.onNodeWithText("开始分析").performClick()
        compose.waitForIdle()
        assertEquals(1, analyze)
        list.performScrollToNode(hasText("数据与内容"))
        compose.onNodeWithText("共 3 份").assertExists()
        compose.onNodeWithText("表格合计 3 张，图片合计 6 张（已 OCR 2 张）；正文与 OCR 文字合计 700 字。").assertExists()
        compose.onNodeWithText("数据集落在本机私有目录 · 已用 3 / 20 份 · 1 件读不出").assertExists()
        compose.onNodeWithText("有 1 件记录读不出或不安全：需要先在「分析」页逐件处理。").assertExists()
        list.performScrollToNode(hasText("查看与管理本机材料"))
        compose.onNodeWithText("查看与管理本机材料").performClick()
        compose.waitForIdle()
        assertEquals(2, analyze)
        list.performScrollToNode(hasText("已配置模型"))
        compose.onNodeWithText("4 枚可用").assertExists()
        compose.onNodeWithText("模型1").assertExists()
        compose.onNodeWithText("还有 1 枚可用模型").assertExists()
        compose.onNodeWithText("模型5").assertDoesNotExist()
        compose.onNodeWithText("模型清单共 6 个选项，首页只展示已就绪的模型；其余在「模型与接入」页查看。").assertExists()
        list.performScrollToNode(hasText("查看模型与接入"))
        compose.onNodeWithText("查看模型与接入").performClick()
        compose.waitForIdle()
        assertEquals(1, models)
        list.performScrollToNode(hasText("分析产出"))
        compose.onNodeWithText("2 份报告").assertExists()
        compose.onNodeWithText("本机会话 2 条；每轮成功分析会自动归档并写入会话。").assertExists()
        list.performScrollToNode(hasText("报告历史"))
        compose.onNodeWithText("报告历史").performClick()
        compose.onNodeWithText("会话历史").performClick()
        compose.waitForIdle()
        assertEquals(1, reports)
        assertEquals(1, sessions)
        list.performScrollToNode(hasText("运行与诊断"))
        compose.onNodeWithText("当前通道：", substring = true).assertExists()
        compose.onNodeWithText("上一次执行失败：第一次失败").assertExists()
        compose.onNodeWithText("分析错误：模型错误").assertExists()
        list.performScrollToNode(hasText("打开设置与诊断"))
        compose.onNodeWithText("打开设置与诊断").performClick()
        compose.waitForIdle()
        assertEquals(1, settings)
    }

    @Test
    @Config(qualifiers = "w900dp-h1200dp", sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
    fun wideLayoutEmptyStatesRenderBothColumnsAndDisabledOutputButtons() {
        var analyze = 0
        var settings = 0
        compose.setContent {
            DataInsightTheme {
                CompositionLocalProvider(LocalAppWindowSize provides appWindowSizeOf(900, 800)) {
                    OverviewScreen(
                        state = AppUiState(),
                        onOpenAnalyze = { analyze += 1 },
                        onOpenModels = {},
                        onOpenReports = {},
                        onOpenSessions = {},
                        onOpenSettings = { settings += 1 },
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("本机工作台").assertExists()
        compose.onNodeWithText("导入第一份材料").assertExists()
        compose.onNodeWithText("还没有材料").assertExists()
        compose.onNodeWithText("暂无可用模型").assertExists()
        compose.onNodeWithText("报告还没数过").assertExists()
        compose.onNodeWithText("本机会话 0 条；每轮成功分析会自动归档并写入会话。").assertExists()
        compose.onNodeWithText("查看与管理本机材料").performClick()
        compose.onNodeWithText("打开设置与诊断").performClick()
        compose.waitForIdle()
        assertEquals(1, analyze)
        assertEquals(1, settings)
        assertTrue(compose.onAllNodes(hasText("开始分析")).fetchSemanticsNodes().isEmpty())
    }
}
