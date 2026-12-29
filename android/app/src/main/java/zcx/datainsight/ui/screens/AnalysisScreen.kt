package zcx.datainsight.ui.screens

import android.content.ClipData
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import zcx.datainsight.ui.AppDoodle
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.ui.DoodleIllustration
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.AnalysisOptions
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.DestructiveWording
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.ReportArchive
import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.ui.CardAction
import zcx.datainsight.ui.CardActionsMenu
import zcx.datainsight.ui.ErrorBanner
import zcx.datainsight.ui.FormatPickerDialog
import zcx.datainsight.ui.MonoText
import zcx.datainsight.ui.NoteBanner
import zcx.datainsight.ui.SearchField
import zcx.datainsight.ui.TagChip
import zcx.datainsight.ui.TintedCard
import zcx.datainsight.ui.SectionTone
import zcx.datainsight.ui.Tone

/**
 * 报告历史（P1-1）：列出本机归档，能预览、复制、分享、单条删除与清空。
 *
 * 条目存的是 Markdown 全文，预览就是"带走之后别人会看到的那份"——
 * 预览和复制 / 分享共用同一段文本，不出现"预览一套、发出去另一套"。
 * 清空与逐行删除都是危险动作：都先变成一句点名或带份数的确认，再点第二次才真删（批 CD 把逐行那一处对齐）。
 */
/** 报告历史对话框的四件动作。 */
internal data class ReportHistoryActions(
    val onDelete: (String) -> Unit = {},
    val onClear: () -> Unit = {},
    val onExport: (ArchivedReport, ExportFormat) -> Unit = { _, _ -> },
    val onShareText: (String, String) -> Unit = { _, _ -> },
    val sanitizeReport: suspend (String, String) -> zcx.datainsight.platform.export.SanitizedReportDocument =
        { title, markdown ->
            zcx.datainsight.platform.export.ReportSanitizer.sanitize(
                title, markdown, source = zcx.datainsight.platform.export.SanitizedSource.ARCHIVE,
            )
        },
    val onDismiss: () -> Unit = {},
)

/** 会话历史对话框的六件动作。 */
internal data class SessionHistoryActions(
    val onDelete: (String) -> Unit = {},
    val onRename: (String, String) -> Unit = { _, _ -> },
    val onArchive: (String, Boolean) -> Unit = { _, _ -> },
    val onRefresh: () -> Unit = {},
    /** 批次C：打开这段会话（在对应记录的聊天窗口里读回消息与归档报告）。 */
    val onOpen: (SessionSummary) -> Unit = {},
    val onDismiss: () -> Unit = {},
)

/** 一份报告归档行（S5：从 146 行对话框体内搬出；预览/原文/复制/导出/删除都走 state+actions）。 */
private data class ReportRowState(
    val previewing: Boolean,
    val raw: Boolean,
    val copied: Boolean,
    val pendingDelete: Boolean,
)

