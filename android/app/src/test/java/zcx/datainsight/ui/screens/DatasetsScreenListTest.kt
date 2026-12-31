package zcx.datainsight.ui.screens

import zcx.datainsight.copy

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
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
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.ui.DataInsightTheme

/**
 * 批次A（R1 返回位置）与 S2（有数据/空态分流）的真实渲染取证。
 *
 * R1 此前只有真机/模拟器截图；本件把它变成可复跑的确定性回归：
 * 滚到中段 → 进记录 → 返回，那条记录必须仍在视口里（列表状态若留在被卸载的分支里就会回顶）。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DatasetsScreenListTest {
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

    private fun render(state: AppUiState, onRecordPageChange: (Boolean) -> Unit = {}, onSearch: (String) -> Unit = {}) {
        render({ state }, onRecordPageChange, onSearch)
    }

    private fun render(state: () -> AppUiState, onRecordPageChange: (Boolean) -> Unit = {}, onSearch: (String) -> Unit = {}) {
        compose.setContent {
            DataInsightTheme {
                DatasetsScreen(
                    state = state(),
                    actions = DatasetsActions(
                        onSearch = onSearch,                        onImport = { _, _ -> },                        onImportFile = { _, _ -> },                                               onSampleAnalyze = {},                        onSampleImported = { false },                        onDismissSampleImportError = {},                        onDismissFileImportNotice = {},                        onDelete = {},                        onRecordPageChange = onRecordPageChange,                        onHandToAgent = {},                        onExport = { _, _ -> },                        ocr = ocr,
                    ),
                )
            }
        }
    }

    private fun datasets(n: Int) = (1..n).map {
        DatasetSummary("ds-$it", "记录$it", 10, 3, 0L, false)
    }

    @Test
    fun 正文记录更多动作可进入阅读页() {
        val dataset = DatasetSummary("ds_text", "正文材料.docx", 0, 0, 1L, false, proseChars = 120)
        render(AppUiState(datasets = listOf(dataset)))
        compose.onNodeWithContentDescription("${dataset.name}的更多动作").performScrollTo().performClick()
        compose.onNodeWithText("阅读原文").performClick()
        compose.onNodeWithText("正文记录").assertIsDisplayed()
    }

    @Test
    fun returnFromChat_keepsListPosition() {
        render(AppUiState(datasets = datasets(12)))
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("记录7"))
        compose.onNodeWithText("记录7").assertIsDisplayed()
        compose.onNodeWithText("记录7").performClick()
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.onNodeWithText("记录7").assertIsDisplayed()
    }

    @Test
    fun emptyState_ctaReachableOnFirstScreen() {
        render(AppUiState(datasets = emptyList()))
        compose.onNodeWithText("导入样例并立即分析").assertIsDisplayed()
    }

    @Test
    fun loadingState_doesNotClaimThereAreNoDatasets() {
        render(AppUiState(datasetsLoading = true))
        compose.onNodeWithText("正在读取本机数据集…").assertIsDisplayed()
        compose.onNodeWithText("本机还没有数据集").assertDoesNotExist()
        compose.onNodeWithText("导入样例并立即分析").assertDoesNotExist()
    }

    @Test
    fun loadError_offersRetryInsteadOfFalseEmptyState() {
        val queries = mutableListOf<String>()
        render(AppUiState(datasetsError = "磁盘读失败", datasetQuery = "销售"), onSearch = { queries += it })
        compose.onNodeWithText("数据集清单暂时读不出").assertIsDisplayed()
        compose.onNodeWithText("磁盘读失败").assertIsDisplayed()
        compose.onNodeWithText("本机还没有数据集").assertDoesNotExist()
        compose.onNodeWithText("重试读取").performClick()
        org.junit.Assert.assertEquals(listOf("销售"), queries)
    }

    @Test
    fun ocrLanguageChip_showsCurrentSelection() {
        render(AppUiState())
        compose.onNodeWithText("中文").performScrollTo().assertIsSelected()
        compose.onNodeWithText("英文 / 数字").performScrollTo().performClick()
        compose.onNodeWithText("英文 / 数字").assertIsSelected()
        compose.onNodeWithText("中文").assertIsNotSelected()
    }

    @Test
    fun nonEmpty_pastePanelCarriesClipboardAndCamera() {
        render(AppUiState(datasets = datasets(1)))
        compose.onNodeWithText("粘贴表格文本（CSV / TSV / HTML 表格）").assertDoesNotExist()
        compose.onNodeWithText("粘贴数据或文字").performClick()
        compose.onNodeWithText("从剪贴板读取").assertExists()
        compose.onNodeWithText("拍一张表格").assertExists()
    }

    @Test
    fun vmQueryChange_syncsSearchField() {
        val state = mutableStateOf(AppUiState(datasets = datasets(1), datasetQuery = "旧查询"))
        render({ state.value })
        compose.onNodeWithText("旧查询").assertIsDisplayed()
        compose.runOnIdle {
            state.value = state.value.copy(datasetQuery = "")
        }
        compose.waitForIdle()
        compose.onNodeWithText("旧查询").assertDoesNotExist()
    }

    @Test
    fun recordPage_openThenClose_reportsToOuterChrome() {
        val seen = mutableListOf<Boolean>()
        render(AppUiState(datasets = datasets(1)), onRecordPageChange = { seen.add(it) })
        compose.waitForIdle()
        assertTrue("列表页不应声称自己占着全屏，现读：$seen", seen.isEmpty() || seen.last() == false)
        compose.onNodeWithText("记录1").performClick()
        compose.waitForIdle()
        assertTrue("进入记录页后要通知外层让位，现读：$seen", seen.lastOrNull() == true)
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()
        assertTrue("退出记录页后要收回（否则顶栏永远不回来），现读：$seen", seen.lastOrNull() == false)
    }

    @Test
    fun textRecordPage_alsoSuppressesOuterChrome() {
        val seen = mutableListOf<Boolean>()
        val prose = DatasetSummary("ds-p", "散文", 0, 0, 0L, false, proseChars = 120)
        render(AppUiState(datasets = listOf(prose)), onRecordPageChange = { seen.add(it) })
        compose.onNodeWithText("散文").performClick()
        compose.waitForIdle()
        assertTrue("正文记录页也要让外层让位（只认聊天就是半边修），现读：$seen", seen.lastOrNull() == true)
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()
        assertTrue("退出正文页后要收回，现读：$seen", seen.lastOrNull() == false)
    }

    @Test
    fun 结构计数卡片显示表格张数与图片数而不是行列() {
        val dataset = DatasetSummary(
            "ds_metrics", "管廊连接围护监测方案.docx", 26, 4, 1L, false,
            format = "docx", proseChars = 43000, tableCount = 18, imageCount = 74, ocrImageCount = 32,
        )
        render(AppUiState(datasets = listOf(dataset)))
        compose.onNodeWithText("表格 18 张 · 文字 43000 字 · 图片 74 张（OCR 32 张）", substring = true)
            .assertIsDisplayed()
        compose.onNodeWithText("26 行 × 4 列", substring = true).assertDoesNotExist()
    }
}
