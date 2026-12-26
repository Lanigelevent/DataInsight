package zcx.datainsight.ui

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import zcx.datainsight.AppUiState
import zcx.datainsight.ui.screens.OverviewScreen
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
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

/** 200% 字体下 StatTile 的标签/长数字不得被裁切（真机实测发现后补的回归）。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StatTileFontScaleTest {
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

    private fun assertNoTextOverflow(text: String) {
        val results = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
        val node = compose.onNodeWithText(text).fetchSemanticsNode()
        val action = node.config[SemanticsActions.GetTextLayoutResult].action
        assertNotNull("缺少文本布局读取能力", action)
        action?.invoke(results)
        assertFalse("「$text」在 200% 字体下溢出/被截断", results.first().hasVisualOverflow)
    }

    @Test
    fun `200% 字体窄瓦片标签换行且长数字自动缩放不溢出`() {
        compose.setContent {
            val base = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(base.density, fontScale = 2f)) {
                DataInsightTheme {
                    Box(Modifier.width(104.dp)) {
                        StatTile(value = "83654", label = "正文/OCR 字")
                    }
                }
            }
        }
        compose.waitForIdle()
        assertNoTextOverflow("83654")
        assertNoTextOverflow("正文/OCR 字")
    }

    @Test
    fun `200% 字体首页 Hero 读数标签换行不截断`() {
        compose.setContent {
            val base = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(base.density, fontScale = 2f)) {
                DataInsightTheme {
                    OverviewScreen(state = AppUiState(), onOpenAnalyze = {}, onOpenModels = {})
                }
            }
        }
        compose.waitForIdle()
        assertNoTextOverflow("枚可用模型")
    }
}