private data class ReportRowActions(
    val onTogglePreview: () -> Unit,
    val onToggleRaw: () -> Unit,
    val onCopy: () -> Unit,
    val onShare: () -> Unit,
    val onExport: () -> Unit,
    val onAskDelete: () -> Unit,
    val onConfirmDelete: () -> Unit,
    val onCancelDelete: () -> Unit,
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReportRow(entry: ArchivedReport, loaded: Boolean, state: ReportRowState, actions: ReportRowActions) {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            entry.title,
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Text(
                            /* R7：一行只留一个时间。保存时间在这里，完整生成时间在预览/导出正文里。 */
                            "${entry.savedLabel} · ${entry.executorLabel}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        /* 逐行删除的代价预告（D7 `T-UI-ROW-DELETE-1`）：这一处原本"一按就删"，而同一屏
                         * 「清空历史」反而有两步确认——删一条比删全部更容易。现在先点名再按第二下，
                         * 话术同样只住纯层那张表；清单还没读回来时时刻传 null，那句会说"没读到"。
                         * 批 CG（真机 `cg-row-armed-2.png`）：武装态**不能再挤进那一排动作里**——
                         * 第六颗按钮把那一行压到「确认删除」四个字竖排被切、`取消` 整个被挤出屏，
                         * 用户那时没有可点的取消。所以武装时整排动作让位，改成独立一行两颗按钮。 */
                        if (state.pendingDelete) {
                            Text(
                                DestructiveWording.deleteReport(entry.title, if (loaded) entry.savedLabel else null),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                /* 第二下才动数据；取消那一下只收回待确认，一份没少。 */
                                TextButton(onClick = { actions.onConfirmDelete() }) {
                                    Text("确认删除", color = MaterialTheme.colorScheme.error)
                                }
                                TextButton(onClick = actions.onCancelDelete) { Text("取消") }
                            }
                        } else {
                            /* 五颗动作用 FlowRow：窄屏时整颗换行。原先是定宽 Row，
                             * 弹窗内宽比页面还窄，「删除」会被挤成竖排单字甚至挤出屏——
                             * 与报告卡「带走」那一排同一口径（2026-11-13 已立案过一次）。 */
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                TextButton(onClick = {
                                    actions.onTogglePreview()
                                }) { Text(if (state.previewing) "收起" else "预览") }
                                TextButton(onClick = {
                                    actions.onCopy()
                                                                    }) { Text(if (state.copied) "已复制" else "复制") }
                                TextButton(onClick = {
                                    actions.onShare()
                                }) { Text("分享") }
                                TextButton(onClick = actions.onExport) { Text("导出") }
                                TextButton(onClick = actions.onAskDelete) {
                                    Text("删除", color = MaterialTheme.colorScheme.error)
                                }
                            }
                        }
                        if (state.previewing) {
                            /* 批 B：阅读版复用 ReportBody 的块级渲染（标题/列表/表格/强调），
                             * 原文开关保留"带走那份"的逐字核对入口；预览与复制/分享仍同源 entry.markdown。 */
                            TextButton(onClick = actions.onToggleRaw) {
                                Text(if (state.raw) "阅读版" else "原文", style = MaterialTheme.typography.labelMedium)
                            }
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(max = 320.dp)
                                    .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.small)
                                    .verticalScroll(rememberScrollState())
                                    .padding(10.dp),
                            ) {
                                if (state.raw) {
                                    Text(
                                        entry.markdown,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                } else {
                                    ReportBody(entry.markdown)
                                }
                            }
                            CollapsedReportAuxiliary(entry.auxiliary)
                        }
                    }
                
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ReportsScreen(
    entries: List<ArchivedReport>,
    /** 本机归档读到过没有（批 CC）：没读到之前"空"是"还没数过"，不能说成 0 份。 */
    loaded: Boolean,
    actions: ReportHistoryActions,
) {
    val onClear = actions.onClear
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var previewId by remember { mutableStateOf<String?>(null) }
    /* 批 B：预览默认阅读版；原文是开关不是默认（R3 真机见裸 Markdown 标记）。 */
    var rawPreview by remember { mutableStateOf(false) }
    var copiedId by remember { mutableStateOf("") }
    var confirmClear by remember { mutableStateOf(false) }
    /** 逐行删除的"待确认"落点（批 CD，D7 `T-UI-ROW-DELETE-1`）：只记 id，按下去不动数据。 */
    var pendingDeleteId by remember { mutableStateOf<String?>(null) }
    var exportTarget by remember { mutableStateOf<ArchivedReport?>(null) }
    /* P6.9：页内搜索 + 批量选择（勾选后一次删；确认句点名份数）。 */
    var query by remember { mutableStateOf("") }
    var selecting by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf(setOf<String>()) }
    var confirmBatch by remember { mutableStateOf(false) }
    /* 同一时刻只摆一层弹窗：导出格式选择器开着时把历史清单让位。
     * 两层 AlertDialog 叠着时，点外面那一下会先关掉底下那层，用户以为"取消了导出"，
     * 实际连历史清单一起没了——收成一层的切换就没有这个歧义。 */
    val listState = ReportListState(previewId, rawPreview, copiedId, pendingDeleteId)
    val listActions = ReportListActions(
        onTogglePreview = { id -> previewId = if (previewId == id) null else id },
        onToggleRaw = { rawPreview = !rawPreview },
        onCopy = { entry ->
            scope.launch {
                val safe = actions.sanitizeReport(entry.title, entry.markdown)
                clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("报告 Markdown", safe.markdown)))
                copiedId = entry.id
            }
        },
        onShare = { entry -> actions.onShareText(entry.title, entry.markdown) },
        onExport = { entry -> exportTarget = entry },
        onAskDelete = { id -> pendingDeleteId = id },
        onConfirmDelete = { id ->
            pendingDeleteId = null
            if (previewId == id) previewId = null
            actions.onDelete(id)
        },
        onCancelDelete = { pendingDeleteId = null },
    )
    /* P6.4：历史改成独立页面——不再用 AlertDialog 包着清单（嵌套弹窗的取消歧义随之下线）。 */
    if (exportTarget == null) Column(
        Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ReportsHeader(
            count = entries.size,
            canSelect = entries.isNotEmpty(),
            selecting = selecting,
            onToggleSelect = {
                selecting = !selecting
                selected = emptySet()
                confirmBatch = false
            },
        )
        SearchField(value = query, onValueChange = { query = it }, placeholder = "搜索报告标题")
        val shown = filterReports(entries, query)
        if (confirmClear) {
            ClearReportsNotice(loaded = loaded, entries = entries)
        } else {
            ReportHistoryList(
                modifier = Modifier.weight(1f),
                entries = shown,
                loaded = loaded,
                state = listState,
                actions = listActions,
                selection = ReportSelectionState(selecting, selected),
                onToggleSelected = { id ->
                    selected = if (id in selected) selected - id else selected + id
                },
            )
        }
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ClearReportsButton(
                confirming = confirmClear,
                count = if (loaded) entries.size else null,
                hasEntries = entries.isNotEmpty(),
                onAsk = { confirmClear = true },
                onConfirm = {
                    confirmClear = false
                    onClear()
                },
            )
            androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
            if (selecting) {
                TextButton(onClick = { confirmBatch = true }, enabled = selected.isNotEmpty()) {
                    Text("删除所选（${selected.size}）", color = MaterialTheme.colorScheme.error)
                }
            }
            TextButton(onClick = {
                if (confirmClear) confirmClear = false else actions.onDismiss()
            }) { Text(if (confirmClear) "取消" else "关闭") }
        }
    }
    val target = exportTarget
    if (target != null) {
        ReportExportPicker(
            target = target,
            onPick = { format -> actions.onExport(target, format) },
            onClose = { exportTarget = null },
        )
    }
    /* P6.9：批量删除也先点名份数与不可恢复，再按第二下。 */
    if (confirmBatch && exportTarget == null) {
        ReportsBatchDeleteDialog(
            count = selected.size,
            onConfirm = {
                val ids = selected
                confirmBatch = false
                selecting = false
                selected = emptySet()
                ids.forEach { id -> actions.onDelete(id) }
            },
            onDismiss = { confirmBatch = false },
        )
    }
}

