package zcx.datainsight.ui

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.sp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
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
import zcx.datainsight.platform.ChartKind
import zcx.datainsight.platform.ChartPoint
import zcx.datainsight.platform.ChartSeries
import zcx.datainsight.platform.ResultShape
import zcx.datainsight.platform.TableColumn
import zcx.datainsight.ui.screens.VirtualDeviceManagerCompatShadow

/**
 * Q-3 分支覆盖补测：`ui/Components.kt` 与 `ui/Charts.kt` 的 public/internal 可组合组件。
 *
 * 不凑空测试——每条都渲染真实 Compose 树，按用户可见文本 / 描述做关键断言，
 * 并用点击、开关、下拉选择、输入、返回回调来走通各条件分支（含禁用、空态、单点与跳过说明）。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], qualifiers = "w411dp-h1600dp", shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UiComponentsCoverageTest {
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

    private fun setUi(content: @Composable () -> Unit) {
        compose.setContent {
            DataInsightTheme {
                content()
            }
        }
        compose.waitForIdle()
    }

    // ------------------------------------------------------------------ TintedCard / SectionCard

    @Test
    fun `tintedCardAndSectionCardRenderHeaderSubtitleTrailingIconAndContent`() {
        var refreshes = 0
        setUi {
            Column {
                TintedCard(tone = SectionTone.OUTPUT) {
                    Text("渐变卡片正文")
                }
                SectionCard(
                    ui = SectionUi(
                        title = "数据概览",
                        subtitle = "数据来源说明",
                        trailing = { TextButton(onClick = { refreshes++ }) { Text("刷新卡片") } },
                        collapsedHint = "非折叠卡片不应显示的摘要",
                        tone = SectionTone.DATA,
                        icon = AppIcons.Database,
                    ),
                    content = { Text("卡片正文") },
                )
            }
        }
        compose.onNodeWithText("渐变卡片正文").assertExists()
        compose.onNodeWithText("数据概览").assertExists()
        compose.onNodeWithText("数据来源说明").assertExists()
        compose.onNodeWithText("卡片正文").assertExists()
        compose.onNodeWithText("非折叠卡片不应显示的摘要").assertDoesNotExist()
        compose.onNodeWithText("刷新卡片").performClick()
        compose.waitForIdle()
        assertEquals(1, refreshes)
    }

    @Test
    fun `sectionCardRendersEverySectionTone`() {
        setUi {
            Column {
                SectionTone.values().forEach { tone ->
                    SectionCard(ui = SectionUi(title = "标题${tone.name}", tone = tone)) {
                        Text("正文${tone.name}")
                    }
                }
            }
        }
        SectionTone.values().forEach { tone ->
            compose.onNodeWithText("标题${tone.name}").assertExists()
            compose.onNodeWithText("正文${tone.name}").assertExists()
        }
    }

    @Test
    fun `sectionCardCollapsibleTogglesByTitleAndIconWithHintWhenCollapsed`() {
        setUi {
            SectionCard(
                ui = SectionUi(
                    title = "参考信息",
                    collapsible = true,
                    collapsedHint = "已收起的摘要",
                    expandedByDefault = true,
                ),
                content = { Text("详细内容") },
            )
        }
        compose.onNodeWithText("详细内容").assertExists()
        compose.onNodeWithText("已收起的摘要").assertDoesNotExist()
        compose.onNodeWithContentDescription("收起参考信息").assertExists()

        compose.onNodeWithText("参考信息").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("详细内容").assertDoesNotExist()
        compose.onNodeWithText("已收起的摘要").assertExists()
        compose.onNodeWithContentDescription("展开参考信息").assertExists()

        compose.onNodeWithContentDescription("展开参考信息").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("详细内容").assertExists()
        compose.onNodeWithText("已收起的摘要").assertDoesNotExist()
        compose.onNodeWithContentDescription("收起参考信息").assertExists()
    }

    @Test
    fun `sectionCardCollapsibleCollapsedByDefaultShowsHintOnlyWhenPresent`() {
        setUi {
            Column {
                SectionCard(
                    ui = SectionUi(
                        title = "带摘要卡片",
                        subtitle = "副标题仍在",
                        collapsible = true,
                        collapsedHint = "摘要一句",
                        expandedByDefault = false,
                    ),
                    content = { Text("带摘要内容") },
                )
                SectionCard(
                    ui = SectionUi(
                        title = "无摘要卡片",
                        collapsible = true,
                        collapsedHint = "",
                        expandedByDefault = false,
                    ),
                    content = { Text("无摘要内容") },
                )
            }
        }
        compose.onNodeWithText("副标题仍在").assertExists()
        compose.onNodeWithText("摘要一句").assertExists()
        compose.onNodeWithText("带摘要内容").assertDoesNotExist()
        compose.onNodeWithText("无摘要内容").assertDoesNotExist()

        compose.onNodeWithContentDescription("展开带摘要卡片").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("带摘要内容").assertExists()
        compose.onNodeWithText("摘要一句").assertDoesNotExist()

        compose.onNodeWithText("无摘要卡片").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("无摘要内容").assertExists()
    }

    // ------------------------------------------------------------------ StatusPill / CardActionsMenu

    @Test
    fun `statusPillRendersAllTonesWithOptionalIconAndClick`() {
        var clicks = 0
        setUi {
            Column {
                StatusPill(text = "成功态", tone = Tone.SUCCESS)
                StatusPill(text = "提醒态", tone = Tone.WARNING, icon = AppIcons.Warning)
                StatusPill(text = "错误态", tone = Tone.ERROR, onClick = { clicks++ })
                StatusPill(text = "信息态", tone = Tone.INFO, icon = AppIcons.Info)
                StatusPill(text = "中性态", tone = Tone.NEUTRAL)
            }
        }
        listOf("成功态", "提醒态", "错误态", "信息态", "中性态").forEach {
            compose.onNodeWithText(it).assertExists()
        }
        compose.onAllNodes(hasText("成功态") and hasClickAction()).assertCountEquals(0)
        compose.onNodeWithText("错误态").performClick()
        compose.waitForIdle()
        assertEquals(1, clicks)
    }

    @Test
    fun `cardActionsMenuOpensRunsEnabledAndDangerActionsAndDisablesItems`() {
        var exported = 0
        var deleted = 0
        setUi {
            CardActionsMenu(
                label = "更多动作",
                actions = listOf(
                    CardAction(text = "导出", icon = AppIcons.Download, onClick = { exported++ }),
                    CardAction(text = "删除", icon = AppIcons.Delete, onClick = { deleted++ }, danger = true),
                    CardAction(text = "锁定", icon = AppIcons.Lock, onClick = {}, enabled = false),
                ),
            )
        }
        compose.onNodeWithContentDescription("更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出").assertExists()
        compose.onNodeWithText("删除").assertExists()
        compose.onNodeWithText("锁定").assertIsNotEnabled()

        compose.onNodeWithText("导出").performClick()
        compose.waitForIdle()
        assertEquals(1, exported)
        compose.onNodeWithText("导出").assertDoesNotExist()

        compose.onNodeWithContentDescription("更多动作").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除").performClick()
        compose.waitForIdle()
        assertEquals(1, deleted)
        assertEquals(1, exported)
    }

    // ------------------------------------------------------------------ DropdownPicker

    @Test
    fun `dropdownPickerSelectsOptionAndMarksCurrentWithCustomLabel`() {
        val picked = mutableListOf<String>()
        setUi {
            DropdownPicker(
                spec = DropdownSpec(label = "分组维度", current = "store", options = listOf("store", "channel")),
                optionLabel = { raw -> if (raw == "store") "门店" else "渠道" },
                description = "选择后用于分组统计",
                onSelect = { picked += it },
            )
        }
        compose.onNodeWithText("分组维度").assertExists()
        compose.onNodeWithText("当前：门店").assertExists()
        compose.onNodeWithText("选择后用于分组统计").assertExists()
        compose.onNodeWithContentDescription("展开分组维度的选项").assertExists()

        compose.onNodeWithText("分组维度").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("门店").assertExists()
        compose.onNodeWithText("渠道").assertExists()
        compose.onAllNodesWithContentDescription("当前选中").assertCountEquals(1)

        compose.onNodeWithText("渠道").performClick()
        compose.waitForIdle()
        assertEquals(listOf("channel"), picked)
        compose.onNodeWithText("渠道").assertDoesNotExist()
        compose.onNodeWithText("当前：门店").assertExists()
    }

    @Test
    fun `dropdownPickerWithoutDescriptionOrLabelTransformRendersEmptyDescriptionBranches`() {
        setUi {
            Column {
                DropdownPicker(
                    spec = DropdownSpec("空描述维度", "a", listOf("a", "b")),
                    description = null,
                    onSelect = {},
                )
                DropdownPicker(
                    spec = DropdownSpec("空白描述维度", "x", listOf("x", "y")),
                    description = "   ",
                    onSelect = {},
                )
            }
        }
        compose.onNodeWithText("空描述维度").assertExists()
        compose.onNodeWithText("当前：a").assertExists()
        compose.onNodeWithContentDescription("展开空描述维度的选项").assertExists()
        compose.onNodeWithText("空白描述维度").assertExists()
        compose.onNodeWithText("当前：x").assertExists()
        compose.onNodeWithContentDescription("展开空白描述维度的选项").assertExists()
    }

    // ------------------------------------------------------------------ KeyValueList / EmptyState / Banners

    @Test
    fun `keyValueListRendersEmptyAndNonEmptyEntries`() {
        setUi {
            Column {
                Text("清单外标记")
                KeyValueList(entries = emptyList())
                KeyValueList(entries = listOf("数据来源" to "本机 CSV", "记录行数" to "12"))
            }
        }
        compose.onNodeWithText("清单外标记").assertExists()
        compose.onNodeWithText("数据来源").assertExists()
        compose.onNodeWithText("本机 CSV").assertExists()
        compose.onNodeWithText("记录行数").assertExists()
        compose.onNodeWithText("12").assertExists()
    }

    @Test
    fun `emptyStateRendersIconWithActionAndIllustrationWithoutAction`() {
        var imports = 0
        setUi {
            Column {
                EmptyState(
                    icon = AppIcons.Database,
                    title = "还没有数据",
                    hint = "导入一份表格开始分析",
                    action = { TextButton(onClick = { imports++ }) { Text("立即导入") } },
                )
                EmptyState(
                    icon = AppIcons.Database,
                    title = "记录为空",
                    hint = "换一个关键词试试",
                    illustration = AppDoodle.ReadingSide,
                )
            }
        }
        compose.onNodeWithText("还没有数据").assertExists()
        compose.onNodeWithText("导入一份表格开始分析").assertExists()
        compose.onNodeWithText("立即导入").performClick()
        compose.waitForIdle()
        assertEquals(1, imports)
        compose.onNodeWithText("记录为空").assertExists()
        compose.onNodeWithText("换一个关键词试试").assertExists()
    }

    @Test
    fun `errorBannerShowsOptionalRetryAndNoteBannerShowsText`() {
        var retries = 0
        setUi {
            Column {
                ErrorBanner(message = "无法读取文件")
                ErrorBanner(message = "网络请求失败", onRetry = { retries++ })
                NoteBanner(text = "口径：仅统计已落盘数据")
            }
        }
        compose.onNodeWithText("无法读取文件").assertExists()
        compose.onNodeWithText("网络请求失败").assertExists()
        compose.onAllNodesWithText("重试").assertCountEquals(1)
        compose.onNodeWithText("重试").performClick()
        compose.waitForIdle()
        assertEquals(1, retries)
        compose.onNodeWithText("口径：仅统计已落盘数据").assertExists()
    }

    // ------------------------------------------------------------------ MonoText / TableView / StatTile

    @Test
    fun `monoTextRendersDefaultAndCustomStyleInMonospace`() {
        setUi {
            Column {
                MonoText("analyze_rows")
                MonoText(
                    text = "fetch_data",
                    style = TextStyle(fontFamily = FontFamily.Serif, fontSize = 16.sp),
                    color = Color.Red,
                )
            }
        }
        compose.onNodeWithText("analyze_rows").assertExists()
        compose.onNodeWithText("fetch_data").assertExists()
        for (sample in listOf("analyze_rows", "fetch_data")) {
            val results = mutableListOf<TextLayoutResult>()
            val node = compose.onNodeWithText(sample).fetchSemanticsNode()
            val action = node.config[SemanticsActions.GetTextLayoutResult].action
            assertNotNull("缺少文本布局读取能力：$sample", action)
            action!!.invoke(results)
            assertTrue("未取得文本布局结果：$sample", results.isNotEmpty())
            assertEquals(
                "MonoText 必须使用等宽字体：$sample",
                FontFamily.Monospace,
                results.first().layoutInput.style.fontFamily,
            )
        }
    }

    @Test
    fun `tableViewRendersFactsHeadersRowsAndExpandedNote`() {
        val table = ResultShape.Table(
            columns = listOf(
                TableColumn("门店", null),
                TableColumn("销售额", "number"),
                TableColumn("备注", "text"),
            ),
            rows = listOf(
                listOf("东店", "5400", "达标"),
                listOf("西店", "3600", "缺货"),
                listOf("南店", "1200"),
                listOf("北店", "1800", "超额", "多余列"),
            ),
            facts = listOf("数据源" to "样例.csv", "统计口径" to "按日汇总"),
            viaKey = "items",
            viaLabel = "候选 items",
            expandedNote = "仅展示前 4 行明细",
        )
        setUi { TableView(table = table) }
        compose.onNodeWithText("数据源").assertExists()
        compose.onNodeWithText("样例.csv").assertExists()
        compose.onNodeWithText("统计口径").assertExists()
        compose.onNodeWithText("按日汇总").assertExists()
        compose.onNodeWithText("门店").assertExists()
        compose.onNodeWithText("销售额").assertExists()
        compose.onNodeWithText("number").assertExists()
        compose.onNodeWithText("备注").assertExists()
        compose.onNodeWithText("text").assertExists()
        listOf(
            "东店", "5400", "达标",
            "西店", "3600", "缺货",
            "南店", "1200",
            "北店", "1800", "超额", "多余列",
        ).forEach { compose.onNodeWithText(it).assertExists() }
        compose.onNodeWithText("仅展示前 4 行明细").assertExists()
    }

    @Test
    fun `tableViewWithoutFactsRowsOrNoteRendersHeaderOnly`() {
        val table = ResultShape.Table(
            columns = listOf(TableColumn("唯一列", "text")),
            rows = emptyList(),
            facts = emptyList(),
            viaKey = "",
            viaLabel = "",
            expandedNote = "",
        )
        setUi {
            Column {
                Text("表外壳标记")
                TableView(table = table)
            }
        }
        compose.onNodeWithText("表外壳标记").assertExists()
        compose.onNodeWithText("唯一列").assertExists()
        compose.onNodeWithText("text").assertExists()
    }

    @Test
    fun `statTileRendersEverySectionTone`() {
        setUi {
            Column {
                SectionTone.values().forEach { tone ->
                    StatTile(value = "42", label = "指标${tone.name}", tone = tone)
                }
            }
        }
        SectionTone.values().forEach { tone ->
            compose.onNodeWithText("指标${tone.name}").assertExists()
        }
        compose.onAllNodesWithText("42").assertCountEquals(SectionTone.values().size)
    }

    // ------------------------------------------------------------------ SearchField / IosSwitch / SwitchRow / Chips

    @Test
    fun `searchFieldShowsPlaceholderAndReportsTypedInput`() {
        val query = mutableStateOf("")
        setUi {
            SearchField(
                value = query.value,
                onValueChange = { query.value = it },
                placeholder = "搜索数据集",
            )
        }
        compose.onNode(hasText("搜索数据集") and hasSetTextAction()).assertExists()
        compose.onNode(hasSetTextAction()).performTextInput("销售")
        compose.waitForIdle()
        assertEquals("销售", query.value)
        compose.onNodeWithText("销售").assertExists()
    }

    @Test
    fun `iosSwitchHandlesInteractiveDisabledAndNullCallback`() {
        val checked = mutableStateOf(false)
        setUi {
            Column {
                IosSwitch(
                    checked = checked.value,
                    onCheckedChange = { checked.value = it },
                    modifier = Modifier.testTag("ios-interactive"),
                )
                IosSwitch(
                    checked = true,
                    onCheckedChange = null,
                    modifier = Modifier.testTag("ios-static"),
                )
                IosSwitch(
                    checked = false,
                    onCheckedChange = {},
                    modifier = Modifier.testTag("ios-disabled"),
                    enabled = false,
                )
            }
        }
        compose.onNodeWithTag("ios-interactive").assertIsOff().performClick()
        compose.waitForIdle()
        assertTrue(checked.value)
        compose.onNodeWithTag("ios-interactive").assertIsOn()

        compose.onNodeWithTag("ios-static").assertExists()
        compose.onNodeWithTag("ios-disabled").assertIsNotEnabled()
    }

    @Test
    fun `switchRowTogglesOnClickAndHonorsDisabledState`() {
        val checked = mutableStateOf(false)
        setUi {
            Column {
                SwitchRow(
                    checked = checked.value,
                    onCheckedChange = { checked.value = it },
                    title = "启用模型驱动",
                    summary = "关闭时按预设顺序执行",
                )
                SwitchRow(
                    checked = true,
                    onCheckedChange = {},
                    title = "锁定开关项",
                    summary = "当前不可更改",
                    enabled = false,
                )
            }
        }
        compose.onNodeWithText("启用模型驱动").assertIsOff().performClick()
        compose.waitForIdle()
        assertTrue(checked.value)
        compose.onNodeWithText("启用模型驱动").assertIsOn()
        compose.onNodeWithText("锁定开关项").assertIsNotEnabled()
    }

    @Test
    fun `choiceChipReflectsSelectedStateAndInvokesClick`() {
        val selected = mutableStateOf(false)
        var clicks = 0
        setUi {
            ChoiceChip(
                label = "按月统计",
                selected = selected.value,
                onClick = {
                    clicks++
                    selected.value = !selected.value
                },
            )
        }
        compose.onNodeWithText("按月统计").assertIsNotSelected().performClick()
        compose.waitForIdle()
        assertEquals(1, clicks)
        assertTrue(selected.value)
        compose.onNodeWithText("按月统计").assertIsSelected()
    }

    @Test
    fun `tagChipRendersEveryTone`() {
        setUi {
            Column {
                Tone.values().forEach { tone -> TagChip(text = "标签${tone.name}", tone = tone) }
            }
        }
        Tone.values().forEach { tone -> compose.onNodeWithText("标签${tone.name}").assertExists() }
    }

    // ------------------------------------------------------------------ Charts

    @Test
    fun `chartViewBarSeriesRendersPointsSharesSkippedNoteAndSummary`() {
        val series = ChartSeries(
            kind = ChartKind.Bar,
            labelColumn = "门店",
            valueColumn = "销售额",
            points = listOf(
                ChartPoint("东店", 5400.0, "5400", 0.45),
                ChartPoint("西店", 3600.0, "3600"),
                ChartPoint("南店", 1200.0, "1200", 0.10),
                ChartPoint("北店", 0.0, "0"),
                ChartPoint("中店", 2400.0, "2400", 0.20),
            ),
            skipped = 2,
            unit = "元",
        )
        setUi { ChartView(series = series) }
        compose.onNodeWithText("结构对比 · 销售额（元）").assertExists()
        listOf("东店", "西店", "南店", "北店", "中店").forEach {
            compose.onNodeWithText(it).assertExists()
        }
        compose.onNodeWithText("5400 · 45%").assertExists()
        compose.onNodeWithText("3600").assertExists()
        compose.onNodeWithText("1200 · 10%").assertExists()
        compose.onNodeWithText("0").assertExists()
        compose.onNodeWithText("2400 · 20%").assertExists()
        compose.onNodeWithText("有 2 个点没画进图", substring = true).assertExists()
        compose.onNodeWithContentDescription("图表：结构对比 · 销售额（元）；共 5 项", substring = true).assertExists()
        compose.onNodeWithContentDescription("东店 5400（占 45%）", substring = true).assertExists()
    }

    @Test
    fun `chartViewBarWithNonPositiveValuesRendersHeaderWithoutBars`() {
        val series = ChartSeries(
            kind = ChartKind.Bar,
            labelColumn = "类别",
            valueColumn = "差值",
            points = listOf(
                ChartPoint("甲", 0.0, "0"),
                ChartPoint("乙", -1.0, "-1"),
            ),
        )
        setUi { ChartView(series = series) }
        compose.onNodeWithText("结构对比 · 差值").assertExists()
        compose.onNodeWithText("甲").assertDoesNotExist()
        compose.onNodeWithText("乙").assertDoesNotExist()
        compose.onNodeWithContentDescription("共 2 项", substring = true).assertExists()
    }

    @Test
    fun `chartViewLineWithSinglePointUsesFallbackRangeAndOmitsSkippedNote`() {
        val series = ChartSeries(
            kind = ChartKind.Line,
            labelColumn = "月份",
            valueColumn = "销售额",
            points = listOf(ChartPoint("2026-09", 1800.0, "1800")),
        )
        setUi { ChartView(series = series) }
        compose.onNodeWithText("走势 · 销售额").assertExists()
        compose.onAllNodesWithText("2026-09 · 1800").assertCountEquals(2)
        compose.onNodeWithText("个点没画进图", substring = true).assertDoesNotExist()
        compose.onNodeWithContentDescription("图表：走势 · 销售额；共 1 项", substring = true).assertExists()
    }

    @Test
    fun `chartViewLineWithMultiplePointsRendersEndpointsAndSkippedNote`() {
        val series = ChartSeries(
            kind = ChartKind.Line,
            labelColumn = "月份",
            valueColumn = "销售额",
            points = listOf(
                ChartPoint("2026-09", 1800.0, "1800", 0.20),
                ChartPoint("2026-10", 2600.0, "2600"),
                ChartPoint("2026-11", 2100.0, "2100"),
                ChartPoint("2026-12", 3200.0, "3200", 0.30),
            ),
            skipped = 1,
            unit = "元",
        )
        setUi { ChartView(series = series) }
        compose.onNodeWithText("走势 · 销售额（元）").assertExists()
        compose.onNodeWithText("2026-09 · 1800").assertExists()
        compose.onNodeWithText("2026-12 · 3200").assertExists()
        compose.onNodeWithText("有 1 个点没画进图", substring = true).assertExists()
        compose.onNodeWithContentDescription("2026-10 2600", substring = true).assertExists()
    }
}
