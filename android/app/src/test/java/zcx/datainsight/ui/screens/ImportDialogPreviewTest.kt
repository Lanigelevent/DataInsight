package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTextInput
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
import zcx.datainsight.ui.DataInsightTheme

/**
 * 步 5.4-B 预览说明：HTML 表格粘贴在**导入前**给出识别结果（列 × 行）与嵌套/脚本处理口径；
 * 普通 CSV 不出现预览段（不制造幻觉）。预览解析与导入动线同源（HtmlTable.parse）。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ImportDialogPreviewTest {
    private val compose = createComposeRule()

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

    private fun render() {
        compose.setContent {
            DataInsightTheme {
                ImportDialog(onDismiss = {}, onImport = { _, _ -> })
            }
        }
    }

    /** 表格输入框按 label 文本定位（名称框同一行也有输入动作，不能按下标猜）。 */
    private fun typeTableText(text: String) {
        compose.onNode(hasText("数据或文字（表格第一行为表头；正文可空行分段）") and hasSetTextAction()).performTextInput(text)
    }

    @Test
    fun htmlTablePreviewShowsShapeAndNestedNote() {
        render()
        typeTableText(
            "<table><tr><th>门店</th><th>销售额</th></tr><tr><td>东店</td><td>1200</td></tr>" +
                "<tr><td><table><tr><td>嵌套</td></tr></table></td><td>1</td></tr></table>",
        )
        compose.onNodeWithText("识别为网页表格：2 列 × 2 行数据（首行为表头）", substring = true).assertIsDisplayed()
        compose.onNodeWithText("嵌套表已忽略", substring = true).assertIsDisplayed()
    }

    @Test
    fun nonTableHtmlSaysItWillBeRejected() {
        render()
        typeTableText("<div>没有表格</div>")
        compose.onNodeWithText("没有可导入的顶层表格", substring = true).assertIsDisplayed()
    }

    @Test
    fun plainCsvShowsNoHtmlPreview() {
        render()
        typeTableText("门店,销售额\n东店,1200")
        val hits = compose.onAllNodesWithText("识别为网页表格", substring = true).fetchSemanticsNodes()
        assertTrue("普通 CSV 不该出现网页表格预览", hits.isEmpty())
    }
}