private fun filterReports(entries: List<ArchivedReport>, query: String): List<ArchivedReport> {
    val q = query.trim()
    if (q.isEmpty()) return entries
    return entries.filter {
        it.title.contains(q, ignoreCase = true) || it.subtitle.contains(q, ignoreCase = true)
    }
}

private fun filterSessions(sessions: List<SessionSummary>, query: String): List<SessionSummary> {
    val q = query.trim()
    if (q.isEmpty()) return sessions
    return sessions.filter {
        it.title.contains(q, ignoreCase = true) || it.id.contains(q, ignoreCase = true) ||
            it.datasetId.contains(q, ignoreCase = true)
    }
}

@Composable
private fun ReportsHeader(
    count: Int,
    canSelect: Boolean,
    selecting: Boolean,
    onToggleSelect: () -> Unit,
    title: String = "报告历史",
    unit: String = "份",
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("$title（${count} ${unit}）", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
        if (canSelect) {
            TextButton(onClick = onToggleSelect) { Text(if (selecting) "取消批量" else "批量选择") }
        }
    }
}

@Composable
private fun ReportsBatchDeleteDialog(count: Int, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("删除所选 ${count} 份报告？") },
        text = { Text("这些报告会从本机归档里一起删除，删了不可恢复；导出过的文件不受影响。") },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text("确认删除", color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}

@Composable
private fun ReportExportPicker(
    target: ArchivedReport,
    onPick: (ExportFormat) -> Unit,
    onClose: () -> Unit,
) {
    FormatPickerDialog(
        title = "导出「${target.title}」",
        // 历史归档保留 Markdown 与数据集关联；数据表格式仍按报告本身的可用字段决定是否可导。
        formats = ExportFormat.report,
        enabled = { format -> !format.needsDataset },
        onPick = { format ->
            onClose()
            onPick(format)
        },
        onDismiss = onClose,
    )
}

