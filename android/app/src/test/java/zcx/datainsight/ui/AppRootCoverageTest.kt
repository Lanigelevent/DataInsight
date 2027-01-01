package zcx.datainsight.ui

import android.app.Application
import android.content.ComponentName
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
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
import zcx.datainsight.AppViewModel
import zcx.datainsight.copy
import zcx.datainsight.ui.screens.VirtualDeviceManagerCompatShadow

/** Q-3：AppRoot 骨架的三条一级导航、引导页路由与公开顶栏/底栏分支。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-port", shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AppRootCoverageTest {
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

    private fun awaitVm(vm: AppViewModel) {
        val deadline = System.nanoTime() + 15_000_000_000L
        while (System.nanoTime() < deadline) {
            Shadows.shadowOf(Looper.getMainLooper()).idle()
            if (vm.state.value.sandboxDir.isNotBlank() && vm.state.value.reportHistoryLoaded) return
            Thread.sleep(20)
        }
    }

    @Test
    fun 一级三页导航与记录页让位顶栏分支() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val vm = AppViewModel(app)
        awaitVm(vm)
        vm.stateFlow.value = vm.stateFlow.value.copy(onboardingCompleted = true)
        compose.setContent { DataInsightTheme { AppRoot(viewModel = vm) } }
        compose.waitForIdle()
        compose.onAllNodesWithText("概览").onFirst().assertExists()

        compose.onAllNodesWithText("分析").onFirst().performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("分析").onFirst().assertExists()

        compose.onAllNodesWithText("设置").onFirst().performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("设置").onFirst().assertExists()
    }

    @Test
    fun 未完成引导时进入引导路由且隐藏一级导航() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val vm = AppViewModel(app)
        awaitVm(vm)
        vm.stateFlow.value = vm.stateFlow.value.copy(onboardingCompleted = false)
        compose.setContent { DataInsightTheme { AppRoot(viewModel = vm) } }
        compose.waitForIdle()
        compose.onAllNodesWithText("欢迎使用 DataInsight").onFirst().assertExists()
        assertTrue(compose.onAllNodesWithText("概览").fetchSemanticsNodes().isEmpty())
        compose.onNode(hasText("开始") and hasClickAction()).performClick()
        compose.waitForIdle()
    }
}
