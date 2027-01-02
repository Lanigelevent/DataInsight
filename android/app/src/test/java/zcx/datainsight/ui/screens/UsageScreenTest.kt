package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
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
import org.junit.Rule
import org.junit.Test
import org.junit.runner.Description
import org.junit.rules.RuleChain
import org.junit.rules.TestRule
import org.junit.runners.model.Statement
import org.junit.runner.RunWith
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import zcx.datainsight.presentation.usage.UsageUiState
import zcx.datainsight.platform.agent.UsageDaySummary
import zcx.datainsight.platform.agent.UsageModelSummary
import zcx.datainsight.platform.agent.UsageSummary
import zcx.datainsight.platform.agent.UsageTotals
import zcx.datainsight.ui.DataInsightTheme

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UsageScreenTest {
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

    private fun summary() = UsageSummary(
        periodDays = 7,
        fromDay = "2026-12-20",
        toDay = "2026-12-26",
        totals = UsageTotals(
            calls = 3, ok = 2, failed = 1, tokens = 150, tokensUnreported = 1,
            totalMs = 1500, ttftReported = 2, totalTtftMs = 150,
        ),
        models = listOf(UsageModelSummary("qwen", "local", 2, 1, 1, 130, 1, 1200)),
        days = listOf(UsageDaySummary("2026-12-25", 2, 130)),
    )

    @Test
    fun 用量页展示汇总并按周期回调() {
        var picked: Int? = null
        compose.setContent {
            DataInsightTheme {
                UsageScreen(
                    usage = UsageUiState(periodDays = 7, summary = summary()),
                    onSelectPeriod = { picked = it },
                    onRetry = {},
                )
            }
        }
        compose.onNodeWithText("概览").assertIsDisplayed()
        compose.onNodeWithText("统计窗口 2026-12-20 至 2026-12-26（7 天）").assertIsDisplayed()
        compose.onNodeWithText("近 30 天").performClick()
        assertEquals(30, picked)
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText("按模型"))
        compose.onNodeWithText("按模型").assertIsDisplayed()
    }

    @Test
    fun 零调用汇总显示空态提示而不是错误卡() {
        val empty = UsageSummary(
            periodDays = 7,
            fromDay = "2026-12-20",
            toDay = "2026-12-26",
            totals = UsageTotals(
                calls = 0, ok = 0, failed = 0, tokens = 0, tokensUnreported = 0,
                totalMs = 0, ttftReported = 0, totalTtftMs = 0,
            ),
            models = emptyList(),
            days = emptyList(),
        )
        compose.setContent {
            DataInsightTheme {
                UsageScreen(
                    usage = UsageUiState(periodDays = 7, summary = empty),
                    onSelectPeriod = {},
                    onRetry = {},
                )
            }
        }
        compose.onNodeWithText("还没有模型调用记录：用模型跑一次分析后，这里会显示次数、耗时与 token。").assertIsDisplayed()
        compose.onNodeWithText("暂时读不到用量").assertDoesNotExist()
    }

    @Test
    fun 用量页错误态明确说读不出并可重试() {
        var retry = 0
        compose.setContent {
            DataInsightTheme {
                UsageScreen(
                    usage = UsageUiState(periodDays = 7, error = "读不到用量台账"),
                    onSelectPeriod = {},
                    onRetry = { retry++ },
                )
            }
        }
        compose.onNodeWithText("暂时读不到用量").assertIsDisplayed()
        compose.onNodeWithText("读不到用量台账").assertIsDisplayed()
        compose.onNodeWithText("重试").performClick()
        assertEquals(1, retry)
    }
}
