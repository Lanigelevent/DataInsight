package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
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
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.ui.DataInsightTheme

/**
 * S2 横屏格：屏高 <480dp 时历史入口与搜索、表格导入与正文入口各并成一行。
 *
 * 这条尺子量的不是"排版好看"，而是 S2 矩阵里那个实读过的缺陷：横屏首屏 **0 条记录**。
 * 并排之后第一条记录必须落在首屏（不滚动就看得见），且两个导入入口与历史入口都还在。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], qualifiers = "w891dp-h420dp-land", shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DatasetsScreenCompactTest {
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

    private val ocr = OcrActions(
        recognize = { _, _ -> },
        onCell = { _, _, _ -> },
        onHeader = { _, _ -> },
        onAddRow = {},
        onRemoveRow = {},
        onConfirm = {},
        onDismiss = {},
    )

    private fun datasets(n: Int) = (1..n).map {
        DatasetSummary("ds-$it", "记录$it", 10, 3, 0L, false)
    }

    private fun render(state: AppUiState) {
        compose.setContent {
            DataInsightTheme {
                DatasetsScreen(
                    state = state,
                    actions = DatasetsActions(
                        onSearch = {},                        onImport = { _, _ -> },                        onImportFile = { _, _ -> },                                               onSampleAnalyze = {},                        onSampleImported = { false },                        onDismissSampleImportError = {},                        onDismissFileImportNotice = {},                        onDelete = {},                        onHandToAgent = {},                        onExport = { _, _ -> },                        ocr = ocr,
                    ),
                )
            }
        }
    }

    @Test
    fun compactLandscape_firstRecordVisibleWithoutScrolling() {
        render(
            AppUiState(
                datasets = datasets(12),
                reportHistory = listOf(
                    zcx.datainsight.platform.ArchivedReport("r1", 0L, "旧报告", "本机 · 01-01 00:00", "# 旧报告"),
                ),
            ),
        )
        compose.onNodeWithText("记录1").assertIsDisplayed()
    }

    @Test
    fun compactLandscape_importAndHistoryEntriesStillPresent() {
        render(
            AppUiState(
                datasets = datasets(12),
                reportHistory = listOf(
                    zcx.datainsight.platform.ArchivedReport("r1", 0L, "旧报告", "本机 · 01-01 00:00", "# 旧报告"),
                ),
            ),
        )
        compose.onNodeWithText("导入文件").assertIsDisplayed()
        compose.onNodeWithText("粘贴数据或文字").assertIsDisplayed()
        compose.onNodeWithText("报告历史（1 份）").assertIsDisplayed()
    }
}