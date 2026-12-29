package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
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
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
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
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.ui.DataInsightTheme

/** 1.2.30 M2-2：报告历史 / 会话历史的交互与分支（搜索、批量、删除确认、导出、分享、重命名、归档）。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ReportsSessionsInteractionTest {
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

    private fun report(id: String, title: String, markdown: String = "## 标题\n\n- 要点一\n\n**结论**：一句。", auxiliary: String = "") =
        ArchivedReport(
            id = id, savedAt = 1_700_000_000_000L, title = title,
            subtitle = "不使用 AI 模型 · 11-19 01:23:30", markdown = markdown,
            auxiliary = auxiliary, datasetId = "ds1",
        )

    private fun session(
        id: String,
        title: String,
        datasetId: String = "ds1",
        archived: Boolean = false,
        messageCount: Int = 2,
        reportId: String? = null,
    ) = SessionSummary(
        id = id, agentId = "agent", datasetId = datasetId, title = title,
        createdAt = 1_700_000_000_000L, updatedAt = 1_700_000_000_000L,
        archived = archived, reportId = reportId, messageCount = messageCount,
    )

    @Test
    fun reportsPreviewShareExportSearchAndClear() {
        var deleted: String? = null
        var exportPick: Pair<ArchivedReport, ExportFormat>? = null
        var shared: Pair<String, String>? = null
        var clears = 0
        var dismisses = 0
        val entries = listOf(
            report("r1", "报告一", auxiliary = "执行轨迹：步骤 1"),
            report("r2", "报告二", markdown = "## 另一份\n\n正文。"),
        )
        val auxiliary = entries[0].auxiliary
        compose.setContent {
            DataInsightTheme {
                ReportsScreen(
                    entries = entries,
                    loaded = true,
                    actions = ReportHistoryActions(
                        onDelete = { deleted = it },
                        onClear = { clears += 1 },
                        onExport = { entry, fmt -> exportPick = entry to fmt },
                        onShareText = { title, md -> shared = title to md },
                        onDismiss = { dismisses += 1 },
                    ),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("报告历史（2 份）").assertExists()
        compose.onAllNodesWithText("预览").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("收起").assertExists()
        compose.onNodeWithText("原文").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("## 标题", substring = true).assertExists()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("过程与调试信息（${auxiliary.length} 字 · 默认折叠）"))
        compose.onNodeWithText("过程与调试信息（${auxiliary.length} 字 · 默认折叠）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("执行轨迹：步骤 1").assertExists()
        list.performScrollToNode(hasText("收起过程与调试信息"))
        compose.onNodeWithText("收起过程与调试信息").performClick()
        compose.waitForIdle()
        list.performScrollToIndex(0)
        compose.onAllNodesWithText("分享").onFirst().performClick()
        compose.waitForIdle()
        assertEquals("报告一" to entries[0].markdown, shared)
        compose.onAllNodesWithText("复制").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("已复制").assertExists()
        compose.onAllNodesWithText("导出").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出「报告一」").assertExists()
        compose.onNodeWithText("当前内容导不了 CSV：数据表，UTF-8 带 BOM").assertExists()
        compose.onNodeWithText("PDF（.pdf）").performClick()
        compose.waitForIdle()
        assertEquals(entries[0] to ExportFormat.PDF, exportPick)
        compose.onNodeWithText("导出「报告一」").assertDoesNotExist()
        compose.onNode(hasSetTextAction()).performTextInput("报告二")
        compose.waitForIdle()
        compose.onNodeWithText("报告一").assertDoesNotExist()
        compose.onAllNodesWithText("报告二").onLast().assertExists()
        compose.onNode(hasSetTextAction()).performTextClearance()
        compose.waitForIdle()
        compose.onNodeWithText("报告一").assertExists()
        list.performScrollToNode(hasText("报告一"))
        compose.onAllNodesWithText("删除").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除这份报告「报告一」", substring = true).assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("删除").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals("r1", deleted)
        compose.onNodeWithText("清空历史（2 份）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("清空全部 2 份报告历史？", substring = true).assertExists()
        compose.onNodeWithText("确认清空").performClick()
        compose.waitForIdle()
        assertEquals(1, clears)
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, dismisses)
    }

    @Test
    fun reportsBatchDeleteAndWarningThreshold() {
        val deleted = mutableListOf<String>()
        val entries = (0 until 20).map { report("r$it", "报告$it") }
        compose.setContent {
            DataInsightTheme {
                ReportsScreen(
                    entries = entries,
                    loaded = true,
                    actions = ReportHistoryActions(onDelete = { deleted.add(it) }),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("报告历史已有 20 份。达到 20 份只提醒，不自动删除；需要时可按单条删除或清空。").assertExists()
        compose.onNodeWithText("批量选择").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消批量").assertExists()
        compose.onAllNodesWithText("报告0").onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选 1 份报告？").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("r0"), deleted)
        compose.onNodeWithText("批量选择").assertExists()
    }

    @Test
    fun sessionsOpenRenameArchiveDeleteSearchAndBatch() {
        val opened = mutableListOf<String>()
        val renamed = mutableListOf<Pair<String, String>>()
        val archived = mutableListOf<Pair<String, Boolean>>()
        val deleted = mutableListOf<String>()
        var refresh = 0
        var dismiss = 0
        val blank = session("s20000000-xxxx", title = "", archived = true, messageCount = 1, datasetId = "ds2")
        val sessions = listOf(
            session("s1", "分析会话一", messageCount = 3),
            blank,
            session("s3", "空会话", messageCount = 0, reportId = null),
        )
        compose.setContent {
            DataInsightTheme {
                SessionsScreen(
                    sessions = sessions,
                    loaded = true,
                    error = "列表可能不是最新",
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
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("会话历史（2 条）").assertExists()
        compose.onNodeWithText("列表可能不是最新").assertExists()
        compose.onNodeWithText("3 条消息", substring = true).assertExists()
        compose.onNodeWithText("空会话").assertDoesNotExist()
        compose.onAllNodesWithText("打开").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1"), opened)
        compose.onNodeWithContentDescription("分析会话一的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("重命名").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("重命名会话").assertExists()
        compose.onNode(hasSetTextAction() and hasText("标题")).performTextReplacement("新标题")
        compose.onNodeWithText("确认").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1" to "新标题"), renamed)
        compose.onNodeWithContentDescription("分析会话一的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("归档").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1" to true), archived)
        compose.onNodeWithContentDescription("${blank.id}的更多动作").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消归档").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1" to true, blank.id to false), archived)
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
        compose.onNode(hasSetTextAction()).performTextInput("ds1")
        compose.waitForIdle()
        compose.onNodeWithText("分析会话一").assertExists()
        compose.onNode(hasSetTextAction()).performTextClearance()
        compose.waitForIdle()
        compose.onNodeWithText("批量选择").performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("分析会话一").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选 1 条会话？").assertExists()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("s1", "s1"), deleted)
        compose.onNodeWithText("刷新").performClick()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, refresh)
        assertEquals(1, dismiss)
    }

    @Test
    fun sessionsErrorAndUnloadedDeleteWording() {
        var deleted: String? = null
        compose.setContent {
            DataInsightTheme {
                SessionsScreen(
                    sessions = listOf(session("s1", "唯一会话")),
                    loaded = false,
                    error = "读取失败",
                    actions = SessionHistoryActions(onDelete = { deleted = it }),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("正在读取本机会话…").assertExists()
        compose.onNodeWithText("读取失败").assertExists()
        compose.onNodeWithText("会话历史（1 条）").assertExists()
        compose.onNodeWithContentDescription("唯一会话的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals("s1", deleted)
    }
}
