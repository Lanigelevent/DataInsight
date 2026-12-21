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
import org.junit.Assert.assertTrue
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
import zcx.datainsight.AppUiState
import zcx.datainsight.ui.DataInsightTheme

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OverviewScreenTest {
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

    @Test
    fun globalOverviewShowsContentModelsOutputsAndDiagnostics() {
        var openedModels = false
        compose.setContent {
            DataInsightTheme {
                OverviewScreen(
                    state = AppUiState(),
                    onOpenAnalyze = {},
                    onOpenModels = { openedModels = true },
                )
            }
        }
        compose.onNodeWithText("本机工作台").assertIsDisplayed()
        compose.onNodeWithText("数据与内容").assertIsDisplayed()
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText("已配置模型"))
        compose.onNodeWithText("已配置模型").assertIsDisplayed()
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText("分析产出"))
        compose.onNodeWithText("分析产出").assertIsDisplayed()
        compose.onNodeWithText("当前配置").assertDoesNotExist()
        compose.onNodeWithText("最近一次分析").assertDoesNotExist()
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText("查看模型与接入"))
        compose.onNodeWithText("查看模型与接入").performClick()
        assertTrue(openedModels)
    }
}