/* 列表的"同时只开一行预览 / 同时只确认一行删除"两把锁，收成一份形状（S5：从 104 行对话框体搬出）。 */
private data class ReportListState(
    val previewId: String?,
    val raw: Boolean,
    val copiedId: String,
    val pendingDeleteId: String?,
)

private data class ReportListActions(
    val onTogglePreview: (String) -> Unit,
    val onToggleRaw: () -> Unit,
    val onCopy: (ArchivedReport) -> Unit,
    val onShare: (ArchivedReport) -> Unit,
    val onExport: (ArchivedReport) -> Unit,
    val onAskDelete: (String) -> Unit,
    val onConfirmDelete: (String) -> Unit,
    val onCancelDelete: () -> Unit,
)

@Composable
private fun SelectableReportRow(entry: ArchivedReport, checked: Boolean, onToggle: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onToggle), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked = checked, onCheckedChange = { onToggle() })
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(entry.title, style = MaterialTheme.typography.titleSmall)
            Text(
                entry.savedLabel,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private data class ReportSelectionState(val selecting: Boolean, val selected: Set<String>)

@Composable
private fun ReportHistoryList(
    modifier: Modifier,
    entries: List<ArchivedReport>,
    loaded: Boolean,
    state: ReportListState,
    actions: ReportListActions,
    selection: ReportSelectionState,
    onToggleSelected: (String) -> Unit,
) {
    LazyColumn(
        modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (entries.isEmpty()) {
            item {
                Column(
                    Modifier.fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (loaded) {
                        DoodleIllustration(
                            doodle = AppDoodle.ReadingSide,
                            modifier = Modifier.fillMaxWidth().height(112.dp),
                        )
                    }
                    Text(
                        if (loaded) "还没有归档的报告：每轮成功的分析会自动存一份。" else "正在读取本机报告归档…",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        if (entries.size >= ReportArchive.WarningThreshold) {
            item {
                NoteBanner(
                    "报告历史已有 ${entries.size} 份。达到 ${ReportArchive.WarningThreshold} 份只提醒，不自动删除；" +
                        "需要时可按单条删除或清空。",
                )
            }
        }
        items(entries, key = { it.id }) { entry ->
            TintedCard(tone = SectionTone.OUTPUT, elevation = 1.dp) {
                Column(Modifier.padding(16.dp)) {
                    if (selection.selecting) {
                        SelectableReportRow(entry, selection.selected.contains(entry.id)) { onToggleSelected(entry.id) }
                    } else {
                        ReportRow(
                            entry = entry,
                            loaded = loaded,
                            state = ReportRowState(
                                previewing = state.previewId == entry.id,
                                raw = state.raw,
                                copied = state.copiedId == entry.id,
                                pendingDelete = state.pendingDeleteId == entry.id,
                            ),
                            actions = ReportRowActions(
                                onTogglePreview = { actions.onTogglePreview(entry.id) },
                                onToggleRaw = actions.onToggleRaw,
                                onCopy = { actions.onCopy(entry) },
                                onShare = { actions.onShare(entry) },
                                onExport = { actions.onExport(entry) },
                                onAskDelete = { actions.onAskDelete(entry.id) },
                                onConfirmDelete = { actions.onConfirmDelete(entry.id) },
                                onCancelDelete = actions.onCancelDelete,
                            ),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ClearReportsNotice(loaded: Boolean, entries: List<ArchivedReport>) {
    /* 代价要在**按下去之前**看得见：份数 + 最近一份的时刻 + 不可恢复，一句里三件都齐
     * （D7 `T-UI-DESTRUCTIVE-1`；话术住在纯层 `DestructiveWording`，JVM 单测问得到它）。
     * 清单还没从磁盘读回来时传 null ⇒ 那句会写"份数没读到"，不写"0 份"。 */
    Text(
        DestructiveWording.clearReports(
            if (loaded) entries.size else null,
            if (loaded) entries.maxByOrNull { it.savedAt }?.savedLabel else null,
        ),
    )
}

@Composable
private fun ClearReportsButton(
    confirming: Boolean,
    count: Int?,
    hasEntries: Boolean,
    onAsk: () -> Unit,
    onConfirm: () -> Unit,
) {
    if (confirming) {
        TextButton(onClick = onConfirm) { Text("确认清空") }
    } else if (hasEntries) {
        TextButton(onClick = onAsk) {
            /* 份数写在按钮上：确认框已经是"按下去之后"了，而 ① 要的是按下去之前。 */
            Text(
                DestructiveWording.clearReportsButton(count),
                color = MaterialTheme.colorScheme.error,
            )
        }
    }
}

/**
 * 会话历史（D5-T-200 UI 接线）：列出引擎侧的会话摘要，支持删除、重命名、归档。
 *
 * 与报告历史对话框并列：报告是「这轮分析的产出」，会话是「这段交互的上下文」。
 * 列表按 updatedAt 降序（最近交互过的排在最前）；归档的会话用半透明标识区分。
 */
/** 一条会话行（S5：从 101 行对话框体内搬出；待确认态与"整排动作让位"都随件）。 */
private data class SessionRowActions(
    val onOpen: (SessionSummary) -> Unit,
    val onRename: (SessionSummary) -> Unit,
    val onArchive: (String, Boolean) -> Unit,
    val onAskDelete: (String) -> Unit,
    val onConfirmDelete: (SessionSummary) -> Unit,
    val onCancelDelete: () -> Unit,
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SessionRow(session: SessionSummary, datasetName: String?, pendingDelete: Boolean, actions: SessionRowActions) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                    modifier = Modifier.padding(vertical = 2.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { actions.onOpen(session) },
                    ) {
                        Text(
                            session.title.ifBlank { "会话 ${session.id.take(8)}" },
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (session.archived) {
                            TagChip(text = "已归档", tone = Tone.NEUTRAL)
                        }
                    }
                    Text(
                        /* R7：先说用户关心的（几条消息、什么时候），技术 id 让到行尾。
                         * 原来两个长 id 排在前面，maxLines=1 把消息数与时间整个挤掉。
                         * id 仍逐字留在节点文本里（可查、判据也咬得住），只是视觉上让位。 */
                        "${session.messageCount} 条消息 · ${session.updatedLabel} · ${datasetName ?: session.datasetId}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    /* 待确认态整排动作让位（与报告历史同一口径）：第六颗按钮会把这一排
                     * 挤到「确认删除」竖排被切、取消整个出屏。确认块也在**这一条之内**，
                     * 原先它落在 Column 外面，读起来像是属于下一条会话。 */
                    if (pendingDelete) {
                        Text(
                            DestructiveWording.deleteSession(session.title, session.id),
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            TextButton(onClick = { actions.onConfirmDelete(session) }) {
                                Text("确认删除", color = MaterialTheme.colorScheme.error)
                            }
                            TextButton(onClick = actions.onCancelDelete) { Text("取消") }
                        }
                    } else {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            TextButton(onClick = { actions.onOpen(session) }) { Text("打开") }
                            CardActionsMenu(
                                label = "${session.title.ifBlank { session.id }}的更多动作",
                                actions = listOf(
                                    CardAction("重命名", AppIcons.Edit, onClick = { actions.onRename(session) }),
                                    CardAction(
                                        text = if (session.archived) "取消归档" else "归档",
                                        icon = AppIcons.Archive,
                                        onClick = { actions.onArchive(session.id, !session.archived) },
                                    ),
                                    CardAction(
                                        text = "删除",
                                        icon = AppIcons.Delete,
                                        onClick = { actions.onAskDelete(session.id) },
                                        danger = true,
                                    ),
                                ),
                            )
                        }
                    }
                }
            
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SessionsScreen(
    sessions: List<SessionSummary>,
    loaded: Boolean,
    error: String?,
    actions: SessionHistoryActions,
    datasetNames: Map<String, String> = emptyMap(),
) {
    val visibleSessions = sessions.filter { it.visible }
    val onDelete = actions.onDelete
    val onRename = actions.onRename
    val onArchive = actions.onArchive
    val onRefresh = actions.onRefresh
    val onOpen = actions.onOpen
    val onDismiss = actions.onDismiss
    var renameTarget by remember { mutableStateOf<SessionSummary?>(null) }
    var confirmDeleteId by remember { mutableStateOf<String?>(null) }
    /* P6.9：页内搜索 + 批量选择（勾选后一次删；确认句点名条数）。 */
    var query by remember { mutableStateOf("") }
    var selecting by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf(setOf<String>()) }
    var confirmBatch by remember { mutableStateOf(false) }
    /* P6.4：会话历史也是独立页面；「重命名」只叠一层输入框（页面 + 单层对话框，不再嵌套两层清单弹窗）。 */
    Column(
        Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ReportsHeader(
            count = visibleSessions.size,
            canSelect = visibleSessions.isNotEmpty(),
            selecting = selecting,
            onToggleSelect = {
                selecting = !selecting
                selected = emptySet()
                confirmBatch = false
            },
            title = "会话历史",
            unit = "条",
        )
        SearchField(value = query, onValueChange = { query = it }, placeholder = "搜索会话标题或编号")
        val shown = filterSessions(visibleSessions, query)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
                if (!loaded) {
                    Text(
                        "正在读取本机会话…",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else if (shown.isEmpty()) {
                    Column(
                        Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (visibleSessions.isEmpty()) {
                            DoodleIllustration(
                                doodle = AppDoodle.Coffee,
                                modifier = Modifier.fillMaxWidth().height(100.dp),
                            )
                        }
                        Text(
                            if (visibleSessions.isEmpty()) "还没有可显示的会话：完成一次分析后，这里会保留报告与追问记录。" else "没有匹配的会话。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                error?.let { NoteBanner(it) }
                val rowActions = SessionRowActions(
                    onOpen = onOpen,
                    onRename = { renameTarget = it },
                    onArchive = onArchive,
                    onAskDelete = { confirmDeleteId = it },
                    onConfirmDelete = { session ->
                        onDelete(session.id)
                        confirmDeleteId = null
                    },
                    onCancelDelete = { confirmDeleteId = null },
                )
                for (session in shown) {
                    TintedCard(tone = SectionTone.OUTPUT, elevation = 1.dp) {
                        Column(Modifier.padding(16.dp)) {
                            if (selecting) {
                                SelectableSessionRow(session, selected.contains(session.id)) {
                                    selected = if (session.id in selected) selected - session.id else selected + session.id
                                }
                            } else {
                                SessionRow(session, datasetNames[session.datasetId], confirmDeleteId == session.id, rowActions)
                            }
                        }
                    }
                }
        }
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onRefresh) { Text("刷新") }
            androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
            if (selecting) {
                TextButton(onClick = { confirmBatch = true }, enabled = selected.isNotEmpty()) {
                    Text("删除所选（${selected.size}）", color = MaterialTheme.colorScheme.error)
                }
            }
            TextButton(onClick = onDismiss) { Text("关闭") }
        }
    }
    val target = renameTarget
    if (target != null) {
        SessionRenameDialog(
            currentTitle = target.title,
            onConfirm = { newTitle ->
                onRename(target.id, newTitle)
                renameTarget = null
            },
            onDismiss = { renameTarget = null },
        )
    }
    /* P6.9：批量删除也先点名条数与不可恢复，再按第二下。 */
    if (confirmBatch && target == null) {
        SessionsBatchDeleteDialog(
            count = selected.size,
            onConfirm = {
                val ids = selected
                confirmBatch = false
                selecting = false
                selected = emptySet()
                ids.forEach { id -> onDelete(id) }
            },
            onDismiss = { confirmBatch = false },
        )
    }
}

@Composable
private fun SessionsBatchDeleteDialog(count: Int, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("删除所选 ${count} 条会话？") },
        text = { Text("这些会话会从本机记录里一起删除，删了不可恢复；已归档的报告不受影响。") },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text("确认删除", color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}

@Composable
private fun SelectableSessionRow(session: SessionSummary, checked: Boolean, onToggle: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onToggle), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked = checked, onCheckedChange = { onToggle() })
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(session.title.ifBlank { "会话 ${session.id.take(8)}" }, style = MaterialTheme.typography.titleSmall)
            Text(
                session.updatedLabel,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** 重命名会话的输入对话框。 */
@Composable
internal fun SessionRenameDialog(
    currentTitle: String,
    onConfirm: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var text by remember { mutableStateOf(currentTitle) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("重命名会话") },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                label = { Text("标题") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
        },
        confirmButton = {
            TextButton(
                onClick = { if (text.isNotBlank()) onConfirm(text.trim()) },
                enabled = text.isNotBlank() && text.trim() != currentTitle,
            ) { Text("确认") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消") }
        },
    )
}

