package zcx.datainsight.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.DatasetContentKind
import zcx.datainsight.platform.ModelChannelRows
import zcx.datainsight.platform.StorageRows
import zcx.datainsight.platform.dataset.DatasetMetricsWording
import zcx.datainsight.platform.agent.ModelAccess
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.ui.AppTheme
import zcx.datainsight.ui.LocalAppWindowSize
import zcx.datainsight.ui.NoteBanner
import zcx.datainsight.ui.Reveal
import zcx.datainsight.ui.SectionCard
import zcx.datainsight.ui.SectionTone
import zcx.datainsight.ui.SectionUi
import zcx.datainsight.ui.StatTile
import zcx.datainsight.ui.StatusPill
import zcx.datainsight.ui.Tone
import zcx.datainsight.ui.pressScale

/** 首页只回答全局问题：这台设备有什么、能用哪些模型、产出过什么、哪里需要处理。 */
@Composable
fun OverviewScreen(
    state: AppUiState,
    onOpenAnalyze: () -> Unit,
    onOpenModels: () -> Unit,
    modifier: Modifier = Modifier,
    onOpenReports: () -> Unit = {},
    onOpenSessions: () -> Unit = {},
    onOpenSettings: () -> Unit = {},
) {
    val readyModels = remember(state.modelChoices) {
        state.modelChoices.filter { it.ready && it.channel != null }
    }
    val sp = AppTheme.spacing
    if (LocalAppWindowSize.current.isExpandedWidth) {
        Row(Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .weight(1.05f)
                    .fillMaxHeight()
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(sp.md),
            ) {
                Reveal(0) { OverviewHeroCard(state, readyModels, onOpenAnalyze) }
                Reveal(1) { OverviewContentCard(state, onOpenAnalyze) }
            }
            VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Column(
                modifier = Modifier
                    .weight(0.95f)
                    .fillMaxHeight()
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(sp.md),
            ) {
                Reveal(2) { OverviewModelsCard(readyModels, state.modelChoices.size, onOpenModels) }
                Reveal(3) { OverviewOutputCard(state, onOpenReports, onOpenSessions) }
                Reveal(4) { OverviewHealthCard(state, onOpenSettings) }
            }
        }
        return
    }
    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(sp.lg),
        verticalArrangement = Arrangement.spacedBy(sp.md),
    ) {
        /* Reveal 按顺序轻量入场（透明度+8dp 上浮，~240ms），不做整页硬切也不改变滚动语义。 */
        item(key = "overview-hero") { Reveal(0) { OverviewHeroCard(state, readyModels, onOpenAnalyze) } }
        item(key = "overview-content") { Reveal(1) { OverviewContentCard(state, onOpenAnalyze) } }
        item(key = "overview-models") { Reveal(2) { OverviewModelsCard(readyModels, state.modelChoices.size, onOpenModels) } }
        item(key = "overview-output") { Reveal(3) { OverviewOutputCard(state, onOpenReports, onOpenSessions) } }
        item(key = "overview-health") { Reveal(4) { OverviewHealthCard(state, onOpenSettings) } }
    }
}

/** 首页主视觉：品牌渐变工作台卡（标题/状态/三项核心读数/主操作集中在第一屏）。 */
@Composable
private fun OverviewHeroCard(state: AppUiState, readyModels: List<ModelOption>, onOpenAnalyze: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val sp = AppTheme.spacing
    val fg = scheme.onPrimary
    val gradient = remember(scheme.primary, scheme.secondary) {
        Brush.linearGradient(listOf(scheme.primary, scheme.secondary))
    }
    val interaction = remember { MutableInteractionSource() }
    val shape = MaterialTheme.shapes.extraLarge
    Box(
        Modifier
            .fillMaxWidth()
            .shadow(10.dp, shape)
            .clip(shape)
            .background(gradient)
            .border(1.dp, fg.copy(alpha = 0.18f), shape),
    ) {
        Column(
            Modifier.padding(horizontal = sp.xl, vertical = sp.xl),
            verticalArrangement = Arrangement.spacedBy(sp.lg),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("本机工作台", style = MaterialTheme.typography.titleLarge, color = fg)
                Text(
                    "数据、正文、模型与报告都留在这台设备；换机不会自动带走",
                    style = MaterialTheme.typography.bodySmall,
                    color = fg.copy(alpha = 0.86f),
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(sp.sm)) {
                HeroStat("${state.datasets.size}", "份材料", fg, Modifier.weight(1f))
                HeroStat("${readyModels.size}", "枚可用模型", fg, Modifier.weight(1f))
                HeroStat(
                    value = if (state.reportHistoryLoaded) "${state.reportHistory.size}" else "未知",
                    label = "份报告",
                    fg = fg,
                    modifier = Modifier.weight(1f),
                )
            }
            Button(
                onClick = onOpenAnalyze,
                modifier = Modifier.fillMaxWidth().pressScale(interaction),
                interactionSource = interaction,
                shape = MaterialTheme.shapes.medium,
                colors = ButtonDefaults.buttonColors(containerColor = fg, contentColor = scheme.primary),
            ) {
                Text(
                    if (state.datasets.isEmpty()) "导入第一份材料" else "开始分析",
                    style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier.padding(vertical = 2.dp),
                )
            }
        }
    }
}

