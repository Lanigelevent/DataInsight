package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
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
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.text.CheckedNumber
import zcx.datainsight.platform.text.CheckedPoint
import zcx.datainsight.platform.text.CiteState
import zcx.datainsight.platform.text.TextChapterReview
import zcx.datainsight.platform.text.TextFollowupTurn
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.platform.text.TextReportKind
import zcx.datainsight.platform.text.TextSummaryReport
import zcx.datainsight.ui.DataInsightTheme

/** 1.2.30 M2-2：正文阅读页的模型总结/章节综述/追问/导出等有数据状态分支。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextRecordRichStateTest {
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

    private val prose = "门店销售在本季度回升。东城店贡献最大。\n\n西城店持平，库存周转加快。"
    private val view = TextRecordView.of("ds_1", "季度综述", prose)

    private fun render(
        ui: TextRecordUi,
        onExport: (TextRecordView, ExportFormat) -> Unit = { _, _ -> },
        onSelectKind: (String) -> Unit = {},
        onRunSummary: () -> Unit = {},
        onStopSummary: () -> Unit = {},
        onRunFollowup: (String) -> Unit = {},
        onStopFollowup: () -> Unit = {},
        onShareText: ((String, String) -> Unit)? = { _, _ -> },
    ) {
        compose.setContent {
            DataInsightTheme {
                TextRecordScreen(
                    ui = ui,
                    onBack = {},
                    onExport = onExport,
                    onShareText = onShareText,
                    onSelectSummaryKind = onSelectKind,
                    onRunSummary = onRunSummary,
                    onStopSummary = onStopSummary,
                    onRunFollowup = onRunFollowup,
                    onStopFollowup = onStopFollowup,
                )
            }
        }
    }

    private fun reveal(text: String, substring: Boolean = false) {
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText(text, substring = substring))
    }

    @Test
    fun runningSummaryAndFollowupShowStageStopAndError() {
        var summaryStops = 0
        var followupStops = 0
        render(
            TextRecordUi(
                view = view,
                loading = false,
                error = null,
                summaryKind = TextReportKind.CHAPTER_REVIEW.id,
                summaryRunning = true,
                summaryStage = "正在综述第 2 章",
                followupRunning = true,
                followupError = "通道暂不可用",
            ),
            onStopSummary = { summaryStops += 1 },
            onStopFollowup = { followupStops += 1 },
        )
        compose.waitForIdle()
        compose.onNodeWithText("正在综述第 2 章").assertExists()
        compose.onAllNodesWithText("停止").onFirst().performClick()
        compose.waitForIdle()
        assertEquals(1, summaryStops)
        reveal("正在按段落回答…")
        compose.onNodeWithText("正在按段落回答…").assertExists()
        compose.onNodeWithText("追问失败：通道暂不可用").assertExists()
        compose.onAllNodesWithText("停止").onLast().performClick()
        compose.waitForIdle()
        assertEquals(1, followupStops)
    }

    @Test
    fun summaryReportShowsCitationsDiagnosticsCoverageAndExport() {
        val diagnostics = "推理过程：先看第 1 段\n更多调试细节"
        val report = TextSummaryReport(
            kind = TextReportKind.SUMMARY,
            datasetId = "ds_1",
            datasetName = "季度综述",
            channelLabel = "本机模型（本地推理）",
            model = "Qwen3.5-4B",
            summary = "模型摘要正文",
            diagnostics = diagnostics,
            points = listOf(
                CheckedPoint("要点A", "西城店持平", 2, CiteState.VERIFIED, "段 2 逐字命中"),
                CheckedPoint("要点B", "对不上", 1, CiteState.UNCHECKED, "段 1 内未逐字命中"),
            ),
            numbers = listOf(
                CheckedNumber("12.3", "段 2", CiteState.VERIFIED, "段 2 逐字命中"),
                CheckedNumber("99", "段 1", CiteState.UNCHECKED, "段 1 内未逐字命中"),
            ),
            failedChunks = listOf(1),
            route = "map-reduce",
            chunkCount = 3,
            durationMs = 12345,
            totalTokens = 456,
            generatedAt = 1L,
        )
        var exported: Pair<TextRecordView, ExportFormat>? = null
        render(
            TextRecordUi(view, false, null, summaryReport = report),
            onExport = { v, format -> exported = v to format },
        )
        compose.waitForIdle()
        reveal("模型摘要正文")
        compose.onNodeWithText("模型摘要正文").assertExists()
        compose.onNodeWithText("模型总结（内容摘要）· 本机模型（本地推理） · Qwen3.5-4B · 1 块失败").assertExists()
        reveal("过程与调试信息（默认折叠）")
        compose.onNodeWithText("过程与调试信息（默认折叠）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("推理过程：先看第 1 段", substring = true).assertExists()
        reveal("收起过程与调试信息")
        compose.onNodeWithText("收起过程与调试信息").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("推理过程：先看第 1 段", substring = true).assertDoesNotExist()
        reveal("要点回指（2 条 · 已核 1 · 未核 1）")
        compose.onNodeWithText("要点回指（2 条 · 已核 1 · 未核 1）").assertExists()
        reveal("段 1 · 未核（段 1 内未逐字命中）")
        compose.onNodeWithText("段 1 · 未核（段 1 内未逐字命中）").assertExists()
        compose.onNodeWithText("引文：西城店持平").assertExists()
        reveal("数字回指（2 个 · 已核 1 · 未核 1）")
        compose.onNodeWithText("12.3 · 锚点 段 2 · 已核").assertExists()
        compose.onNodeWithText("99 · 锚点 段 1 · 未核（段 1 内未逐字命中）").assertExists()
        reveal("覆盖：map-reduce", substring = true)
        compose.onNodeWithText("覆盖：map-reduce · 分块 3 块 · 失败块 第 2 块 · 用时 12.3s · token 456").assertExists()
        reveal("导出")
        compose.onNodeWithText("导出").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出「季度综述」").assertExists()
        compose.onNodeWithText("Markdown（.md）").performClick()
        compose.waitForIdle()
        assertEquals(view to ExportFormat.MD, exported)
        compose.onNodeWithText("导出「季度综述」").assertDoesNotExist()
    }

    @Test
    fun chapterReviewRendersGateFailureDiagnosticsAndMismatchedReportIgnored() {
        val review = TextChapterReview(
            datasetId = "ds_1",
            datasetName = "季度综述",
            channelLabel = "Studio 通道",
            model = "step-5",
            markdown = "# 综述标题\n\n- 第一条\n\n**结论**",
            diagnostics = "综述诊断内容",
            gateFailed = true,
            elapsedMs = 2345,
            generatedAt = 1L,
            segmentCount = 2,
        )
        val mismatched = TextSummaryReport(
            kind = TextReportKind.SUMMARY, datasetId = "other", datasetName = "别的记录",
            channelLabel = "本机", model = "m", summary = "不该出现的摘要", diagnostics = "",
            points = emptyList(), numbers = emptyList(), failedChunks = emptyList(),
            route = "direct", chunkCount = 1, durationMs = 1000, totalTokens = 10, generatedAt = 1L,
        )
        var selected = ""
        render(
            TextRecordUi(
                view, false, null,
                summaryKind = TextReportKind.CHAPTER_REVIEW.id,
                summaryReport = mismatched,
                chapterReview = review,
            ),
            onSelectKind = { selected = it },
        )
        compose.waitForIdle()
        compose.onNodeWithText("不该出现的摘要").assertDoesNotExist()
        reveal("章节综述（程序定章节）", substring = true)
        compose.onNodeWithText("章节综述（程序定章节）· Studio 通道 · step-5 · 门禁未过（保留原稿）").assertExists()
        compose.onNodeWithText("材料 2 段 · 用时 2.3s").assertExists()
        reveal("综述标题", substring = true)
        compose.onNodeWithText("综述标题", substring = true).assertExists()
        reveal("过程与调试信息（默认折叠）")
        compose.onNodeWithText("过程与调试信息（默认折叠）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("综述诊断内容").assertExists()
        reveal("收起过程与调试信息")
        compose.onNodeWithText("收起过程与调试信息").performClick()
        compose.waitForIdle()
        reveal("内容摘要")
        compose.onNodeWithText("内容摘要").performClick()
        compose.waitForIdle()
        assertEquals(TextReportKind.SUMMARY.id, selected)
    }

    @Test
    fun followupTurnsDiagnosticsAndQuestionSubmission() {
        val diagnostics = "推理过程：核对段 1\n细节数据"
        var asked = ""
        render(
            TextRecordUi(
                view, false, null,
                followupTurns = listOf(
                    TextFollowupTurn(
                        question = "东城店怎样？",
                        answer = "东城店贡献最大。",
                        materialLine = "材料：段 1",
                        usageLine = "用时 1.2s · token 88",
                        diagnostics = diagnostics,
                    ),
                ),
            ),
            onRunFollowup = { asked = it },
        )
        compose.waitForIdle()
        reveal("问：东城店怎样？")
        compose.onNodeWithText("问：东城店怎样？").assertExists()
        compose.onNodeWithText("东城店贡献最大。").assertExists()
        compose.onNodeWithText("材料：段 1").assertExists()
        compose.onNodeWithText("用时 1.2s · token 88").assertExists()
        val foldedLabel = "推理过程：核对段 1 · 过程与调试信息（${diagnostics.length} 字）"
        reveal(foldedLabel)
        compose.onNodeWithText(foldedLabel).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("细节数据", substring = true).assertExists()
        reveal("收起过程与调试信息")
        compose.onNodeWithText("收起过程与调试信息").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("问这份正文……").assertExists()
        compose.onNode(hasSetTextAction()).performTextInput("东城店的数据？")
        compose.waitForIdle()
        compose.onNodeWithText("提问").performClick()
        compose.waitForIdle()
        assertEquals("东城店的数据？", asked)
    }

    @Test
    fun duplicateSegmentsOutlineAndCopyShareAreRendered() {
        val dupView = TextRecordView.of("ds_1", "重复记录", "# 标题\n\n重复的话。\n\n重复的话。")
        var sharedTitle = ""
        var sharedMarkdown = ""
        var copies = 0
        render(
            TextRecordUi(dupView, false, null),
            onShareText = { title, md -> sharedTitle = title; sharedMarkdown = md },
        )
        compose.waitForIdle()
        reveal("重复段", substring = true)
        compose.onNodeWithText("重复段（与前面某段逐字相同）", substring = true).assertExists()
        reveal("结构树")
        compose.onNodeWithText("结构树").assertExists()
        reveal("复制")
        compose.onNodeWithText("复制").performClick()
        compose.waitForIdle()
        copies += 1
        compose.onAllNodesWithText("已复制").onFirst().assertExists()
        reveal("分享")
        compose.onNodeWithText("分享").performClick()
        compose.waitForIdle()
        assertEquals("重复记录", sharedTitle)
        assertEquals(copies, 1)
        assert(sharedMarkdown.contains("重复的话。"))
    }

    @Test
    fun shortProseWithoutPointsShowsEmptyPointsMessage() {
        val shortView = TextRecordView.of("ds_1", "短记录", "# 只有标题")
        render(TextRecordUi(shortView, false, null))
        compose.waitForIdle()
        reveal("没有可抽的句子（正文太短或全是标题）")
        compose.onNodeWithText("没有可抽的句子（正文太短或全是标题）").assertExists()
    }
}
