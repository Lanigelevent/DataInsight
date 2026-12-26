package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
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
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ChartKind
import zcx.datainsight.platform.ChartPoint
import zcx.datainsight.platform.ChartSeries
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.QualityDimension
import zcx.datainsight.platform.ReportChart
import zcx.datainsight.platform.ReportHighlight
import zcx.datainsight.platform.ThemeMode
import zcx.datainsight.presentation.usage.UsageUiState
import zcx.datainsight.platform.agent.UsageDaySummary
import zcx.datainsight.platform.agent.UsageModelSummary
import zcx.datainsight.platform.agent.UsageSummary
import zcx.datainsight.platform.agent.UsageTotals
import zcx.datainsight.ui.ChartView
import zcx.datainsight.ui.DataInsightTheme

/** V0 视觉基线：关键页面/状态/明暗/宽屏的确定性截图（Roborazzi 单测无属性时为空操作）。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-port", shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class VisualBaselineScreenshotTest {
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

    private fun datasetsActions() = DatasetsActions(
        onSearch = {},
        onImport = { _, _ -> },
        onImportFile = { _, _ -> },
        onSampleAnalyze = {},
        onSampleImported = { false },
        onDismissSampleImportError = {},
        onDismissFileImportNotice = {},
        onDelete = {},
        onHandToAgent = {},
        onExport = { _, _ -> },
        ocr = ocr,
    )

    private fun sampleDatasets() = listOf(
        DatasetSummary("ds-1", "门店月度销售.csv", 120, 5, 0L, true, format = "csv", sourceName = "sales.csv", tableCount = 1),
        DatasetSummary(
            "ds-2", "季度复盘.docx", 0, 0, 0L, false, format = "docx", proseChars = 1820,
            tableCount = 2, imageCount = 6, ocrImageCount = 4,
        ),
        DatasetSummary("ds-3", "客户反馈.xlsx", 48, 7, 0L, false, format = "xlsx", tableCount = 3),
    )

    private fun sampleReport() = AgentReport(
        agentId = "a1",
        agentName = "分析智能体",
        datasetId = "ds-1",
        datasetName = "门店月度销售.csv",
        goal = "比较各门店销售额并给出结论",
        report = "# 核心结论\n\n- 东店销售额最高，占比约 45%。\n- 西店次之，南店仍需关注。",
        steps = emptyList(),
        calls = 2,
        failed = 0,
        degraded = false,
        generatedAt = "2026-12-26 10:00",
        highlights = listOf(
            ReportHighlight("东店领先", "销售额 5400 元，占全部门店的 45%。", "good"),
            ReportHighlight("南店偏低", "销售额 1200 元，建议核对促销与库存。", "warn"),
        ),
        quality = listOf(
            QualityDimension("completeness", "完整性", "pass", "未发现缺失值"),
            QualityDimension("duplicates", "重复值", "gap", "客户编号存在 2 条重复"),
            QualityDimension("outliers", "异常值", "unchecked", "本轮未检查"),
        ),
        charts = listOf(
            ReportChart(
                id = "chart-1",
                title = "门店销售额",
                series = ChartSeries(
                    kind = ChartKind.Bar,
                    labelColumn = "门店",
                    valueColumn = "销售额",
                    points = listOf(
                        ChartPoint("东店", 5400.0, "5400", 0.45),
                        ChartPoint("西店", 3600.0, "3600", 0.30),
                        ChartPoint("南店", 1200.0, "1200", 0.10),
                        ChartPoint("北店", 1800.0, "1800", 0.15),
                    ),
                ),
            ),
        ),
    )

    private fun usageSummary() = UsageSummary(
        periodDays = 7,
        fromDay = "2026-12-20",
        toDay = "2026-12-26",
        totals = UsageTotals(
            calls = 3, ok = 2, failed = 1, tokens = 150, tokensUnreported = 1,
            totalMs = 1500, ttftReported = 2, totalTtftMs = 150,
        ),
        models = listOf(UsageModelSummary("qwen", "local", 2, 1, 1, 130, 1, 1200)),
        days = listOf(UsageDaySummary("2026-12-25", 2, 130)),
    )

    @Test
    fun overviewBaseline() {
        compose.setContent {
            DataInsightTheme { OverviewScreen(state = AppUiState(), onOpenAnalyze = {}, onOpenModels = {}) }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/overview.png")
    }

    @Test
    fun datasetsEmptyBaseline() {
        compose.setContent {
            DataInsightTheme {
                DatasetsScreen(state = AppUiState(datasets = emptyList()), actions = datasetsActions())
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/datasets_empty.png")
    }

    @Test
    fun datasetsListBaseline() {
        compose.setContent {
            DataInsightTheme {
                DatasetsScreen(state = AppUiState(datasets = sampleDatasets()), actions = datasetsActions())
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/datasets_list.png")
    }

    @Test
    fun chatReportBaseline() {
        val dataset = sampleDatasets().first()
        compose.setContent {
            DataInsightTheme {
                ChatScreen(
                    state = AppUiState(agentReport = sampleReport(), selectedDatasetId = dataset.datasetId, agentGoal = sampleReport().goal),
                    dataset = dataset,
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("过程与口径", substring = true).performClick()
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/chat_report.png")
    }

    @Test
    @Config(qualifiers = "w900dp-h900dp-land")
    fun settingsDarkBaseline() {
        compose.setContent {
            DataInsightTheme(themeMode = ThemeMode.DARK) { SettingsScreen(state = AppUiState()) }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/settings_dark_wide.png")
    }

    @Test
    fun settingsBackupTelemetryBaseline() {
        compose.setContent {
            DataInsightTheme { SettingsScreen(state = AppUiState()) }
        }
        compose.waitForIdle()
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText("备份与恢复"))
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/settings_backup_telemetry.png")
    }

    @Test
    fun usageBaseline() {
        compose.setContent {
            DataInsightTheme {
                UsageScreen(
                    usage = UsageUiState(periodDays = 7, summary = usageSummary()),
                    onSelectPeriod = {},
                    onRetry = {},
                )
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/usage.png")
    }

    @Test
    fun onboardingWelcomeBaseline() {
        compose.setContent {
            DataInsightTheme { OnboardingScreen(localReady = false, onComplete = {}, onImportSample = {}) }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/onboarding.png")
    }

    @Test
    @Config(qualifiers = "w1200dp-h800dp-land")
    fun chatWideBaseline() {
        val dataset = sampleDatasets().first()
        val state = AppUiState(
            datasets = sampleDatasets(),
            agentReport = sampleReport(),
            selectedDatasetId = dataset.datasetId,
            agentGoal = sampleReport().goal,
        )
        compose.setContent {
            DataInsightTheme {
                androidx.compose.material3.Surface {
                    ChatWideLayout(
                        state = state,
                        dataset = dataset,
                        session = ChatSession(sessionId = null),
                        actions = ChatActions(),
                        onSwitchDataset = {},
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("过程与口径", substring = true).performClick()
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/chat_wide.png")
    }

    @Test
    fun chatReportChartBaseline() {
        val dataset = sampleDatasets().first()
        compose.setContent {
            DataInsightTheme {
                ChatScreen(
                    state = AppUiState(
                        agentGoal = sampleReport().goal,
                        agentReport = sampleReport(),
                        selectedDatasetId = dataset.datasetId,
                    ),
                    dataset = dataset,
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("过程与口径", substring = true).performClick()
        compose.waitForIdle()
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText("东店"))
        compose.mainClock.advanceTimeBy(2000)
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/chat_report_chart.png")
    }

    @Test
    fun chartBarBaseline() {
        val series = ChartSeries(
            kind = ChartKind.Bar,
            labelColumn = "门店",
            valueColumn = "销售额",
            points = listOf(
                ChartPoint("东店", 5400.0, "5400", 0.45),
                ChartPoint("西店", 3600.0, "3600", 0.30),
                ChartPoint("南店", 1200.0, "1200", 0.10),
                ChartPoint("北店", 1800.0, "1800", 0.15),
            ),
        )
        compose.setContent {
            DataInsightTheme {
                Surface {
                    Column(Modifier.fillMaxSize().padding(16.dp)) {
                        ChartView(series)
                    }
                }
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/chart_bar.png")
    }

    @Test
    fun chartLineBaseline() {
        val series = ChartSeries(
            kind = ChartKind.Line,
            labelColumn = "月份",
            valueColumn = "销售额",
            points = listOf(
                ChartPoint("2026-09", 1800.0, "1800"),
                ChartPoint("2026-10", 2600.0, "2600"),
                ChartPoint("2026-11", 2100.0, "2100"),
                ChartPoint("2026-12", 3200.0, "3200"),
            ),
        )
        compose.setContent {
            DataInsightTheme {
                Surface {
                    Column(Modifier.fillMaxSize().padding(16.dp)) {
                        ChartView(series)
                    }
                }
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/chart_line.png")
    }

    @Test
    fun usageEmptyBaseline() {
        val summary = UsageSummary(
            periodDays = 7,
            fromDay = "2026-12-20",
            toDay = "2026-12-26",
            totals = UsageTotals(0, 0, 0, 0, 0, 0, 0, 0),
            models = emptyList(),
            days = emptyList(),
        )
        compose.setContent {
            DataInsightTheme {
                UsageScreen(
                    usage = UsageUiState(periodDays = 7, summary = summary),
                    onSelectPeriod = {},
                    onRetry = {},
                )
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/usage_empty.png")
    }

    @Test
    fun datasetsErrorBaseline() {
        compose.setContent {
            DataInsightTheme {
                DatasetsScreen(
                    state = AppUiState(datasetsError = "磁盘读失败，请稍后重试", datasetQuery = "销售"),
                    actions = datasetsActions(),
                )
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/datasets_error.png")
    }

    @Test
    @Config(qualifiers = "w1200dp-h800dp-land")
    fun overviewWideBaseline() {
        compose.setContent {
            DataInsightTheme {
                OverviewScreen(state = AppUiState(), onOpenAnalyze = {}, onOpenModels = {})
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/overview_wide.png")
    }
}
