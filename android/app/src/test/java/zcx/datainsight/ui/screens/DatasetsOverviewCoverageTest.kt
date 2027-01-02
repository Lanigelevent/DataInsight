package zcx.datainsight.ui.screens

import zcx.datainsight.copy

import android.app.Activity
import android.app.Application
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.core.app.ActivityOptionsCompat
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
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
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.DestructiveWording
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.OcrPreview
import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.dataset.DatasetProblem
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.ui.DataInsightTheme
import zcx.datainsight.ui.LocalAppWindowSize
import zcx.datainsight.ui.appWindowSizeOf
import java.io.File

/**
 * Q-3 分支覆盖补测：数据集页（DatasetsScreen / DsUi / DsSections）与概览页（OverviewScreen）的
 * 状态分流、弹窗、批量选择、搜索命中、OCR 预览、导入/导出/样例回执与概览模型/报告/错误分支。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp", shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DatasetsOverviewCoverageTest {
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

    private fun ocr(
        recognize: (Uri, Boolean) -> Unit = { _, _ -> },
        onCell: (Int, Int, String) -> Unit = { _, _, _ -> },
        onHeader: (Int, String) -> Unit = { _, _ -> },
        onAddRow: () -> Unit = {},
        onRemoveRow: (Int) -> Unit = {},
        onConfirm: () -> Unit = {},
        onDismiss: () -> Unit = {},
    ) = OcrActions(
        recognize = recognize,
        onCell = onCell,
        onHeader = onHeader,
        onAddRow = onAddRow,
        onRemoveRow = onRemoveRow,
        onConfirm = onConfirm,
        onDismiss = onDismiss,
    )

    private fun screenActions(
        onSearch: (String) -> Unit = {},
        onImport: (String, String) -> Unit = { _, _ -> },
        onImportFile: (Uri, Boolean) -> Unit = { _, _ -> },
        onSampleAnalyze: () -> Unit = {},
        onSampleImported: () -> Boolean = { false },
        onDismissSampleImportError: () -> Unit = {},
        onDismissFileImportNotice: () -> Unit = {},
        onDismissRunError: () -> Unit = {},
        onDelete: (String) -> Unit = {},
        onReimport: (String, Boolean) -> Unit = { _, _ -> },
        onDeleteProblem: (String) -> Unit = {},
        onHandToAgent: (String) -> Unit = {},
        onExport: (String, ExportFormat) -> Unit = { _, _ -> },
        onOpenTextRecord: (String) -> Unit = {},
        onCloseTextRecord: () -> Unit = {},
        onRecordPageChange: (Boolean) -> Unit = {},
        onOpenReports: () -> Unit = {},
        onOpenSessions: () -> Unit = {},
        ocrActions: OcrActions? = null,
    ) = DatasetsActions(
        onSearch = onSearch,
        onImport = onImport,
        onImportFile = onImportFile,
        onSampleAnalyze = onSampleAnalyze,
        onSampleImported = onSampleImported,
        onDismissSampleImportError = onDismissSampleImportError,
        onDismissFileImportNotice = onDismissFileImportNotice,
        onDismissRunError = onDismissRunError,
        onDelete = onDelete,
        onReimport = onReimport,
        onDeleteProblem = onDeleteProblem,
        onHandToAgent = onHandToAgent,
        onExport = onExport,
        ocr = ocrActions ?: ocr(),
        onOpenReports = onOpenReports,
        onOpenSessions = onOpenSessions,
        onOpenTextRecord = onOpenTextRecord,
        onCloseTextRecord = onCloseTextRecord,
        onRecordPageChange = onRecordPageChange,
    )

    private fun renderDatasets(
        state: AppUiState,
        actions: DatasetsActions = screenActions(),
        openChat: PendingChatOpen? = null,
        onConsumeOpenChat: () -> Unit = {},
    ) {
        compose.setContent {
            DataInsightTheme {
                DatasetsScreen(
                    state = state,
                    actions = actions,
                    openChat = openChat,
                    onConsumeOpenChat = onConsumeOpenChat,
                )
            }
        }
        compose.waitForIdle()
    }

    private fun reveal(text: String, substring: Boolean = false) {
        compose.onAllNodes(hasScrollAction()).onFirst()
            .performScrollToNode(hasText(text, substring = substring))
    }

    private fun dataset(
        id: String = "ds-1",
        name: String = "记录1",
        rows: Int = 10,
        columns: Int = 3,
        importedAt: Long = System.currentTimeMillis(),
        format: String = "csv",
        proseChars: Int = 0,
        tableCount: Int = 0,
        imageCount: Int = 0,
        ocrImageCount: Int = 0,
    ) = DatasetSummary(
        datasetId = id,
        name = name,
        rows = rows,
        columns = columns,
        importedAt = importedAt,
        hasTime = false,
        format = format,
        proseChars = proseChars,
        tableCount = tableCount,
        imageCount = imageCount,
        ocrImageCount = ocrImageCount,
    )

    private fun report(
        id: String,
        title: String,
        subtitle: String = "本机模型",
        datasetId: String = "ds-1",
    ) = ArchivedReport(
        id = id,
        savedAt = 1L,
        title = title,
        subtitle = subtitle,
        markdown = "# $title",
        datasetId = datasetId,
    )

    private fun session(
        id: String,
        title: String = "会话$id",
        messageCount: Int = 1,
        reportId: String? = null,
        datasetId: String = "ds-1",
    ) = SessionSummary(
        id = id,
        agentId = "agent",
        datasetId = datasetId,
        title = title,
        createdAt = 1L,
        updatedAt = 1L,
        archived = false,
        reportId = reportId,
        messageCount = messageCount,
    )

    private fun model(id: String, channel: Channel?, ready: Boolean) = ModelOption(
        id = id,
        label = "模型$id",
        sourceLabel = "本机模型",
        channel = channel,
        detail = "d",
        ready = ready,
        blockedReason = null,
    )

    private class RecordingRegistry : ActivityResultRegistry() {
        var launches = 0
        var lastRequestCode = -1
        override fun <I, O> onLaunch(
            requestCode: Int,
            contract: ActivityResultContract<I, O>,
            input: I,
            options: ActivityOptionsCompat?,
        ) {
            launches += 1
            lastRequestCode = requestCode
        }
    }

    // ---------------------------------------------------------------- DatasetsScreen 状态分流

    @Test
    fun loadingStateShowsLoadingInsteadOfEmptyCta() {
        renderDatasets(AppUiState(datasetsLoading = true))
        compose.onNodeWithText("正在读取本机数据集…").assertIsDisplayed()
        compose.onNodeWithText("本机还没有数据集").assertDoesNotExist()
        compose.onNodeWithText("导入样例并立即分析").assertDoesNotExist()
    }

    @Test
    fun emptySampleImportingShowsProgressAndErrorRetryDismiss() {
        var analyzes = 0
        var dismisses = 0
        renderDatasets(
            AppUiState(sampleImporting = true, sampleImportError = "样例文件读不出"),
            actions = screenActions(
                onSampleAnalyze = { analyzes += 1 },
                onDismissSampleImportError = { dismisses += 1 },
            ),
        )
        compose.onNodeWithText("正在导入样例并分析…").assertIsDisplayed().assertIsNotEnabled()
        reveal("样例一键动线没走完：样例文件读不出")
        compose.onNodeWithText("重试").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("先忽略，稍后手动导入").performClick()
        compose.waitForIdle()
        assertEquals(1, analyzes)
        assertEquals(1, dismisses)
    }

    @Test
    fun emptyStateCtaAndProblemClearDialog() {
        var analyzes = 0
        val cleared = mutableListOf<String>()
        renderDatasets(
            AppUiState(dataProblems = listOf(DatasetProblem("bad.json", "损坏的数据集"))),
            actions = screenActions(
                onSampleAnalyze = { analyzes += 1 },
                onDeleteProblem = { cleared.add(it) },
            ),
        )
        compose.onNodeWithText("导入样例并立即分析").performClick()
        compose.waitForIdle()
        assertEquals(1, analyzes)

        reveal("bad.json：损坏的数据集")
        compose.onNodeWithText("bad.json：损坏的数据集").assertIsDisplayed()
        compose.onNodeWithText("清掉这一件").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("清掉这一件读不出的记录？").assertExists()
        compose.onNodeWithText(DestructiveWording.clearProblemRecord("bad.json", "损坏的数据集")).assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("清掉这一件读不出的记录？").assertDoesNotExist()

        compose.onNodeWithText("清掉这一件").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认清掉").performClick()
        compose.waitForIdle()
        assertEquals(listOf("bad.json"), cleared)
        compose.onNodeWithText("清掉这一件读不出的记录？").assertDoesNotExist()
    }

    @Test
    fun loadErrorRetryPassesCurrentQuery() {
        val queries = mutableListOf<String>()
        renderDatasets(
            AppUiState(datasetsError = "磁盘读失败", datasetQuery = "销售"),
            actions = screenActions(onSearch = { queries.add(it) }),
        )
        compose.onNodeWithText("数据集清单暂时读不出").assertIsDisplayed()
        compose.onNodeWithText("磁盘读失败").assertIsDisplayed()
        compose.onNodeWithText("本机还没有数据集").assertDoesNotExist()
        compose.onNodeWithText("重试读取").performClick()
        compose.waitForIdle()
        assertEquals(listOf("销售"), queries)
    }

    @Test
    fun nonEmptyOverviewMigrationFilterAndRunErrorDismiss() {
        var dismissRun = 0
        val state = AppUiState(
            datasets = listOf(
                dataset(id = "t1", name = "表一", format = "csv", tableCount = 2, imageCount = 1, ocrImageCount = 1),
                dataset(id = "p1", name = "文一", format = "docx", rows = 0, columns = 0, proseChars = 500, imageCount = 1, ocrImageCount = 1),
                dataset(id = "m1", name = "混一", format = "docx", rows = 2, columns = 2, proseChars = 200, tableCount = 1, imageCount = 2, ocrImageCount = 0),
            ),
            dataProblems = listOf(DatasetProblem("bad.json", "损坏")),
            sandboxUsed = 3,
            sandboxCapacity = 20,
            datasetMigrationNote = "旧库有 2 件没搬",
            runError = "数据库忙",
        )
        renderDatasets(
            state,
            actions = screenActions(onDismissRunError = { dismissRun += 1 }),
        )
        reveal("本机数据概况")
        compose.onNodeWithText("本机数据概况").assertIsDisplayed()
        compose.onNodeWithText("3 份材料").assertExists()
        compose.onNodeWithText("数据集落在本机私有目录 · 已用 3 / 20 份 · 1 件读不出").assertExists()
        reveal("共 3 份 · 落在本机应用私有目录，换机不会跟着走")
        compose.onNodeWithText("共 3 份 · 落在本机应用私有目录，换机不会跟着走").assertExists()
        reveal("旧库有 2 件没搬")
        compose.onNodeWithText("旧库有 2 件没搬").assertExists()
        reveal("上一次执行失败：数据库忙")
        reveal("知道了")
        compose.onNodeWithText("知道了").performClick()
        compose.waitForIdle()
        assertEquals(1, dismissRun)

        reveal("文一")
        compose.onNodeWithText("文一").assertExists()
        reveal("表一")
        compose.onNodeWithText("表一").assertExists()
        reveal("混一")
        compose.onNodeWithText("混一").assertExists()

        reveal("正文")
        compose.onNodeWithText("正文").performClick()
        compose.waitForIdle()
        reveal("文一")
        compose.onNodeWithText("文一").assertExists()
        compose.onNodeWithText("表一").assertDoesNotExist()
        compose.onNodeWithText("混一").assertDoesNotExist()

        reveal("混合材料")
        compose.onNodeWithText("混合材料").performClick()
        compose.waitForIdle()
        reveal("混一")
        compose.onNodeWithText("混一").assertExists()
        compose.onNodeWithText("文一").assertDoesNotExist()

        reveal("表格")
        compose.onNodeWithText("表格").performClick()
        compose.waitForIdle()
        reveal("表一")
        compose.onNodeWithText("表一").assertExists()
        compose.onNodeWithText("混一").assertDoesNotExist()

        reveal("全部")
        compose.onNodeWithText("全部").performClick()
        compose.waitForIdle()
        reveal("表一")
        compose.onNodeWithText("表一").assertExists()
        reveal("文一")
        compose.onNodeWithText("文一").assertExists()
        reveal("混一")
        compose.onNodeWithText("混一").assertExists()
    }

    // ---------------------------------------------------------------- 搜索与历史入口

    @Test
    fun searchHitsReportsAndSessionsAndClickThrough() {
        var reports = 0
        var sessions = 0
        val state = AppUiState(
            datasets = listOf(dataset(id = "ds1", name = "记录1")),
            datasetQuery = "rpt",
            reportHistory = listOf(report("r1", "RPT 月报"), report("r2", "其他报告")),
            sessionCache = listOf(
                session("rpt-session-123456", title = "", messageCount = 1),
                session("other", title = "rpt 会话", messageCount = 1),
                session("hidden", title = "rpt hidden", messageCount = 0, reportId = null),
            ),
        )
        renderDatasets(
            state,
            actions = screenActions(
                onOpenReports = { reports += 1 },
                onOpenSessions = { sessions += 1 },
            ),
        )
        reveal("RPT 月报")
        compose.onNodeWithText("报告历史（匹配 1 份）").assertExists()
        compose.onNodeWithText("会话历史（匹配 2 条）").assertExists()
        compose.onNodeWithText("会话 rpt-sess").assertExists()
        compose.onNodeWithText("rpt hidden").assertDoesNotExist()
        compose.onNodeWithText("RPT 月报").performClick()
        compose.waitForIdle()
        reveal("rpt 会话")
        compose.onNodeWithText("rpt 会话").performClick()
        compose.waitForIdle()
        assertEquals(1, reports)
        assertEquals(1, sessions)
    }

    @Test
    fun searchNoMatchShowsNoGlobalHits() {
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset()),
                datasetQuery = "找不到的关键词",
                reportHistory = listOf(report("r1", "周报")),
                sessionCache = listOf(session("s1", "会话一", 1)),
            ),
        )
        compose.onNodeWithText("报告历史（匹配", substring = true).assertDoesNotExist()
        compose.onNodeWithText("会话历史（匹配", substring = true).assertDoesNotExist()
    }

    @Test
    fun searchNoMatchKeepsSearchBoxAndOffersClear() {
        val searches = mutableListOf<String>()
        compose.setContent {
            DataInsightTheme {
                DatasetsScreen(
                    state = AppUiState(datasets = emptyList(), datasetQuery = "找不到的关键词"),
                    actions = screenActions(onSearch = { searches += it }),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("找不到的关键词").assertIsDisplayed()
        compose.onNodeWithText("没有匹配「找不到的关键词」的数据集").assertExists()
        compose.onNodeWithText("清空搜索").performClick()
        compose.waitForIdle()
        assertTrue(searches.isNotEmpty() && searches.all { it == "" })
    }

    @Test
    fun searchResultsLabelMatchCountAndLoadingWithListDoesNotFlashCard() {
        compose.setContent {
            DataInsightTheme {
                DatasetsScreen(
                    state = AppUiState(datasets = listOf(dataset()), datasetQuery = "记录", datasetsLoading = true),
                    actions = screenActions(),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("正在读取本机数据集…").assertDoesNotExist()
        reveal("本机数据概况")
        compose.onNodeWithText("匹配 1 份").assertExists()
        compose.onNodeWithText("1 份材料").assertDoesNotExist()
        reveal("匹配 1 份 · 仅保存在本机")
        compose.onNodeWithText("匹配 1 份 · 仅保存在本机").assertExists()
    }

    @Test
    fun searchFieldSyncsViewModelAndAcceptsTyping() {
        val state = mutableStateOf(
            AppUiState(datasets = listOf(dataset()), datasetQuery = "旧查询"),
        )
        compose.setContent {
            DataInsightTheme {
                DatasetsScreen(state = state.value, actions = screenActions())
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("旧查询").assertIsDisplayed()
        compose.runOnIdle { state.value = state.value.copy(datasetQuery = "") }
        compose.waitForIdle()
        compose.onNodeWithText("旧查询").assertDoesNotExist()
        compose.onNode(hasSetTextAction()).performTextInput("新词")
        compose.waitForIdle()
        compose.onNodeWithText("新词").assertExists()
    }

    @Test
    fun historyEntriesBothVisibleCountsAndClicks() {
        var reports = 0
        var sessions = 0
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset()),
                reportHistory = listOf(report("r1", "周报")),
                sessionCache = listOf(
                    session("s1", "会话一", messageCount = 1),
                    session("s2", "隐藏会话", messageCount = 0, reportId = null),
                ),
            ),
            actions = screenActions(
                onOpenReports = { reports += 1 },
                onOpenSessions = { sessions += 1 },
            ),
        )
        compose.onNodeWithText("报告历史（1 份）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("会话历史（1 条）").performClick()
        compose.waitForIdle()
        assertEquals(1, reports)
        assertEquals(1, sessions)
    }

    @Test
    fun historyEntriesOnlyReportsWhenNoSessions() {
        var reports = 0
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset()),
                reportHistory = listOf(report("r1", "周报")),
                sessionCache = emptyList(),
            ),
            actions = screenActions(onOpenReports = { reports += 1 }),
        )
        compose.onNodeWithText("会话历史（", substring = true).assertDoesNotExist()
        compose.onNodeWithText("报告历史（1 份）").performClick()
        compose.waitForIdle()
        assertEquals(1, reports)
    }

    @Test
    fun historyEntriesOnlySessionsWhenNoReports() {
        var sessions = 0
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset()),
                reportHistory = emptyList(),
                sessionCache = listOf(session("s1", "会话一", messageCount = 1)),
            ),
            actions = screenActions(onOpenSessions = { sessions += 1 }),
        )
        compose.onNodeWithText("报告历史（", substring = true).assertDoesNotExist()
        compose.onNodeWithText("会话历史（1 条）").performClick()
        compose.waitForIdle()
        assertEquals(1, sessions)
    }

    // ---------------------------------------------------------------- 数据集卡片与菜单

    @Test
    fun cardMenuExportPickerDismissAndPick() {
        val exports = mutableListOf<Pair<String, ExportFormat>>()
        renderDatasets(
            AppUiState(datasets = listOf(dataset(id = "ds_export", name = "销售表", format = "csv"))),
            actions = screenActions(onExport = { id, format -> exports.add(id to format) }),
        )
        reveal("销售表")
        compose.onNodeWithContentDescription("销售表的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出").assertExists()
        compose.onNodeWithText("按表格重导").assertExists()
        compose.onNodeWithText("按正文重导").assertExists()
        compose.onNodeWithText("删除").assertExists()
        compose.onNodeWithText("阅读原文").assertDoesNotExist()

        compose.onNodeWithText("导出").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出「销售表」").assertExists()
        compose.onNodeWithText("CSV（.csv）").assertExists()
        compose.onNodeWithText("TSV（.tsv）").assertExists()
        compose.onNodeWithText("JSON（.json）").assertExists()
        compose.onNodeWithText("Excel（.xlsx）").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出「销售表」").assertDoesNotExist()

        compose.onNodeWithContentDescription("销售表的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("CSV（.csv）").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds_export" to ExportFormat.CSV), exports)
        compose.onNodeWithText("导出「销售表」").assertDoesNotExist()
    }

    @Test
    fun exportingStateDisablesExportMenuItem() {
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset(id = "ds_e", name = "导出中表")),
                exporting = true,
            ),
        )
        reveal("导出中表")
        compose.onNodeWithContentDescription("导出中表的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出中…").assertExists().assertIsNotEnabled()
        compose.onNodeWithText("导出").assertDoesNotExist()
    }

    @Test
    fun cardMenuReimportDialogsCancelAndConfirm() {
        val reimports = mutableListOf<Pair<String, Boolean>>()
        renderDatasets(
            AppUiState(datasets = listOf(dataset(id = "ds_r", name = "可重导", format = ""))),
            actions = screenActions(onReimport = { id, asProse -> reimports.add(id to asProse) }),
        )
        reveal("可重导")
        compose.onNodeWithContentDescription("可重导的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("按表格重导").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("按表格重导").assertExists()
        compose.onNodeWithText("按表格解析", substring = true).assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("按表格重导").assertDoesNotExist()
        assertTrue(reimports.isEmpty())

        compose.onNodeWithContentDescription("可重导的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("按正文重导").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("按正文重导").assertExists()
        compose.onNodeWithText("按正文解析", substring = true).assertExists()
        compose.onNodeWithText("重导").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds_r" to true), reimports)

        compose.onNodeWithContentDescription("可重导的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("按表格重导").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("重导").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds_r" to true, "ds_r" to false), reimports)
    }

    @Test
    fun cardMenuDeleteDialogCancelAndConfirm() {
        val deleted = mutableListOf<String>()
        renderDatasets(
            AppUiState(datasets = listOf(dataset(id = "ds_del", name = "待删表"))),
            actions = screenActions(onDelete = { deleted.add(it) }),
        )
        reveal("待删表")
        compose.onNodeWithContentDescription("待删表的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除这份数据集？").assertExists()
        compose.onNodeWithText(DestructiveWording.deleteDataset("待删表", "ds_del")).assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除这份数据集？").assertDoesNotExist()
        assertTrue(deleted.isEmpty())

        compose.onNodeWithContentDescription("待删表的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds_del"), deleted)
        compose.onNodeWithText("删除这份数据集？").assertDoesNotExist()
    }

    @Test
    fun reportCountHistoryButtonHandToAgentAndCardClickOpenChat() {
        val handed = mutableListOf<String>()
        val changes = mutableListOf<Boolean>()
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset(id = "ds_chat", name = "聊天记录")),
                reportHistory = listOf(
                    report("r1", "一", datasetId = "ds_chat"),
                    report("r2", "二", datasetId = "ds_chat"),
                    report("r3", "三", datasetId = "other"),
                ),
            ),
            actions = screenActions(
                onHandToAgent = { handed.add(it) },
                onRecordPageChange = { changes.add(it) },
            ),
        )
        reveal("查看历史报告（2 份）")
        compose.onNodeWithText("查看历史报告（2 份）").assertExists()
        compose.onNodeWithText("查看历史报告（3 份）").assertDoesNotExist()
        compose.onNodeWithText("查看历史报告（2 份）").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("返回分析列表").assertExists()
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("聊天记录").assertExists()
        assertTrue(changes.contains(true))
        assertEquals(false, changes.last())

        reveal("聊天记录")
        compose.onNodeWithText("交给智能体分析").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("返回分析列表").assertExists()
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()

        reveal("聊天记录")
        compose.onNodeWithText("聊天记录").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("返回分析列表").assertExists()
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds_chat", "ds_chat", "ds_chat"), handed)
    }

    @Test
    fun blankNameRelativeTimesAndFormatSuffixBranches() {
        val now = System.currentTimeMillis()
        renderDatasets(
            AppUiState(
                datasets = listOf(
                    dataset(id = "ds_blank", name = "", importedAt = now, format = ""),
                    dataset(id = "ds_min", name = "分钟表", importedAt = now - 10 * 60_000L, format = "csv"),
                    dataset(id = "ds_hour", name = "小时表", importedAt = now - 2 * 3_600_000L, format = "xlsx"),
                    dataset(id = "ds_day", name = "天表", importedAt = now - 3 * 86_400_000L, format = "json"),
                    dataset(id = "ds_old", name = "旧表", importedAt = now - 40 * 86_400_000L, format = "tsv"),
                ),
            ),
        )
        reveal("（未命名数据）")
        compose.onNodeWithText("（未命名数据）").assertExists()
        compose.onNodeWithContentDescription("ds_blank的更多动作").assertExists()
        compose.onNodeWithText("表格 1 张 · 刚刚").assertExists()

        reveal("分钟表")
        compose.onNodeWithText("10 分钟前", substring = true).assertExists()
        reveal("小时表")
        compose.onNodeWithText("2 小时前", substring = true).assertExists()
        reveal("天表")
        compose.onNodeWithText("3 天前", substring = true).assertExists()
        reveal("旧表")
        compose.onNodeWithText("旧表").assertExists()
        compose.onNodeWithText("40 天前").assertDoesNotExist()
    }

    @Test
    fun batchSelectToggleCancelAndDeleteConfirm() {
        val deleted = mutableListOf<String>()
        renderDatasets(
            AppUiState(
                datasets = listOf(
                    dataset(id = "ds1", name = "批量一"),
                    dataset(id = "ds2", name = "批量二"),
                ),
            ),
            actions = screenActions(onDelete = { deleted.add(it) }),
        )
        reveal("批量选择")
        compose.onNodeWithText("批量选择").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消批量").assertExists()

        reveal("批量一")
        compose.onNodeWithText("批量一").performClick()
        compose.waitForIdle()
        reveal("删除所选（1）")
        compose.onNodeWithText("删除所选（1）").assertExists()

        reveal("批量一")
        compose.onNodeWithText("批量一").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选（1）").assertDoesNotExist()

        reveal("批量二")
        compose.onNodeWithText("批量二").performClick()
        compose.waitForIdle()
        reveal("删除所选（1）")
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选 1 份数据？").assertExists()
        compose.onNodeWithText("这些数据会从本机沙箱与清单里一起删除，删了不可恢复；出过的报告不会被顺带删掉。").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除所选 1 份数据？").assertDoesNotExist()
        assertTrue(deleted.isEmpty())

        reveal("取消批量")
        compose.onNodeWithText("取消批量").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("批量选择").assertExists()
        compose.onNodeWithText("删除所选（1）").assertDoesNotExist()

        reveal("批量选择")
        compose.onNodeWithText("批量选择").performClick()
        compose.waitForIdle()
        reveal("批量二")
        compose.onNodeWithText("批量二").performClick()
        compose.waitForIdle()
        reveal("删除所选（1）")
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds2"), deleted)
        reveal("批量选择")
        compose.onNodeWithText("批量选择").assertExists()
        compose.onNodeWithText("删除所选（1）").assertDoesNotExist()
    }

    @Test
    fun textRecordOpenBackAndUnifiedAnalysisEntry() {
        val openedText = mutableListOf<String>()
        val handed = mutableListOf<String>()
        var closedText = 0
        val changes = mutableListOf<Boolean>()
        val prose = TextRecordView.of("ds_text", "正文材料", "第一段。\n\n第二段。", mixedTable = "表格 1 张")
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset(id = "ds_text", name = "正文材料", format = "docx", proseChars = 120)),
                textRecord = prose,
            ),
            actions = screenActions(
                onOpenTextRecord = { openedText.add(it) },
                onCloseTextRecord = { closedText += 1 },
                onHandToAgent = { handed.add(it) },
                onRecordPageChange = { changes.add(it) },
            ),
        )
        reveal("正文材料")
        compose.onNodeWithContentDescription("正文材料的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("阅读原文").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds_text"), openedText)
        compose.onNodeWithContentDescription("返回分析列表").assertExists()
        compose.onNodeWithText("进入统一分析（表格 1 张）").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds_text"), handed)
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()
        assertTrue(changes.contains(true))
        assertEquals(false, changes.last())

        reveal("正文材料")
        compose.onNodeWithContentDescription("正文材料的更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("阅读原文").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        compose.waitForIdle()
        assertEquals(1, closedText)
    }

    // ---------------------------------------------------------------- 粘贴/文件/图片/OCR

    @Test
    fun ocrBusyFileImportingErrorsNoticesAndLanguageToggle() {
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset()),
                ocrBusy = true,
                fileImporting = true,
                ocrError = "图片太大",
                ocrNotice = "已导入《图.png》：表格 1 张",
            ),
        )
        reveal("正在导入文件…")
        compose.onNodeWithText("正在导入文件…").assertExists().assertIsNotEnabled()
        reveal("正在识别这张图…")
        compose.onNodeWithText("正在识别这张图…").assertExists().assertIsNotEnabled()
        compose.onNodeWithText("中文").assertExists().assertIsNotEnabled()
        compose.onNodeWithText("英文 / 数字").assertExists().assertIsNotEnabled()
        compose.onNodeWithText("图片识别失败：图片太大").assertExists()
        compose.onNodeWithText("已导入《图.png》：表格 1 张").assertExists()
    }

    @Test
    fun fileImportingDisablesOcrEntryWithoutBusyLabel() {
        renderDatasets(
            AppUiState(datasets = listOf(dataset()), fileImporting = true),
        )
        reveal("正在导入文件…")
        compose.onNodeWithText("正在导入文件…").assertIsNotEnabled()
        compose.onNodeWithText("图片识别（先预览再导入）").assertIsNotEnabled()
    }

    @Test
    fun ocrLanguageChipsToggleWhenIdle() {
        renderDatasets(AppUiState(datasets = listOf(dataset())))
        reveal("中文")
        compose.onNodeWithText("中文").assertIsSelected()
        compose.onNodeWithText("英文 / 数字").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("英文 / 数字").assertIsSelected()
        compose.onNodeWithText("中文").assertIsNotSelected()
        compose.onNodeWithText("中文").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("中文").assertIsSelected()
        compose.onNodeWithText("英文 / 数字").assertIsNotSelected()
    }

    // ---------------------------------------------------------------- 底部横幅与导入回执

    @Test
    fun fileImportNoticeBannerDismisses() {
        var dismisses = 0
        renderDatasets(
            AppUiState(fileImportNotice = "已导入《a.csv》：表格 1 张"),
            actions = screenActions(onDismissFileImportNotice = { dismisses += 1 }),
        )
        reveal("已导入《a.csv》：表格 1 张")
        compose.onNodeWithText("已导入《a.csv》：表格 1 张").assertExists()
        compose.onNodeWithText("知道了").performClick()
        compose.waitForIdle()
        assertEquals(1, dismisses)
    }

    @Test
    fun fileImportErrorBannerDismisses() {
        var dismisses = 0
        renderDatasets(
            AppUiState(fileImportError = "不支持 .exe"),
            actions = screenActions(onDismissFileImportNotice = { dismisses += 1 }),
        )
        reveal("文件导入失败：不支持 .exe")
        compose.onNodeWithText("文件导入失败：不支持 .exe").assertExists()
        compose.onNodeWithText("知道了").performClick()
        compose.waitForIdle()
        assertEquals(1, dismisses)
    }

    @Test
    fun exportErrorShownOnlyWithoutGeneratedFile() {
        renderDatasets(AppUiState(exportFileError = "磁盘写满"))
        reveal("导出失败：磁盘写满")
        compose.onNodeWithText("导出失败：磁盘写满").assertExists()
    }

    @Test
    fun exportErrorHiddenWhenGeneratedFilePresent() {
        val file = ExportFileResult(
            format = "csv",
            filename = "a.csv",
            mime = "text/csv",
            bytes = 12L,
            file = File("a.csv"),
            title = "导出表",
        )
        renderDatasets(AppUiState(exportFileError = "磁盘写满", exportFile = file))
        compose.onNodeWithText("导出失败：磁盘写满").assertDoesNotExist()
    }

    // ---------------------------------------------------------------- 样例成功交接与历史打开

    @Test
    fun sampleImportSucceededFalseStaysOnList() {
        var importedAsked = 0
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset(id = "ds1", name = "样例记录")),
                selectedDatasetId = "ds1",
                sampleImportSucceeded = true,
            ),
            actions = screenActions(onSampleImported = { importedAsked += 1; false }),
        )
        compose.waitForIdle()
        assertEquals(1, importedAsked)
        compose.onNodeWithContentDescription("返回分析列表").assertDoesNotExist()
        reveal("样例记录")
        compose.onNodeWithText("样例记录").assertExists()
    }

    @Test
    fun sampleImportSucceededTrueOpensChat() {
        var importedAsked = 0
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset(id = "ds1", name = "样例记录")),
                selectedDatasetId = "ds1",
                sampleImportSucceeded = true,
            ),
            actions = screenActions(onSampleImported = { importedAsked += 1; true }),
        )
        compose.waitForIdle()
        assertEquals(1, importedAsked)
        compose.onNodeWithContentDescription("返回分析列表").assertExists()
    }

    @Test
    fun pendingOpenChatMissingShowsNoticeAndConsumes() {
        var consumed = 0
        renderDatasets(
            AppUiState(datasets = listOf(dataset(id = "ds1", name = "记录1"))),
            openChat = PendingChatOpen("gone", "s1"),
            onConsumeOpenChat = { consumed += 1 },
        )
        compose.waitForIdle()
        compose.onNodeWithText(
            "这段会话的数据已不在本机（gone）：记录与报告还在归档里，但不能在这条聊天里继续。",
        ).assertExists()
        compose.onNodeWithContentDescription("返回分析列表").assertDoesNotExist()
        assertEquals(1, consumed)
    }

    @Test
    fun pendingOpenChatValidOpensChatAndConsumes() {
        var consumed = 0
        renderDatasets(
            AppUiState(datasets = listOf(dataset(id = "ds1", name = "记录1"))),
            openChat = PendingChatOpen("ds1", "s1"),
            onConsumeOpenChat = { consumed += 1 },
        )
        compose.waitForIdle()
        compose.onNodeWithContentDescription("返回分析列表").assertExists()
        compose.onNodeWithText("数据已不在本机", substring = true).assertDoesNotExist()
        assertEquals(1, consumed)
    }

    // ---------------------------------------------------------------- 窄屏首屏记录

    @Test
    @Config(
        qualifiers = "w369dp-h821dp-port",
        sdk = [34],
        shadows = [VirtualDeviceManagerCompatShadow::class],
    )
    fun firstRecordCardVisibleOnNarrowFirstScreenWithoutScroll() {
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset(id = "ds-1", name = "首条记录.txt", format = "txt", proseChars = 49)),
                reportHistory = listOf(report("r1", "旧报告")),
                sessionCache = listOf(session("s1", "会话一", messageCount = 1)),
            ),
        )
        compose.onNodeWithText("导入文件").assertIsDisplayed()
        compose.onNodeWithText("粘贴数据或文字").assertIsDisplayed()
        compose.onNodeWithText("首条记录.txt").assertIsDisplayed()
        compose.onNodeWithText("ds-1").assertIsDisplayed()
        compose.onNodeWithText("交给智能体分析").assertIsDisplayed()
    }

    // ---------------------------------------------------------------- 横屏紧凑布局

    @Test
    @Config(
        qualifiers = "w891dp-h420dp-land",
        sdk = [34],
        shadows = [VirtualDeviceManagerCompatShadow::class],
    )
    fun compactLandscapeHistorySearchImportRowAndCountTail() {
        var reports = 0
        var sessions = 0
        renderDatasets(
            AppUiState(
                datasets = listOf(dataset(id = "ds1", name = "记录1")),
                reportHistory = listOf(report("r1", "旧报告")),
                sessionCache = listOf(session("s1", "会话一", messageCount = 1)),
            ),
            actions = screenActions(
                onOpenReports = { reports += 1 },
                onOpenSessions = { sessions += 1 },
            ),
        )
        compose.onNodeWithText("报告历史（1 份）").assertIsDisplayed()
        compose.onNodeWithText("会话历史（1 条）").assertIsDisplayed()
        compose.onNodeWithText("报告历史（1 份）").performClick()
        compose.onNodeWithText("会话历史（1 条）").performClick()
        compose.waitForIdle()
        assertEquals(1, reports)
        assertEquals(1, sessions)

        compose.onNodeWithText("导入文件").assertIsDisplayed()
        compose.onNodeWithText("粘贴数据或文字").assertIsDisplayed()
        compose.onNodeWithText("记录1").assertIsDisplayed()
        compose.onNodeWithText("本机数据概况").assertDoesNotExist()
        compose.onNodeWithText("全部").assertDoesNotExist()
        reveal("共 1 份 · 落在本机应用私有目录，换机不会跟着走")
        compose.onNodeWithText("共 1 份 · 落在本机应用私有目录，换机不会跟着走").assertExists()
    }

    @Test
    @Config(
        qualifiers = "w891dp-h420dp-land",
        sdk = [34],
        shadows = [VirtualDeviceManagerCompatShadow::class],
    )
    fun compactLandscapeEmptyStateKeepsSearchAndSampleCta() {
        renderDatasets(AppUiState())
        compose.onNode(hasSetTextAction()).assertExists()
        compose.onNodeWithText("导入样例并立即分析").assertExists()
        compose.onNodeWithText("报告历史（", substring = true).assertDoesNotExist()
        compose.onNodeWithText("会话历史（", substring = true).assertDoesNotExist()
        compose.onNodeWithText("共 0 份", substring = true).assertDoesNotExist()
    }

    // ---------------------------------------------------------------- OverviewScreen

    @Test
    fun overviewEmptyStateCallbacksAndDisabledOutputs() {
        var analyze = 0
        var models = 0
        var reports = 0
        var sessions = 0
        var settings = 0
        compose.setContent {
            DataInsightTheme {
                OverviewScreen(
                    state = AppUiState(),
                    onOpenAnalyze = { analyze += 1 },
                    onOpenModels = { models += 1 },
                    onOpenReports = { reports += 1 },
                    onOpenSessions = { sessions += 1 },
                    onOpenSettings = { settings += 1 },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("本机工作台").assertExists()
        compose.onNodeWithText("导入第一份材料").assertExists()
        compose.onNodeWithText("未知").assertExists()
        reveal("数据与内容")
        compose.onNodeWithText("还没有材料").assertExists()
        reveal("查看与管理本机材料")
        compose.onNodeWithText("查看与管理本机材料").performClick()
        compose.waitForIdle()
        reveal("已配置模型")
        compose.onNodeWithText("暂无可用模型").assertExists()
        compose.onNodeWithText("还没有就绪的模型", substring = true).assertExists()
        compose.onNodeWithText("模型清单共 0 个选项，首页只展示已就绪的模型；其余在「模型与接入」页查看。").assertExists()
        reveal("查看模型与接入")
        compose.onNodeWithText("查看模型与接入").performClick()
        compose.waitForIdle()
        reveal("分析产出")
        compose.onNodeWithText("报告还没数过").assertExists()
        compose.onNodeWithText("本机会话 0 条；每轮成功分析会自动归档并写入会话。").assertExists()
        compose.onNodeWithText("报告历史").assertIsNotEnabled()
        compose.onNodeWithText("会话历史").assertIsNotEnabled()
        reveal("打开设置与诊断")
        compose.onNodeWithText("当前通道：", substring = true).assertExists()
        compose.onNodeWithText("打开设置与诊断").performClick()
        compose.waitForIdle()
        assertEquals(1, analyze)
        assertEquals(1, models)
        assertEquals(1, settings)
        assertEquals(0, reports)
        assertEquals(0, sessions)
    }

    @Test
    fun overviewRichDataModelsReportsErrorsAndCallbacks() {
        var analyze = 0
        var models = 0
        var reports = 0
        var sessions = 0
        var settings = 0
        val state = AppUiState(
            datasets = listOf(
                dataset("t1", "销售表", rows = 10, columns = 3, proseChars = 0, tableCount = 2, imageCount = 3, ocrImageCount = 1, format = "csv"),
                dataset("p1", "方案", rows = 0, columns = 0, proseChars = 500, imageCount = 1, ocrImageCount = 1, format = "docx"),
                dataset("m1", "混合", rows = 2, columns = 2, proseChars = 200, tableCount = 1, imageCount = 2, ocrImageCount = 0, format = "docx"),
            ),
            dataProblems = listOf(DatasetProblem("bad.json", "损坏的数据集")),
            sandboxUsed = 3,
            sandboxCapacity = 20,
            sandboxDir = "/data/files/datasets",
            keyReady = true,
            accessChannel = "local",
            modelChoices = listOf(
                model("1", Channel.LOCAL, true),
                model("2", Channel.LOCAL, true),
                model("3", Channel.OPENAI, true),
                model("4", Channel.STUDIO, true),
                model("5", null, true),
                model("6", Channel.LOCAL, false),
            ),
            reportHistory = listOf(
                report("r1", "报告一", "不使用 AI 模型"),
                report("r2", "报告二", "本机模型"),
            ),
            reportHistoryLoaded = true,
            sessionCache = listOf(
                session("s1", messageCount = 1),
                session("s2", messageCount = 0, reportId = "r1"),
                session("s3", messageCount = 0, reportId = null),
            ),
            runError = "第一次失败",
            agentError = "模型错误",
        )
        compose.setContent {
            DataInsightTheme {
                OverviewScreen(
                    state = state,
                    onOpenAnalyze = { analyze += 1 },
                    onOpenModels = { models += 1 },
                    onOpenReports = { reports += 1 },
                    onOpenSessions = { sessions += 1 },
                    onOpenSettings = { settings += 1 },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("开始分析").performClick()
        compose.waitForIdle()
        reveal("数据与内容")
        compose.onNodeWithText("共 3 份").assertExists()
        compose.onNodeWithText("表格合计 3 张，图片合计 6 张（已 OCR 2 张）；正文与 OCR 文字合计 700 字。").assertExists()
        compose.onNodeWithText("数据集落在本机私有目录 · 已用 3 / 20 份 · 1 件读不出").assertExists()
        compose.onNodeWithText("有 1 件记录读不出或不安全：需要先在「分析」页逐件处理。").assertExists()
        reveal("查看与管理本机材料")
        compose.onNodeWithText("查看与管理本机材料").performClick()
        compose.waitForIdle()
        reveal("已配置模型")
        compose.onNodeWithText("4 枚可用").assertExists()
        compose.onNodeWithText("模型1").assertExists()
        compose.onNodeWithText("模型2").assertExists()
        compose.onNodeWithText("模型3").assertExists()
        compose.onNodeWithText("模型4").assertDoesNotExist()
        compose.onNodeWithText("还有 1 枚可用模型").assertExists()
        compose.onNodeWithText("模型5").assertDoesNotExist()
        compose.onNodeWithText("模型清单共 6 个选项，首页只展示已就绪的模型；其余在「模型与接入」页查看。").assertExists()
        reveal("查看模型与接入")
        compose.onNodeWithText("查看模型与接入").performClick()
        compose.waitForIdle()
        reveal("分析产出")
        compose.onNodeWithText("2 份报告").assertExists()
        compose.onNodeWithText("本机会话 2 条；每轮成功分析会自动归档并写入会话。").assertExists()
        reveal("报告历史")
        compose.onNodeWithText("报告历史").performClick()
        compose.onNodeWithText("会话历史").performClick()
        compose.waitForIdle()
        reveal("运行与诊断")
        compose.onNodeWithText("当前通道：", substring = true).assertExists()
        compose.onNodeWithText("上一次执行失败：第一次失败").assertExists()
        compose.onNodeWithText("分析错误：模型错误").assertExists()
        reveal("打开设置与诊断")
        compose.onNodeWithText("打开设置与诊断").performClick()
        compose.waitForIdle()
        assertEquals(2, analyze)
        assertEquals(1, models)
        assertEquals(1, reports)
        assertEquals(1, sessions)
        assertEquals(1, settings)
    }

    @Test
    fun overviewLoadedZeroReportsSingleReadyModelAndInvisibleSessionFilter() {
        var reports = 0
        var sessions = 0
        compose.setContent {
            DataInsightTheme {
                OverviewScreen(
                    state = AppUiState(
                        reportHistoryLoaded = true,
                        reportHistory = emptyList(),
                        sessionCache = listOf(
                            session("s1", messageCount = 1),
                            session("s2", messageCount = 0, reportId = null),
                        ),
                        modelChoices = listOf(
                            model("only", Channel.LOCAL, true),
                            model("missing", null, true),
                            model("off", Channel.LOCAL, false),
                        ),
                    ),
                    onOpenAnalyze = {},
                    onOpenModels = {},
                    onOpenReports = { reports += 1 },
                    onOpenSessions = { sessions += 1 },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("导入第一份材料").assertExists()
        compose.onNodeWithText("还没有材料").assertExists()
        reveal("已配置模型")
        compose.onNodeWithText("1 枚可用").assertExists()
        compose.onNodeWithText("模型only").assertExists()
        compose.onNodeWithText("模型missing").assertDoesNotExist()
        compose.onNodeWithText("模型off").assertDoesNotExist()
        compose.onNodeWithText("还有", substring = true).assertDoesNotExist()
        compose.onNodeWithText("模型清单共 3 个选项，首页只展示已就绪的模型；其余在「模型与接入」页查看。").assertExists()

        reveal("分析产出")
        compose.onNodeWithText("0 份报告").assertExists()
        compose.onNodeWithText("本机会话 1 条；每轮成功分析会自动归档并写入会话。").assertExists()
        compose.onNodeWithText("报告历史").assertIsNotEnabled()
        compose.onNodeWithText("会话历史").performClick()
        compose.waitForIdle()
        assertEquals(0, reports)
    }

    @Test
    @Config(
        qualifiers = "w900dp-h1200dp",
        sdk = [34],
        shadows = [VirtualDeviceManagerCompatShadow::class],
    )
    fun overviewExpandedLayoutRendersBothColumnsAndCallbacks() {
        var analyze = 0
        var models = 0
        var settings = 0
        compose.setContent {
            DataInsightTheme {
                CompositionLocalProvider(LocalAppWindowSize provides appWindowSizeOf(900, 800)) {
                    OverviewScreen(
                        state = AppUiState(
                            reportHistoryLoaded = true,
                            sessionCache = listOf(session("s1", messageCount = 1)),
                            modelChoices = listOf(model("only", Channel.LOCAL, true)),
                        ),
                        onOpenAnalyze = { analyze += 1 },
                        onOpenModels = { models += 1 },
                        onOpenSettings = { settings += 1 },
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("本机工作台").assertExists()
        compose.onNodeWithText("数据与内容").assertExists()
        compose.onNodeWithText("已配置模型").assertExists()
        compose.onNodeWithText("分析产出").assertExists()
        compose.onNodeWithText("运行与诊断").assertExists()
        compose.onNodeWithText("查看与管理本机材料").performClick()
        compose.onNodeWithText("查看模型与接入").performClick()
        compose.onNodeWithText("打开设置与诊断").performClick()
        compose.waitForIdle()
        assertEquals(1, analyze)
        assertEquals(1, models)
        assertEquals(1, settings)
    }
}
