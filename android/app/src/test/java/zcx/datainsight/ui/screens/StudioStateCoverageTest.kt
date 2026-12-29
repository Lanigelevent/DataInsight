package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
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
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.StudioModel
import zcx.datainsight.platform.StudioModels
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.ui.DataInsightTheme

/** 1.2.30 M2-2：Studio 登录/状态/模型卡的有数据与异常状态分支。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StudioStateCoverageTest {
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

    private fun status(
        enabled: Boolean = false,
        ready: Boolean = false,
        canPersist: Boolean = true,
        problem: String = "",
        verified: Boolean? = null,
    ) = StudioStatus(
        enabled = enabled, ready = ready, mode = "sms", model = if (ready) "step-5" else "",
        source = if (ready) "sms" else "", savedAt = if (ready) 1L else 0L,
        verifiedStudio = verified, configProblem = problem, sessionProblem = "", canPersist = canPersist,
    )

    @Test
    fun 未读取与读取中状态都渲染状态卡() {
        compose.setContent { DataInsightTheme { StudioScreen(state = AppUiState(studio = null, studioLoading = true)) } }
        compose.waitForIdle()
        compose.onNodeWithText("读取中").assertExists()
    }

    @Test
    fun 未登录带错误通知与模型目录错误时渲染各分支并可打开登录表单() {
        val state = AppUiState(
            studio = status(enabled = true, problem = "配置坏了", verified = false),
            studioError = "读取 Studio 状态失败",
            studioNotice = "上一次登录已过期",
            studioSentTo = "138****5678",
            studioCooldownUntil = System.currentTimeMillis() + 60_000,
            studioModels = StudioModels(listOf(StudioModel("step-5", "Step 5", true)), "fallback", "内置兜底"),
            studioModelsError = "模型目录拉取失败",
            studioToggling = true,
        )
        compose.setContent { DataInsightTheme { StudioScreen(state = state) } }
        compose.waitForIdle()
        compose.onNodeWithText("读取 Studio 状态失败").assertExists()
        compose.onNodeWithText("上一次登录已过期").assertExists()
        compose.onNodeWithText("登录组件有配置问题：配置坏了").assertExists()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("登录 Step Studio") and hasClickAction())
        compose.onNode(hasText("登录 Step Studio") and hasClickAction()).performClick()
        compose.waitForIdle()
        list.performScrollToNode(hasText("手机号"))
        compose.onAllNodes(hasText("手机号")).onFirst().assertExists()
        list.performScrollToNode(hasText("粘贴登录态（兜底）"))
        compose.onNodeWithText("粘贴登录态（兜底）").assertExists()
    }

    @Test
    fun 已登录就绪时渲染站点模型并可打开退出确认与取消() {
        val state = AppUiState(
            studio = status(enabled = true, ready = true, verified = true),
            studioModels = StudioModels(
                listOf(StudioModel("step-5", "Step 5", true), StudioModel("step-4", "Step 4", false)),
                "site", "来自站点清单",
            ),
        )
        compose.setContent { DataInsightTheme { StudioScreen(state = state) } }
        compose.waitForIdle()
        compose.onAllNodes(hasText("已登录")).onFirst().assertExists()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("退出登录"))
        compose.onAllNodes(hasText("退出登录")).onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("退出 Step Studio 登录？").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
    }

    @Test
    fun 无法持久化且未登录时显示不可用状态() {
        val state = AppUiState(studio = status(enabled = false, ready = false, canPersist = false))
        compose.setContent { DataInsightTheme { StudioScreen(state = state) } }
        compose.waitForIdle()
        compose.onNodeWithText("不可用：无法读取登录信息").assertExists()
    }
}
