package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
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
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.ui.DataInsightTheme

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ChatScreenHistoryTest {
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
    fun selectedDatasetShowsItsArchivedReportsAndPreview() {
        val dataset = DatasetSummary("ds-1", "方案.docx", 0, 0, 1L, false, proseChars = 120)
        val archive = ArchivedReport(
            id = "agent|ds-1|time|1",
            savedAt = 1L,
            title = "旧方案报告",
            subtitle = "本机模型 · 01-01 00:00",
            markdown = "## 旧结论\n\n这是上一份报告正文。",
            datasetId = "ds-1",
        )
        compose.setContent {
            DataInsightTheme {
                ChatScreen(
                    state = AppUiState(reportHistory = listOf(archive), reportHistoryLoaded = true),
                    dataset = dataset,
                )
            }
        }
        compose.onNodeWithText("历史报告（1 份）").assertIsDisplayed()
        compose.onNodeWithText("旧方案报告", substring = true).performClick()
        compose.onNodeWithText("旧结论").assertIsDisplayed()
    }
}