/** 渐变卡上的玻璃读数格：半透明底 + 同色系前景，明暗主题都从 onPrimary 取对比色。 */
@Composable
private fun HeroStat(value: String, label: String, fg: androidx.compose.ui.graphics.Color, modifier: Modifier = Modifier) {
    Column(
        modifier
            .clip(MaterialTheme.shapes.medium)
            .background(fg.copy(alpha = 0.14f))
            .padding(horizontal = AppTheme.spacing.md, vertical = AppTheme.spacing.md),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            value,
            style = MaterialTheme.typography.titleLarge,
            color = fg,
            maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = 22.sp, stepSize = 1.sp),
        )
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            color = fg.copy(alpha = 0.82f),
            /* 200% 字体 / 320dp 窄屏下「枚可用模型」最多需三行，不截断成省略号。 */
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** 数据统计快照：仅在输入变化时重算（原来每次重组都重算分类计数与存储行文案）。 */
private data class OverviewDataSummary(
    val tableFiles: Int,
    val proseFiles: Int,
    val mixedFiles: Int,
    val tables: Int,
    val images: Int,
    val ocrImages: Int,
    val proseChars: Int,
    val storageText: String,
)

@Composable
private fun OverviewContentCard(state: AppUiState, onOpenAnalyze: () -> Unit) {
    val datasets = state.datasets
    val summary = remember(datasets, state.sandboxDir, state.sandboxUsed, state.sandboxCapacity, state.dataProblems.size) {
        OverviewDataSummary(
            tableFiles = datasets.count { it.contentKind == DatasetContentKind.TABLE },
            proseFiles = datasets.count { it.contentKind == DatasetContentKind.PROSE },
            mixedFiles = datasets.count { it.contentKind == DatasetContentKind.MIXED },
            tables = DatasetMetricsWording.effectiveTableTotal(datasets),
            images = datasets.sumOf { it.imageCount },
            ocrImages = datasets.sumOf { it.ocrImageCount },
            proseChars = datasets.sumOf { it.proseChars },
            storageText = StorageRows.collapsedHint(state.sandboxUsed, state.sandboxCapacity, state.dataProblems.size),
        )
    }
    SectionCard(
        SectionUi(
            title = "数据与内容",
            tone = SectionTone.DATA,
            icon = AppIcons.Database,
            subtitle = "表格、正文、图片文字与混合材料统一进入分析，不再只统计行列",
            trailing = {
                StatusPill(
                    text = if (datasets.isEmpty()) "还没有材料" else "共 ${datasets.size} 份",
                    tone = if (datasets.isEmpty()) Tone.NEUTRAL else Tone.SUCCESS,
                )
            },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(AppTheme.spacing.sm)) {
            Row(horizontalArrangement = Arrangement.spacedBy(AppTheme.spacing.sm)) {
                StatTile(value = "${summary.tableFiles}", label = "纯表格", modifier = Modifier.weight(1f), tone = SectionTone.DATA)
                StatTile(value = "${summary.proseFiles}", label = "纯正文", modifier = Modifier.weight(1f), tone = SectionTone.DATA)
                StatTile(value = "${summary.mixedFiles}", label = "混合材料", modifier = Modifier.weight(1f), tone = SectionTone.DATA)
            }
            Text(
                "表格合计 ${summary.tables} 张，图片合计 ${summary.images} 张（已 OCR ${summary.ocrImages} 张）；" +
                    "正文与 OCR 文字合计 ${zcx.datainsight.platform.formatCharCount(summary.proseChars)}。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                summary.storageText,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (state.dataProblems.isNotEmpty()) {
                NoteBanner("有 ${state.dataProblems.size} 件记录读不出或不安全：需要先在「分析」页逐件处理。")
            }
            TextButton(onClick = onOpenAnalyze) { Text("查看与管理本机材料") }
        }
    }
}

