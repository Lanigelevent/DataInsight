package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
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
import zcx.datainsight.AppUiState
import zcx.datainsight.ui.AppNavigationRail
import zcx.datainsight.ui.DataInsightTheme

/** V3 自适应导航/宽屏内容：侧边栏可选中可跳转，设置页 Expanded 双栏同时可读。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], qualifiers = "w900dp-h900dp-land", shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AdaptiveNavigationTest {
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
    fun 宽屏侧边导航显示三个一级目的地并可切换() {
        val picked = mutableListOf<String>()
        compose.setContent {
            DataInsightTheme {
                AppNavigationRail(route = "home", expanded = true) { picked += it }
            }
        }
        compose.onNodeWithText("概览").assertIsDisplayed().assertIsSelected()
        compose.onNodeWithText("分析").assertIsDisplayed().performClick()
        compose.onNodeWithText("设置").assertIsDisplayed().performClick()
        assertEquals(listOf("datasets", "settings"), picked)
    }

    @Test
    fun 宽屏设置页拆为双栏且两栏卡片同时在场() {
        compose.setContent {
            DataInsightTheme { SettingsScreen(state = AppUiState()) }
        }
        compose.onNodeWithText("存储").assertIsDisplayed()
        compose.onNodeWithText("外观").assertIsDisplayed()
        compose.onNodeWithText("备份与恢复").assertIsDisplayed()
        compose.onNodeWithText("模型与接入").assertIsDisplayed()
    }
}
