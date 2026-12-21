package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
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
import zcx.datainsight.ui.DataInsightTheme

/**
 * 批次B（R3）的真实渲染取证：历史预览默认阅读版，原文是开关；预览与带走那份同源。
 * 此前这一格只有静态判据＋设备两帧，本件让它在 JVM 上可复跑。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ReportHistoryReadingTest {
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

    private val markdown = "## 分析要点\n\n- 生成时间：2026-11-19\n\n**结论**：一句。"

    private fun render() {
        compose.setContent {
            DataInsightTheme {
                ReportsScreen(
                    entries = listOf(ArchivedReport("r1", 0L, "分析智能体 · 销售表", "不使用 AI 模型", markdown)),
                    loaded = true,
                    actions = ReportHistoryActions(
                        onDelete = {},
                        onClear = {},
                        onExport = { _, _ -> },
                        onDismiss = {},
                    ),
                )
            }
        }
    }

    @Test
    fun notLoaded_doesNotClaimArchiveIsEmpty() {
        compose.setContent {
            DataInsightTheme {
                ReportsScreen(
                    entries = emptyList(),
                    loaded = false,
                    actions = ReportHistoryActions(onDismiss = {}),
                )
            }
        }
        compose.onNodeWithText("正在读取本机报告归档…").assertExists()
        compose.onNodeWithText("还没有归档的报告：每轮成功的分析会自动存一份。").assertDoesNotExist()
    }

    @Test
    fun sessions_notLoaded_doesNotClaimThereAreNone() {
        compose.setContent {
            DataInsightTheme {
                SessionsScreen(
                    sessions = emptyList(),
                    loaded = false,
                    error = null,
                    actions = SessionHistoryActions(onDismiss = {}),
                )
            }
        }
        compose.onNodeWithText("正在读取本机会话…").assertExists()
        compose.onNodeWithText("还没有可显示的会话：完成一次分析后，这里会保留报告与追问记录。").assertDoesNotExist()
    }

    @Test
    fun sessions_loadedEmpty_saysThereAreNone() {
        compose.setContent {
            DataInsightTheme {
                SessionsScreen(
                    sessions = emptyList(),
                    loaded = true,
                    error = null,
                    actions = SessionHistoryActions(onDismiss = {}),
                )
            }
        }
        compose.onNodeWithText("还没有可显示的会话：完成一次分析后，这里会保留报告与追问记录。").assertExists()
    }

    @Test
    fun preview_defaultsToReadingVersion() {
        render()
        compose.onNodeWithText("预览").performClick()
        compose.onNodeWithText("分析要点").assertExists()
        compose.onNodeWithText("## 分析要点", substring = true).assertDoesNotExist()
        compose.onNodeWithText("- 生成时间：", substring = true).assertDoesNotExist()
    }

    @Test
    fun rawToggle_showsMarkers_andSwitchesBack() {
        render()
        compose.onNodeWithText("预览").performClick()
        compose.onNodeWithText("原文").performClick()
        compose.onNodeWithText("## 分析要点", substring = true).assertExists()
        compose.onNodeWithText("阅读版").performClick()
        compose.onNodeWithText("## 分析要点", substring = true).assertDoesNotExist()
    }

    @Test
    fun rowShowsOneTimeNotTwo() {
        compose.setContent {
            DataInsightTheme {
                ReportsScreen(
                    entries = listOf(
                        ArchivedReport("r1", 0L, "分析智能体 · 销售表",
                            "不使用 AI 模型（固定规则） · 11-19 01:23:30", markdown),
                    ),
                    loaded = true,
                    actions = ReportHistoryActions(
                        onDelete = {},
                        onClear = {},
                        onExport = { _, _ -> },
                        onDismiss = {},
                    ),
                )
            }
        }
        // R7：行里只留保存时间＋由谁生成；完整生成时间在预览正文里，不在行里重复。
        compose.onNodeWithText("不使用 AI 模型（固定规则）", substring = true).assertExists()
        compose.onNodeWithText("01:23:30", substring = true).assertDoesNotExist()
        compose.onNodeWithText("预览").performClick()
        compose.onNodeWithText("生成时间：", substring = true).assertExists()
    }
}