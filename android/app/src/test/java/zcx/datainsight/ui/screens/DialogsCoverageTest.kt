package zcx.datainsight.ui.screens

import zcx.datainsight.copy

import android.app.Application
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
import org.robolectric.shadows.ShadowToast
import zcx.datainsight.AppUiState
import zcx.datainsight.LocalModelChoice
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.OcrPreview
import zcx.datainsight.platform.ShareCrypto
import zcx.datainsight.platform.StudioModel
import zcx.datainsight.platform.StudioModels
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.EgressPreview
import zcx.datainsight.platform.agent.EgressPrompt
import zcx.datainsight.platform.agent.LocalModelStatus
import zcx.datainsight.platform.agent.UsageDaySummary
import zcx.datainsight.platform.agent.UsageModelSummary
import zcx.datainsight.platform.agent.UsageSummary
import zcx.datainsight.platform.agent.UsageTotals
import zcx.datainsight.platform.export.SanitizationSummary
import zcx.datainsight.platform.export.SanitizedReportDocument
import zcx.datainsight.platform.export.SanitizedSource
import zcx.datainsight.platform.export.SharePreviewState
import zcx.datainsight.presentation.usage.UsageUiState
import zcx.datainsight.ui.DataInsightTheme
import zcx.datainsight.ui.ExportFileActions
import zcx.datainsight.ui.ExportFileDialog
import zcx.datainsight.ui.ExportFileUi
import zcx.datainsight.ui.FormatPickerDialog
import zcx.datainsight.ui.SharePreviewDialog