@Composable
private fun OverviewModelsCard(readyModels: List<ModelOption>, totalChoices: Int, onOpenModels: () -> Unit) {
    SectionCard(
        SectionUi(
            title = "已配置模型",
            tone = SectionTone.MODEL,
            icon = AppIcons.AutoAwesome,
            subtitle = "直接展示当前可用的生成模型；未就绪与缺失原因留在模型接入页",
            trailing = {
                StatusPill(
                    text = if (readyModels.isEmpty()) "暂无可用模型" else "${readyModels.size} 枚可用",
                    tone = if (readyModels.isEmpty()) Tone.WARNING else Tone.SUCCESS,
                )
            },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (readyModels.isEmpty()) {
                Text(
                    "还没有就绪的模型。可以不使用 AI 模型先跑确定性分析，也可以去配置本机模型、服务商 API 或 Step Studio。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                readyModels.take(3).forEach { model ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(AppTheme.spacing.sm)) {
                        Text(
                            model.label,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            model.sourceLabel,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                if (readyModels.size > 3) {
                    Text(
                        "还有 ${readyModels.size - 3} 枚可用模型",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            Text(
                "模型清单共 $totalChoices 个选项，首页只展示已就绪的模型；其余在「模型与接入」页查看。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            TextButton(onClick = onOpenModels) { Text("查看模型与接入") }
        }
    }
}

@Composable
private fun OverviewOutputCard(state: AppUiState, onOpenReports: () -> Unit, onOpenSessions: () -> Unit) {
    SectionCard(
        SectionUi(
            title = "分析产出",
            tone = SectionTone.OUTPUT,
            icon = AppIcons.Description,
            subtitle = "报告与会话分开管理；报告可预览、复制、分享和导出",
            trailing = {
                StatusPill(
                    text = if (state.reportHistoryLoaded) "${state.reportHistory.size} 份报告" else "报告还没数过",
                    tone = if (state.reportHistoryLoaded) Tone.INFO else Tone.NEUTRAL,
                )
            },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val sessionCount = state.sessionCache.count { it.visible }
            Text("本机会话 $sessionCount 条；每轮成功分析会自动归档并写入会话。", style = MaterialTheme.typography.bodySmall)
            if (state.reportHistory.isEmpty() && sessionCount == 0) {
                Text(
                    "完成一次分析后，报告与会话会自动出现在这里。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(AppTheme.spacing.sm)) {
                TextButton(onClick = onOpenReports, enabled = state.reportHistory.isNotEmpty()) { Text("报告历史") }
                TextButton(onClick = onOpenSessions, enabled = sessionCount > 0) { Text("会话历史") }
            }
        }
    }
}

@Composable
private fun OverviewHealthCard(state: AppUiState, onOpenSettings: () -> Unit) {
    SectionCard(
        SectionUi(
            title = "运行与诊断",
            tone = SectionTone.SYSTEM,
            icon = AppIcons.Monitoring,
            subtitle = "关键状态、模型调用、取消与未捕获异常都会写入本机运行日志",
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val channel = ModelChannelRows.badgeKind(ModelAccess.channel(state.accessChannel), state.studio, state.keyReady)
            Text("当前通道：${ModelChannelRows.badgeLabel(channel)}", style = MaterialTheme.typography.bodySmall)
            Text(
                "运行日志随诊断包导出；不记录数据集正文、提示词或凭据。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "分析设定以本机能力清单为准；清单未加载时显示「本机功能清单未加载」，不编造默认值。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            state.runError?.let { NoteBanner("上一次执行失败：$it") }
            state.agentError?.let { NoteBanner("分析错误：$it") }
            TextButton(onClick = onOpenSettings) { Text("打开设置与诊断") }
        }
    }
}