/** Q-3 分支补测：对话框、引导页、本机模型面板、用量页与 Studio 模型列表的状态铺开与交互。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DialogsCoverageTest {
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

    private fun sanitizationSummary(
        credentialHits: Int = 0,
        piiHits: Int = 0,
        counts: Map<String, Int> = emptyMap(),
        source: SanitizedSource = SanitizedSource.REPORT,
    ) = SanitizationSummary(
        credentialHits = credentialHits,
        piiHits = piiHits,
        customTermHits = 0,
        counts = counts,
        source = source,
    )

    private fun usageSummary(
        periodDays: Int = 7,
        fromDay: String = "2026-12-20",
        toDay: String = "2026-12-26",
        totals: UsageTotals = UsageTotals(3, 2, 1, 150, 1, 1500, 2, 150),
        models: List<UsageModelSummary> = listOf(UsageModelSummary("qwen", "local", 2, 1, 1, 130, 1, 1200)),
        days: List<UsageDaySummary> = listOf(UsageDaySummary("2026-12-25", 2, 130)),
    ) = UsageSummary(periodDays, fromDay, toDay, totals, models, days)

    private fun awaitCondition(tag: String, timeoutMs: Long = 15_000, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            Shadows.shadowOf(Looper.getMainLooper()).idle()
            compose.waitForIdle()
            if (condition()) return
            Thread.sleep(20)
        }
        throw AssertionError("等待超时：$tag")
    }

    private fun waitForText(text: String, timeoutMs: Long = 15_000) {
        awaitCondition("文本节点：$text", timeoutMs) {
            compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun waitForToast(text: String, timeoutMs: Long = 10_000) {
        awaitCondition("Toast：$text", timeoutMs) { ShadowToast.getTextOfLatestToast() == text }
    }

    // ------------------------------------------------------------------ ExportDialogs

    @Test
    fun 格式选择弹窗可用格式可点不可用格式写明原因并可取消() {
        var picked: ExportFormat? = null
        var dismissed = 0
        compose.setContent {
            DataInsightTheme {
                FormatPickerDialog(
                    title = "导出这份报告",
                    formats = ExportFormat.report,
                    enabled = { it != ExportFormat.CSV && it != ExportFormat.JSON },
                    onPick = { picked = it },
                    onDismiss = { dismissed++ },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("导出这份报告").assertExists()
        compose.onNodeWithText("Markdown（.md）").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(ExportFormat.MD, picked)
        compose.onNodeWithText("CSV（.csv）").performScrollTo().assertExists()
        compose.onNodeWithText("当前内容导不了 CSV：数据表，UTF-8 带 BOM").assertExists()
        compose.onNodeWithText("CSV（.csv）").assert(hasClickAction().not())
        compose.onNodeWithText("JSON（.json）").performScrollTo().assertExists()
        compose.onNodeWithText("当前内容导不了 JSON：数据表，对象数组").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        assertEquals(1, dismissed)
        assertEquals(ExportFormat.MD, picked)
    }

    @Test
    fun 格式选择弹窗默认启用全部格式并点击即选() {
        var picked: ExportFormat? = null
        var dismissed = 0
        compose.setContent {
            DataInsightTheme {
                FormatPickerDialog(
                    title = "导出数据集",
                    formats = ExportFormat.dataset,
                    onPick = { picked = it },
                    onDismiss = { dismissed++ },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("导出数据集").assertExists()
        compose.onNodeWithText("CSV（.csv）").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(ExportFormat.CSV, picked)
        compose.onNodeWithText("TSV（.tsv）").performScrollTo().assertExists()
        compose.onNodeWithText("JSON（.json）").performScrollTo().assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        assertEquals(1, dismissed)
    }

    @Test
    fun 导出回执正常态显示文件信息脱敏读数预览并回调分享关闭() {
        var shares = 0
        var dismissals = 0
        val export = ExportFileResult(
            format = "xlsx",
            filename = "销售报告.xlsx",
            mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            bytes = 2048L,
            file = File("unused.xlsx"),
            title = "销售报告",
            sheets = listOf("报告", "数据"),
            sanitization = sanitizationSummary(
                credentialHits = 1,
                piiHits = 1,
                counts = linkedMapOf("凭据" to 1, "手机号" to 1),
            ),
            preview = "已脱敏的预览片段",
        )
        compose.setContent {
            DataInsightTheme {
                ExportFileDialog(
                    ui = ExportFileUi(export = export, saving = false, saved = false, error = null),
                    actions = ExportFileActions(onShare = { shares++ }, onDismiss = { dismissals++ }),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("已生成 Excel 文件").assertExists()
        compose.onNodeWithText("销售报告.xlsx").assertExists()
        compose.onNodeWithText("2.0 KB").assertExists()
        compose.onNodeWithText("Excel").assertExists()
        compose.onNodeWithText("工作表：报告 / 数据").assertExists()
        compose.onNodeWithText("已脱敏 2 处（凭据 1 / 手机号 1）").assertExists()
        compose.onNodeWithText(SanitizationSummary.Caveat).assertExists()
        compose.onNodeWithText("内容预览（已脱敏）").assertExists()
        compose.onNodeWithText("已脱敏的预览片段").assertExists()
        compose.onNodeWithText("「保存到…」由系统选择器决定位置；「分享」不申请存储权限，只把这一个文件交给接收方。")
            .assertExists()
        compose.onNodeWithText("保存到…").assertIsEnabled()
        compose.onNodeWithText(SanitizationSummary.RawDataNote).assertDoesNotExist()
        compose.onNodeWithText("分享").performClick()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, shares)
        assertEquals(1, dismissals)
    }

    @Test
    fun 导出回执原文数据保存态与错误态显示对应提示与按钮文案() {
        val export = ExportFileResult(
            format = "weird",
            filename = "原始数据.weird",
            mime = "application/octet-stream",
            bytes = 512L,
            file = File("unused.weird"),
            title = "原始数据",
            sanitization = sanitizationSummary(source = SanitizedSource.DATA_TABLE),
            rawData = true,
            preview = "",
        )
        compose.setContent {
            DataInsightTheme {
                ExportFileDialog(
                    ui = ExportFileUi(export = export, saving = false, saved = true, error = "保存失败：磁盘已满"),
                    actions = ExportFileActions(),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("已生成 WEIRD 文件").assertExists()
        compose.onNodeWithText("512 B").assertExists()
        compose.onNodeWithText("报告页：未命中已知凭据或 PII 形态").assertExists()
        compose.onNodeWithText(SanitizationSummary.RawDataNote).assertExists()
        compose.onNodeWithText(SanitizationSummary.Caveat).assertExists()
        compose.onNodeWithText("内容预览（已脱敏）").assertDoesNotExist()
        compose.onNodeWithText("工作表", substring = true).assertDoesNotExist()
        compose.onNodeWithText("已保存到你选的位置。").assertExists()
        compose.onNodeWithText("保存失败：磁盘已满").assertExists()
        compose.onNodeWithText("另存到…").assertIsEnabled()
        compose.onNodeWithText("保存到…").assertDoesNotExist()
    }

    @Test
    fun 导出回执保存中禁用按钮并可切换保存态() {
        var shares = 0
        var dismissals = 0
        val export = ExportFileResult(
            format = "custom",
            filename = "custom.bin",
            mime = "application/octet-stream",
            bytes = 2L * 1024L * 1024L,
            file = File("unused.bin"),
            title = "自定义",
        )
        var ui by mutableStateOf(ExportFileUi(export = export, saving = true, saved = false, error = null))
        compose.setContent {
            DataInsightTheme {
                ExportFileDialog(
                    ui = ui,
                    actions = ExportFileActions(onShare = { shares++ }, onDismiss = { dismissals++ }),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("已生成 CUSTOM 文件").assertExists()
        compose.onNodeWithText("2.0 MB").assertExists()
        compose.onNodeWithText("保存中…").assertIsNotEnabled()
        compose.onNodeWithText("保存到…").assertDoesNotExist()
        compose.onNodeWithText("「保存到…」由系统选择器决定位置；「分享」不申请存储权限，只把这一个文件交给接收方。")
            .assertExists()
        compose.onNodeWithText(SanitizationSummary.Caveat).assertDoesNotExist()
        ui = ui.copy(saving = false, saved = true)
        compose.waitForIdle()
        compose.onNodeWithText("另存到…").assertIsEnabled()
        compose.onNodeWithText("已保存到你选的位置。").assertExists()
        compose.onNodeWithText("分享").performClick()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, shares)
        assertEquals(1, dismissals)
    }

    @Test
    fun 分享前预览展示脱敏片段并回调确认与取消() {
        var confirms = 0
        var dismissals = 0
        val preview = SharePreviewState(
            title = "季度报告",
            summary = sanitizationSummary(
                credentialHits = 1,
                counts = linkedMapOf("凭据" to 1),
            ),
            snippet = "已脱敏片段内容",
        )
        compose.setContent {
            DataInsightTheme {
                SharePreviewDialog(preview = preview, onConfirm = { confirms++ }, onDismiss = { dismissals++ })
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("分享前预览").assertExists()
        compose.onNodeWithText("季度报告").assertExists()
        compose.onNodeWithText("已脱敏 1 处（凭据 1）").assertExists()
        compose.onNodeWithText(SanitizationSummary.Caveat).assertExists()
        compose.onNodeWithText("已脱敏内容（片段）").assertExists()
        compose.onNodeWithText("已脱敏片段内容").assertExists()
        compose.onNodeWithText("这份内容没有正文，只分享标题。").assertDoesNotExist()
        compose.onNodeWithText("分享").performClick()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        assertEquals(1, confirms)
        assertEquals(1, dismissals)
    }

    @Test
    fun 分享前预览空片段显示只分享标题() {
        var dismissals = 0
        val preview = SharePreviewState(
            title = "只有标题",
            summary = sanitizationSummary(),
            snippet = "   ",
        )
        compose.setContent {
            DataInsightTheme {
                SharePreviewDialog(preview = preview, onConfirm = {}, onDismiss = { dismissals++ })
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("未命中已知凭据或 PII 形态").assertExists()
        compose.onNodeWithText("已脱敏内容（片段）").assertDoesNotExist()
        compose.onNodeWithText("这份内容没有正文，只分享标题。").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        assertEquals(1, dismissals)
    }

    // ------------------------------------------------------------------ EgressConsentDialog

    @Test
    fun 外发同意空提示不渲染() {
        val decisions = mutableListOf<Boolean>()
        compose.setContent {
            DataInsightTheme {
                EgressConsentDialog(prompt = null, onDecision = { decisions += it })
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("确认发送到外部服务").assertDoesNotExist()
        assertTrue(decisions.isEmpty())
    }

    @Test
    fun 外发同意展示接收地址脱敏数与不含样本行并回调决定() {
        val decisions = mutableListOf<Boolean>()
        val preview = EgressPreview(
            datasetId = "ds-1",
            datasetDigest = "sha256:abc",
            destination = "https://api.example.com/v1",
            channel = Channel.OPENAI,
            text = "脱敏后的外发内容",
            masked = 3,
            includesSampleRows = false,
        )
        compose.setContent {
            DataInsightTheme {
                EgressConsentDialog(
                    prompt = EgressPrompt(preview, "egress.v2.key"),
                    onDecision = { decisions += it },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("确认发送到外部服务").assertExists()
        compose.onNodeWithText("这一轮会把材料发送给「API Key」：https://api.example.com/v1").assertExists()
        compose.onNodeWithText("发送前已自动脱敏 3 处；本次不含数据样本行。").assertExists()
        compose.onNodeWithText("以下为将要发送内容（已脱敏）的节选：").assertExists()
        compose.onNodeWithText("脱敏后的外发内容").assertExists()
        compose.onNodeWithText("同意并继续").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        assertEquals(listOf(true, false), decisions)
    }

    @Test
    fun 外发同意包含样本行并截断节选到1600字() {
        val decisions = mutableListOf<Boolean>()
        val longText = "甲".repeat(1700)
        val preview = EgressPreview(
            datasetId = "ds-2",
            datasetDigest = "sha256:def",
            destination = "com.stepos.ailauncher（会写进你的 AMOO 对话历史）",
            channel = Channel.AMOO,
            text = longText,
            masked = 0,
            includesSampleRows = true,
        )
        compose.setContent {
            DataInsightTheme {
                EgressConsentDialog(
                    prompt = EgressPrompt(preview, "egress.v2.key2"),
                    onDecision = { decisions += it },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText(
            "这一轮会把材料发送给「手机系统助手 AMOO」：com.stepos.ailauncher（会写进你的 AMOO 对话历史）",
        ).assertExists()
        compose.onNodeWithText("发送前已自动脱敏 0 处；本次包含少量数据样本行。").assertExists()
        compose.onNodeWithText("甲".repeat(1600)).assertExists()
        compose.onNodeWithText(longText).assertDoesNotExist()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        assertEquals(listOf(false), decisions)
    }

    // ------------------------------------------------------------------ OcrPreviewDialog

    @Test
    fun OCR预览未确认格禁用正文导入并可编辑表头单元格与原始文字() {
        val headers = mutableListOf<Pair<Int, String>>()
        val cells = mutableListOf<Triple<Int, Int, String>>()
        val rawTexts = mutableListOf<String>()
        var added = 0
        val removed = mutableListOf<Int>()
        var confirmed = 0
        var dismissed = 0
        val preview = OcrPreview(
            header = listOf("门店", "销售额"),
            rows = listOf(listOf("东店", "1200"), listOf("西店", "800")),
            uncertain = listOf(listOf(true, false), listOf(false)),
            source = "相机/图片1.png",
            notes = listOf("第 2 行疑似缺列"),
            rawText = "",
        )
        compose.setContent {
            DataInsightTheme {
                OcrPreviewDialog(
                    preview = preview,
                    actions = OcrPreviewActions(
                        onCell = { r, c, t -> cells += Triple(r, c, t) },
                        onHeader = { c, t -> headers += c to t },
                        onRawText = { rawTexts += it },
                        onAddRow = { added++ },
                        onRemoveRow = { removed += it },
                        onConfirm = { confirmed++ },
                        onDismiss = { dismissed++ },
                    ),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("识别结果预览").assertExists()
        compose.onNodeWithText("来源 相机/图片1.png · 2 列 × 2 行 · 1 格未确认").assertExists()
        compose.onNodeWithText("第 2 行疑似缺列").assertExists()
        compose.onNodeWithText("可先修正识别文字，再选择作为正文、表格或混合材料导入；三类内容都会进入同一分析链。")
            .assertExists()
        compose.onNodeWithText("作为正文导入").assertIsNotEnabled()
        compose.onNodeWithText("作为混合材料导入").assertIsNotEnabled()
        compose.onNodeWithText("仍按现在的内容导入").assertExists()
        compose.onNodeWithText("作为表格导入").assertDoesNotExist()
        compose.onNode(hasText("门店") and hasSetTextAction())
            .performScrollTo()
            .performTextReplacement("门店名称")
        compose.onNode(hasText("1200") and hasSetTextAction())
            .performScrollTo()
            .performTextReplacement("1500")
        compose.onNode(hasText("识别出的文字（可编辑）") and hasSetTextAction())
            .performScrollTo()
            .performTextInput("识别出的新文字")
        compose.onAllNodesWithText("删行").onFirst().performScrollTo().performClick()
        compose.onNodeWithText("补一行").performScrollTo().performClick()
        compose.onNodeWithText("仍按现在的内容导入").performScrollTo().performClick()
        compose.onNodeWithText("放弃这张图").performClick()
        compose.waitForIdle()
        assertTrue(headers.any { it == (0 to "门店名称") })
        assertTrue(cells.any { it == Triple(0, 1, "1500") })
        assertTrue(rawTexts.any { it == "识别出的新文字" })
        assertEquals(1, added)
        assertEquals(listOf(0), removed)
        assertEquals(1, confirmed)
        assertEquals(1, dismissed)
    }

    @Test
    fun OCR预览无未确认格且正文非空时可作为表格正文与混合材料导入() {
        val events = mutableListOf<String>()
        val preview = OcrPreview(
            header = listOf("项目"),
            rows = listOf(listOf("收入")),
            uncertain = listOf(listOf(false)),
            source = "剪贴板",
            notes = emptyList(),
            rawText = "识别出的正文内容",
        )
        compose.setContent {
            DataInsightTheme {
                OcrPreviewDialog(
                    preview = preview,
                    actions = OcrPreviewActions(
                        onConfirm = { events += "table" },
                        onConfirmProse = { events += "prose" },
                        onConfirmMixed = { events += "mixed" },
                        onDismiss = { events += "dismiss" },
                    ),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("来源 剪贴板 · 1 列 × 1 行 · 没有未确认的格").assertExists()
        compose.onNodeWithText("作为表格导入").performScrollTo().assertExists().assertIsEnabled().performClick()
        compose.onNodeWithText("作为正文导入").performScrollTo().assertIsEnabled().performClick()
        compose.onNodeWithText("作为混合材料导入").performScrollTo().assertIsEnabled().performClick()
        compose.onNodeWithText("放弃这张图").performClick()
        compose.waitForIdle()
        assertEquals(listOf("table", "prose", "mixed", "dismiss"), events)
    }

    // ------------------------------------------------------------------ OnboardingScreen

    @Test
    fun 引导页未就绪停留在初始化等待() {
        var completed = 0
        var imported = 0
        compose.setContent {
            DataInsightTheme {
                OnboardingScreen(
                    localReady = false,
                    onComplete = { completed++ },
                    onImportSample = { imported++ },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("欢迎使用 DataInsight").assertExists()
        compose.onNodeWithText("开始").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("正在准备本机分析…").assertExists()
        compose.onNodeWithText("正在读取 core 的能力声明并合成本机智能体档案，通常不到一秒。").assertExists()
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(1000, TimeUnit.MILLISECONDS)
        compose.mainClock.advanceTimeBy(1000)
        compose.waitForIdle()
        compose.onNodeWithText("正在准备本机分析…").assertExists()
        assertEquals(0, completed)
        assertEquals(0, imported)
    }

    @Test
    fun 引导页本机就绪后自动进入准备就绪页并回调两种入口() {
        var completed = 0
        var imported = 0
        compose.setContent {
            DataInsightTheme {
                OnboardingScreen(
                    localReady = true,
                    onComplete = { completed++ },
                    onImportSample = { imported++ },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("开始").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("本机已就绪").assertExists()
        compose.onNodeWithText(
            "本机分析已就绪：默认用固定规则在本机生成报告，不出网；配置远端模型时，发送前会展示脱敏预览并征求你的同意。",
        ).assertExists()
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(700, TimeUnit.MILLISECONDS)
        compose.mainClock.advanceTimeBy(1000)
        compose.waitForIdle()
        compose.onNodeWithText("准备就绪").assertExists()
        compose.onNodeWithText("导入样例数据，立即体验").performClick()
        compose.onNodeWithText("直接进入主界面").performClick()
        compose.waitForIdle()
        assertEquals(1, imported)
        assertEquals(1, completed)
    }

    // ------------------------------------------------------------------ LocalModelPanel

    @Test
    fun 本机模型面板未就绪时展示模型列表回退状态与下载回调() {
        val calls = mutableListOf<String>()
        val partial = LocalModelStatus.Partial(
            presentFiles = 1,
            presentBytes = 512L * 1024L * 1024L,
            missingFiles = 1,
            totalBytes = 1024L * 1024L * 1024L,
        )
        val selectedChoice = LocalModelChoice(
            id = "qwen3.5-4b",
            name = "Qwen3.5-4B",
            totalBytes = 1024L * 1024L * 1024L,
            ready = false,
            status = partial,
            selected = true,
            recommended = true,
        )
        val readyChoice = LocalModelChoice(
            id = "qwen3.5-1.5b",
            name = "Qwen3.5-1.5B",
            totalBytes = 512L * 1024L * 1024L,
            ready = true,
            status = LocalModelStatus.Ready,
            selected = false,
            recommended = false,
        )
        val state = AppUiState(
            localModelReady = false,
            localModelLoaded = false,
            localModelStatus = partial,
            localModelBusy = false,
            localModelError = null,
            localModels = listOf(selectedChoice, readyChoice),
            selectedLocalModelId = "fallback-id",
        )
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    LocalModelPanel(
                        state = state,
                        actions = SettingsActions(
                            onRefreshLocalModel = { calls += "refresh" },
                            onDownloadLocalModel = { calls += "download" },
                            onSelectLocalModel = { calls += "select:$it" },
                            onReleaseLocalModel = { calls += "release" },
                        ),
                    )
                }
            }
        }
        compose.waitForIdle()
        assertEquals(listOf("refresh"), calls)
        compose.onNodeWithText("Qwen3.5-4B（qwen3.5-4b）").assertExists()
        compose.onNodeWithText("本机 4B 适合离线简略报告", substring = true).assertExists()
        compose.onNodeWithText("下载未完成：已有 1 份 / 共 2 份（512 MB / 1024 MB）").assertExists()
        compose.onNodeWithText("未就绪（下载并校验后可常驻）").assertExists()
        compose.onNodeWithText("Qwen3.5-4B · 1024MB · 推荐（未下载）").performScrollTo().performClick()
        compose.onNodeWithText("Qwen3.5-1.5B · 512MB").performScrollTo().performClick()
        compose.onNodeWithText("下载并校验").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("refresh", "select:qwen3.5-4b", "select:qwen3.5-1.5b", "download"), calls)
        compose.onNodeWithText("释放本机模型内存").assertDoesNotExist()
    }

    @Test
    fun 本机模型面板已就绪加载态显示进度错误与释放回调() {
        val calls = mutableListOf<String>()
        val choice = LocalModelChoice(
            id = "qwen3.5-4b",
            name = "Qwen3.5-4B",
            totalBytes = 1024L * 1024L * 1024L,
            ready = true,
            status = LocalModelStatus.Ready,
            selected = true,
            recommended = true,
        )
        var state by mutableStateOf(
            AppUiState(
                localModelReady = true,
                localModelLoaded = false,
                localModelStatus = LocalModelStatus.Ready,
                localModelBusy = true,
                localModelProgress = "",
                localModelError = "上次校验失败：sha256 不匹配",
                localModels = listOf(choice),
                selectedLocalModelId = "qwen3.5-4b",
            ),
        )
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    LocalModelPanel(
                        state = state,
                        actions = SettingsActions(
                            onRefreshLocalModel = { calls += "refresh" },
                            onDownloadLocalModel = { calls += "download" },
                            onReleaseLocalModel = { calls += "release" },
                        ),
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("Qwen3.5-4B（qwen3.5-4b）").assertExists()
        compose.onNodeWithText("已就绪（逐文件 sha256 校验通过）").assertExists()
        compose.onNodeWithText("未加载（首次本机分析时加载）").assertExists()
        compose.onNodeWithText("正在下载…").assertExists()
        compose.onNodeWithText("上次校验失败：sha256 不匹配").assertExists()
        compose.onNodeWithText("下载并校验").assertDoesNotExist()
        compose.onNodeWithText("释放本机模型内存").assertDoesNotExist()
        state = state.copy(localModelLoaded = true, localModelProgress = "正在下载 60%")
        compose.waitForIdle()
        compose.onNodeWithText("已加载（分析与追问复用同一份权重）").assertExists()
        compose.onNodeWithText("正在下载 60%").assertExists()
        compose.onNodeWithText("释放本机模型内存").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("refresh", "release"), calls)
    }

    @Test
    fun 本机模型面板内存不足禁用下载并显示重试下载分支() {
        val calls = mutableListOf<String>()
        var state by mutableStateOf(
            AppUiState(
                localModelReady = false,
                localModelLoaded = false,
                localModelStatus = LocalModelStatus.InsufficientRam(requiredMb = 6144, availableMb = 3072),
                localModelBusy = false,
                localModelError = null,
                localModels = emptyList(),
                selectedLocalModelId = "qwen-small",
            ),
        )
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    LocalModelPanel(
                        state = state,
                        actions = SettingsActions(
                            onRefreshLocalModel = { calls += "refresh" },
                            onDownloadLocalModel = { calls += "download" },
                        ),
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("qwen-small").assertExists()
        compose.onNodeWithText("本机内存不足：需要 6144MB，当前 3072MB，请换用更小的模型").assertExists()
        compose.onNodeWithText("未就绪（下载并校验后可常驻）").assertExists()
        compose.onNodeWithText("内存不足，请换用更小的模型").assertIsNotEnabled()
        assertTrue(calls.contains("refresh"))
        assertFalse(calls.contains("download"))
        state = state.copy(
            localModelStatus = null,
            localModelError = "下载失败：网络断开",
            selectedLocalModelId = "",
            localModelBusy = false,
        )
        compose.waitForIdle()
        compose.onNodeWithText("正在读取模型目录").assertExists()
        compose.onNodeWithText("还没读过本机状态").assertExists()
        compose.onNodeWithText("下载失败：网络断开").assertExists()
        compose.onNodeWithText("重试下载").performScrollTo().assertIsEnabled().performClick()
        compose.waitForIdle()
        assertEquals(listOf("refresh", "download"), calls)
        state = state.copy(localModelBusy = true, localModelProgress = "已下载 40%")
        compose.waitForIdle()
        compose.onNodeWithText("重试下载").assertIsNotEnabled()
        compose.onNodeWithText("已下载 40%").assertExists()
    }

    // ------------------------------------------------------------------ UsageScreen

    @Test
    fun 用量页加载态与带旧数据时展示概览并回调周期与重试() {
        val periods = mutableListOf<Int>()
        var retries = 0
        var usage by mutableStateOf(UsageUiState(periodDays = 30, loading = true, summary = null, error = null))
        compose.setContent {
            DataInsightTheme {
                UsageScreen(usage = usage, onSelectPeriod = { periods += it }, onRetry = { retries++ })
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("正在读取本机用量台账…").assertExists()
        compose.onNodeWithText("近 30 天").assertIsSelected()
        compose.onNodeWithText("近 7 天").performClick()
        compose.onNodeWithText("近 30 天").performClick()
        compose.waitForIdle()
        assertEquals(listOf(7, 30), periods)
        usage = UsageUiState(
            periodDays = 30,
            loading = true,
            summary = usageSummary(periodDays = 30, fromDay = "2026-11-01", toDay = "2026-11-30"),
            error = "读不到用量台账",
        )
        compose.waitForIdle()
        compose.onNodeWithText("正在读取本机用量台账…").assertDoesNotExist()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("暂时读不到用量"))
        compose.onNodeWithText("暂时读不到用量").assertExists()
        compose.onNodeWithText("读不到用量台账").assertExists()
        compose.onNodeWithText("读不出不等于零；没有模型调用记录时也会这样").assertExists()
        list.performScrollToNode(hasText("重试"))
        compose.onNodeWithText("重试").performClick()
        compose.waitForIdle()
        assertEquals(1, retries)
        list.performScrollToNode(hasText("概览"))
        compose.onNodeWithText("概览").assertExists()
        compose.onNodeWithText("统计窗口 2026-11-01 至 2026-11-30（30 天）").assertExists()
    }

    @Test
    fun 用量页零调用与空模型空日期展示空态() {
        val usage = UsageUiState(
            periodDays = 7,
            loading = false,
            summary = usageSummary(
                totals = UsageTotals(
                    calls = 0, ok = 0, failed = 0, tokens = 0, tokensUnreported = 0,
                    totalMs = 0, ttftReported = 0, totalTtftMs = 0,
                ),
                models = emptyList(),
                days = emptyList(),
            ),
            error = null,
        )
        compose.setContent {
            DataInsightTheme {
                UsageScreen(usage = usage, onSelectPeriod = {}, onRetry = {})
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("概览").assertExists()
        compose.onNodeWithText("调用次数").assertExists()
        compose.onNodeWithText("—").assertExists()
        compose.onNodeWithText("未上报").assertExists()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("按模型"))
        compose.onNodeWithText("按模型").assertExists()
        compose.onAllNodesWithText("窗口内没有模型调用记录").onFirst().assertExists()
        list.performScrollToNode(hasText("按天"))
        compose.onNodeWithText("按天").assertExists()
        compose.onAllNodesWithText("窗口内没有模型调用记录").onFirst().assertExists()
        list.performScrollToNode(hasText("数据来源：", substring = true))
        compose.onNodeWithText(
            "数据来源：本机 files/usage 台账；只含调用元数据，不含提示词、回答或凭据。" +
                "引擎台账只保留最近 14 天，30 天视图只汇总本机现存的台账文件。",
        ).assertExists()
    }

    @Test
    fun 用量页按模型与按天明细覆盖无通道无平均与零调用过滤() {
        val usage = UsageUiState(
            periodDays = 7,
            summary = usageSummary(
                totals = UsageTotals(
                    calls = 5, ok = 4, failed = 1, tokens = 100, tokensUnreported = 0,
                    totalMs = 1000, ttftReported = 0, totalTtftMs = 0,
                ),
                models = listOf(
                    UsageModelSummary("m1", "", 5, 4, 1, 100, 2, 1000),
                    UsageModelSummary("m2", "openai", 0, 0, 0, 0, 0, 0),
                ),
                days = listOf(
                    UsageDaySummary("2026-12-01", 0, 0),
                    UsageDaySummary("2026-12-02", 2, 50),
                    UsageDaySummary("2026-12-03", 3, 50),
                ),
            ),
        )
        compose.setContent {
            DataInsightTheme {
                UsageScreen(usage = usage, onSelectPeriod = {}, onRetry = {})
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("4 / 1").assertExists()
        compose.onNodeWithText("100").assertExists()
        compose.onNodeWithText("200 ms").assertExists()
        compose.onNodeWithText("未上报").assertExists()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("m1"))
        compose.onNodeWithText("m1").assertExists()
        compose.onNodeWithText("5 次 · 成功 4 / 失败 1 · 100 token（2 次未报） · 平均 200 ms").assertExists()
        compose.onNodeWithText("m2 · openai").assertExists()
        compose.onNodeWithText("0 次 · 成功 0 / 失败 0 · 0 token").assertExists()
        list.performScrollToNode(hasText("按天"))
        compose.onNodeWithText("2026-12-03").assertExists()
        compose.onNodeWithText("3 次 · 50 token").assertExists()
        compose.onNodeWithText("2026-12-02").assertExists()
        compose.onNodeWithText("2 次 · 50 token").assertExists()
        compose.onNodeWithText("2026-12-01").assertDoesNotExist()
    }

    // ------------------------------------------------------------------ StudioModelList

    @Test
    fun Studio模型列表站点清单展示备注并可选择模型() {
        val selections = mutableListOf<String>()
        val models = StudioModels(
            models = listOf(
                StudioModel(id = "step-5", name = "Step 5", isDefault = true),
                StudioModel(id = "step-4", name = "Step 4", isDefault = false),
            ),
            source = "site",
            note = "站点目录来自本地缓存",
        )
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    ModelListSection(
                        models = models,
                        current = "step-5",
                        canSelect = true,
                        onSelect = { selections += it },
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("站点清单").assertExists()
        compose.onNodeWithText("2 个").assertExists()
        compose.onNodeWithText("站点目录来自本地缓存").assertExists()
        compose.onNodeWithText("站点默认").assertExists()
        compose.onNodeWithText("当前").assertExists()
        compose.onNodeWithText("内置兜底").assertDoesNotExist()
        compose.onNodeWithText("自动（由站点决定）").performScrollTo().performClick()
        compose.onNodeWithText("Step 4").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("auto", "step-4"), selections)
    }

    @Test
    fun Studio模型列表内置兜底空列表与自动选中状态() {
        val selections = mutableListOf<String>()
        val models = StudioModels(models = emptyList(), source = "fallback", note = "")
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    ModelListSection(
                        models = models,
                        current = "auto",
                        canSelect = false,
                        onSelect = { selections += it },
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("内置兜底").assertExists()
        compose.onNodeWithText("0 个").assertExists()
        compose.onNodeWithText("站点清单").assertDoesNotExist()
        compose.onNodeWithText("当前").assertExists()
        compose.onNodeWithText("auto").assertExists()
        compose.onNodeWithText("自动（由站点决定）").assertIsNotEnabled()
        assertTrue(selections.isEmpty())
    }

    @Test
    fun Studio自动模型行选中与禁用时不重复回调() {
        val selections = mutableListOf<String>()
        var selected by mutableStateOf(false)
        var enabled by mutableStateOf(true)
        compose.setContent {
            DataInsightTheme {
                AutoModelRow(selected = selected, enabled = enabled, onSelect = { selections += it })
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("自动（由站点决定）").performClick()
        compose.waitForIdle()
        assertEquals(listOf("auto"), selections)
        selected = true
        compose.waitForIdle()
        compose.onNodeWithText("当前").assertExists()
        compose.onNodeWithText("自动（由站点决定）").assertIsNotEnabled()
        selected = false
        enabled = false
        compose.waitForIdle()
        compose.onNodeWithText("自动（由站点决定）").assertIsNotEnabled()
        compose.onNodeWithText("当前").assertDoesNotExist()
        assertEquals(listOf("auto"), selections)
    }

    // ------------------------------------------------------------------ EncryptedShareDialog

    @Test
    fun 加密分享对话框空口令禁加密可输入启用并可关闭() {
        var dismissed = 0
        compose.setContent {
            DataInsightTheme {
                EncryptedShareDialog(title = "季度报告", markdown = "# 正文", onDismiss = { dismissed++ })
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("加密分享").assertExists()
        compose.onNodeWithText(
            "设置一个口令，报告将用 AES-256-GCM 加密。口令不会进入链接——你需要另开渠道告诉接收者。",
        ).assertExists()
        compose.onNode(hasText("口令") and hasSetTextAction()).assertExists()
        compose.onNodeWithText("加密").assertIsNotEnabled()
        compose.onNode(hasText("口令") and hasSetTextAction()).performTextInput("pw")
        compose.waitForIdle()
        compose.onNodeWithText("加密").assertIsEnabled()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, dismissed)
    }

    @Test
    fun 加密分享成功生成链接可分享与复制并写剪贴板() {
        var dismissed = 0
        var sharedTitle = ""
        var sharedUrl = ""
        compose.setContent {
            DataInsightTheme {
                EncryptedShareDialog(
                    title = "季度报告",
                    markdown = "# 季度报告\n手机号 13800138000",
                    onDismiss = { dismissed++ },
                    onShareText = { t, u ->
                        sharedTitle = t
                        sharedUrl = u
                    },
                )
            }
        }
        compose.waitForIdle()
        compose.onNode(hasText("口令") and hasSetTextAction()).performTextInput("pw123456")
        compose.onNodeWithText("加密").performClick()
        waitForText("复制链接")
        compose.onNodeWithText("加密完成。把下面的链接发给接收者，再另开渠道告诉 ta 口令。").assertExists()
        compose.onNodeWithText("口令：pw123456").assertExists()
        compose.onNodeWithText("分享链接").performClick()
        compose.waitForIdle()
        assertEquals("季度报告", sharedTitle)
        assertTrue(sharedUrl.startsWith("datainsight://share#"))
        assertEquals("季度报告", ShareCrypto.parseShareUrl(sharedUrl)?.title)
        compose.onNodeWithText("复制链接").performClick()
        waitForText("已复制")
        val app = ApplicationProvider.getApplicationContext<Application>()
        val clipboard = app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val copied = clipboard.primaryClip?.getItemAt(0)?.text?.toString().orEmpty()
        assertEquals(sharedUrl, copied)
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, dismissed)
    }

    @Test
    fun 加密分享自定义脱敏成功且无分享回调时走系统分享不崩溃() {
        val doc = SanitizedReportDocument(
            title = "已脱敏标题",
            markdown = "已脱敏正文",
            summary = sanitizationSummary(),
        )
        var dismissed = 0
        compose.setContent {
            DataInsightTheme {
                EncryptedShareDialog(
                    title = "原标题",
                    markdown = "原正文",
                    onDismiss = { dismissed++ },
                    onShareText = null,
                    sanitizeReport = { _, _ -> doc },
                )
            }
        }
        compose.waitForIdle()
        compose.onNode(hasText("口令") and hasSetTextAction()).performTextInput("pw")
        compose.onNodeWithText("加密").performClick()
        waitForText("分享链接")
        compose.onNode(hasText("datainsight://share#", substring = true)).assertExists()
        compose.onNodeWithText("分享链接").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("分享链接").assertExists()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        assertEquals(1, dismissed)
    }

    @Test
    fun 加密分享脱敏抛错时提示加密失败并回到表单() {
        compose.setContent {
            DataInsightTheme {
                EncryptedShareDialog(
                    title = "标题",
                    markdown = "# 正文",
                    onDismiss = {},
                    sanitizeReport = { _, _ -> throw IllegalStateException("脱敏炸了") },
                )
            }
        }
        compose.waitForIdle()
        compose.onNode(hasText("口令") and hasSetTextAction()).performTextInput("pw")
        compose.onNodeWithText("加密").performClick()
        waitForToast("加密失败：脱敏炸了")
        compose.onNodeWithText("加密").assertIsEnabled()
        compose.onNode(hasText("口令") and hasSetTextAction()).assertExists()
        compose.onNodeWithText("复制链接").assertDoesNotExist()
    }
}
