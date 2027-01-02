package zcx.datainsight.ui.screens

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.ui.LocalAppWindowSize
import zcx.datainsight.AppUiState
import zcx.datainsight.cap.device.CameraCaptureActivity
import zcx.datainsight.cap.device.StandardChannel
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.DatasetContentKind
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.DestructiveWording
import zcx.datainsight.platform.dataset.DatasetMetricsWording
import zcx.datainsight.platform.DeviceCap
import zcx.datainsight.platform.DeviceCapWording
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.StorageRows
import zcx.datainsight.platform.formatCharValue
import zcx.datainsight.ui.AppTheme
import zcx.datainsight.ui.CardAction
import zcx.datainsight.ui.CardActionsMenu
import zcx.datainsight.ui.EmptyState
import zcx.datainsight.ui.ErrorBanner
import zcx.datainsight.ui.FormatPickerDialog
import zcx.datainsight.ui.MonoText
import zcx.datainsight.ui.NoteBanner
import zcx.datainsight.ui.SearchField
import zcx.datainsight.ui.SectionCard
import zcx.datainsight.ui.SectionTone
import zcx.datainsight.ui.SectionUi
import zcx.datainsight.ui.StatusPill
import zcx.datainsight.ui.TagChip
import zcx.datainsight.ui.Tone

@Composable
internal fun dsChildPages(state: AppUiState, actions: DatasetsActions, ui: DsUi): Boolean {
        val chatDataset = ui.chatTargetState.value?.let { id -> state.datasets.firstOrNull { it.datasetId == id } }
        /* T1b：正文记录先分流到阅读页（表格记录仍走下面的聊天）。 */
        val textDataset = ui.textTargetState.value?.let { id -> state.datasets.firstOrNull { it.datasetId == id } }
        if (textDataset != null) {
            TextRecordScreen(
                ui = TextRecordUi(
                    view = state.textRecord,
                    loading = state.textRecordLoading,
                    error = state.textRecordError,
                    summaryKind = state.textSummaryKind,
                    summaryRunning = state.textSummaryRunning,
                    summaryStage = state.textSummaryStage,
                    summaryReport = state.textSummaryReport,
                    summaryError = state.textSummaryError,
                    chapterReview = state.textChapterReview,
                    followupRunning = state.textFollowupRunning,
                    followupError = state.textFollowupError,
                    followupTurns = state.textFollowupTurns,
                ),
                onBack = { ui.textTargetState.value = null; actions.onCloseTextRecord() },
                onExport = actions.onExportTextRecord,
                onShareText = actions.onShareText,
                sanitizeText = { title, markdown ->
                    actions.sanitizeOutgoing(title, markdown, zcx.datainsight.platform.export.SanitizedSource.TEXT_RECORD)
                },
                onSelectSummaryKind = actions.onSetTextSummaryKind,
                onRunSummary = { actions.onRunTextSummary(textDataset.datasetId) },
                onStopSummary = actions.onStopTextSummary,
                onRunFollowup = { question -> actions.onRunTextFollowup(textDataset.datasetId, question) },
                onStopFollowup = actions.onStopTextFollowup,
                /* T3-b：混合记录的统一分析入口——关正文页、进这条记录的聊天。 */
                onOpenTableAnalysis = {
                    ui.textTargetState.value = null
                    actions.onHandToAgent(textDataset.datasetId)
                    ui.chatTargetState.value = textDataset.datasetId
                    ui.chatSessionIdState.value = null
                },
            )
        return true
        }
        if (chatDataset != null) {
            LaunchedEffect(chatDataset.datasetId) { actions.onRefreshModels() }
            val chatActions = ChatActions(
                onBack = { ui.chatTargetState.value = null; ui.chatSessionIdState.value = null },
                onSelectDataset = actions.onSelectDataset,
                onSelectAnalysisOption = actions.onSelectAnalysisOption,
                onSelectReportEngine = actions.onSelectReportEngine,
                onGoalChange = actions.onGoalChange,
                onRun = actions.onRunAgent,
                onStop = actions.onStopAgent,
                onAsk = actions.onAskFollowup,
                onSelectModel = actions.onSelectModel,
                onOpenSettings = actions.onOpenSettings,
                onExportReport = actions.onExportReport,
                onShareText = actions.onShareText,
                sanitizeReport = { title, markdown ->
                    actions.sanitizeOutgoing(title, markdown, zcx.datainsight.platform.export.SanitizedSource.REPORT)
                },
            )
            val session = ChatSession(sessionId = ui.chatSessionIdState.value, restored = state.restoredSession)
            if (wideChatEnabled(LocalAppWindowSize.current.widthDp)) {
                ChatWideLayout(
                    state = state,
                    dataset = chatDataset,
                    session = session,
                    actions = chatActions,
                    onSwitchDataset = { id ->
                        actions.onSelectDataset(id)
                        ui.chatTargetState.value = id
                        ui.chatSessionIdState.value = null
                    },
                )
            } else {
                ChatScreen(
                    state = state,
                    dataset = chatDataset,
                    session = session,
                    actions = chatActions,
                )
            }
        return true
        }
        return false
}

@Composable
internal fun DsDialogs(state: AppUiState, actions: DatasetsActions, ui: DsUi) {
        val exportingTarget = ui.exportTargetState.value
        if (exportingTarget != null) {
            FormatPickerDialog(
                title = "导出「${exportingTarget.name.ifBlank { exportingTarget.datasetId }}」",
                formats = ExportFormat.dataset,
                onPick = { format ->
                    ui.exportTargetState.value = null
                    actions.onExport(exportingTarget.datasetId, format)
                },
                onDismiss = { ui.exportTargetState.value = null },
            )
        }

        val deleting = ui.deleteTargetState.value
        if (deleting != null) {
            AlertDialog(
                onDismissRequest = { ui.deleteTargetState.value = null },
                title = { Text("删除这份数据集？") },
                text = {
                    /* 这一句是走查里唯一已经合格的破坏性确认形状（名字 + id + 同步后果 + 唯一恢复途径），
                     * 批 CC 把它**原样收进纯层表**当标杆，另外两处（报告清空 / 会话删除）向它对齐；
                     * 留在界面里就等于允许别处再写一套（`DestructiveWording`）。 */
                    Text(DestructiveWording.deleteDataset(deleting.name, deleting.datasetId))
                },
                confirmButton = {
                    TextButton(
                        onClick = {
                            ui.deleteTargetState.value = null
                            actions.onDelete(deleting.datasetId)
                        },
                    ) {
                        /* 破坏性确认用错误色：与「取消」同色的确认按钮在真机上分不出谁危险
                         * （报告清空 / 会话删除两处早已是 error 色，这里是最后一处漏网的）。 */
                        Text("确认删除", color = MaterialTheme.colorScheme.error)
                    }
                },
                dismissButton = { TextButton(onClick = { ui.deleteTargetState.value = null }) { Text("取消") } },
            )
        }

        val clearing = ui.clearTargetState.value
        if (clearing != null) {
            val problem = state.dataProblems.firstOrNull { it.file == clearing }
            AlertDialog(
                onDismissRequest = { ui.clearTargetState.value = null },
                title = { Text("清掉这一件读不出的记录？") },
                text = { Text(DestructiveWording.clearProblemRecord(problem?.file, problem?.reason)) },
                confirmButton = {
                    TextButton(
                        onClick = {
                            ui.clearTargetState.value = null
                            actions.onDeleteProblem(clearing)
                        },
                    ) { Text("确认清掉", color = MaterialTheme.colorScheme.error) }
                },
                dismissButton = { TextButton(onClick = { ui.clearTargetState.value = null }) { Text("取消") } },
            )
        }

        /* 识别结果的可编辑预览：这一层是**闸门**，不是装饰——没点确认，数据集里不会多出任何东西
         * （D3-D-056 第 4 条）。未确认的格在对话框里有底色，右下角实时报还剩几格没管。 */
        state.ocrPreview?.let { preview ->
            OcrPreviewDialog(
                preview = preview,
                actions = OcrPreviewActions(
                    onCell = actions.ocr.onCell,
                    onHeader = actions.ocr.onHeader,
                    onAddRow = actions.ocr.onAddRow,
                    onRemoveRow = actions.ocr.onRemoveRow,
                    onConfirm = actions.ocr.onConfirm,
                    onDismiss = actions.ocr.onDismiss,
                ),
            )
        }
}

@Composable
internal fun DsEntryDialogs(actions: DatasetsActions, ui: DsUi) {
        /* P6.9：数据集批量删除——先点名份数与不可恢复，再按第二下。 */
        if (ui.batchDeleteConfirmState.value) {
            val ids = ui.selectedDatasetIds.value
            AlertDialog(
                onDismissRequest = { ui.batchDeleteConfirmState.value = false },
                title = { Text("删除所选 ${ids.size} 份数据？") },
                text = { Text("这些数据会从本机沙箱与清单里一起删除，删了不可恢复；出过的报告不会被顺带删掉。") },
                confirmButton = {
                    TextButton(
                        onClick = {
                            ui.batchDeleteConfirmState.value = false
                            ui.batchSelectState.value = false
                            ui.selectedDatasetIds.value = emptySet()
                            ids.forEach { id -> actions.onDelete(id) }
                        },
                    ) { Text("确认删除", color = MaterialTheme.colorScheme.error) }
                },
                dismissButton = {
                    TextButton(onClick = { ui.batchDeleteConfirmState.value = false }) { Text("取消") }
                },
            )
        }
    if (ui.importOpenState.value) {
        ImportDialog(
            onDismiss = { ui.importOpenState.value = false },
            onImport = { name, csv ->
                ui.importOpenState.value = false
                actions.onImport(name, csv)
            },
            onClipboard = {
                val r = StandardChannel.readClipboard(ui.context, focused = true)
                ui.clipboardNoticeState.value = DeviceCapWording.Clipboard.receipt(r)
                if (r is DeviceCap.Receipt.Value) actions.onImport("剪贴板", r.text)
            },
            onCamera = { ui.cameraPicker.launch(Intent(ui.context, CameraCaptureActivity::class.java)) },
        )
    }
}

internal fun LazyListScope.dsHead1(state: AppUiState, actions: DatasetsActions, ui: DsUi, compactHeight: Boolean) {
    /* P6.9：批量选择开关（有数据时才给；取消时清空勾选与确认态）。 */
    if (state.datasets.isNotEmpty()) {
        item(key = "batch-toggle") {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = {
                    ui.batchSelectState.value = !ui.batchSelectState.value
                    ui.selectedDatasetIds.value = emptySet()
                    ui.batchDeleteConfirmState.value = false
                }) { Text(if (ui.batchSelectState.value) "取消批量" else "批量选择") }
            }
        }
    }
    val visibleSessionCount = state.sessionCache.count { it.visible }
    /* 批 U2：两枚历史入口并排成一行紧凑按钮（原来上下两颗全宽，占掉首屏 ~100dp）。 */
    if (compactHeight) {
        /* 横屏：历史入口 + 搜索同一行（竖屏仍分开——搜索框要整个宽度才放得下提示语）。 */
        item(key = "top-compact") {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                HistoryEntryButtons(
                    reportCount = state.reportHistory.size,
                    sessionCount = visibleSessionCount,
                    onOpen = { reports ->
                        if (reports) actions.onOpenReports() else actions.onOpenSessions()
                    },
                    modifier = Modifier.weight(1.4f),
                    height = 48.dp,
                )
                SearchField(
                    value = ui.queryState.value,
                    onValueChange = { ui.queryState.value = it },
                    placeholder = "搜索数据集 / 报告 / 会话",
                    modifier = Modifier.weight(1.6f),
                )
            }
        }
    } else {
        if (state.reportHistory.isNotEmpty() || visibleSessionCount > 0) {
            item(key = "history-entries") {
                HistoryEntryButtons(
                    reportCount = state.reportHistory.size,
                    sessionCount = visibleSessionCount,
                    onOpen = { reports ->
                        if (reports) actions.onOpenReports() else actions.onOpenSessions()
                    },
                    modifier = Modifier.fillMaxWidth(),
                    height = 48.dp,
                )
            }
        }
    }
    if (ui.sessionNoticeState.value.isNotBlank()) {
        item(key = "session-notice") {
            NoteBanner(ui.sessionNoticeState.value)
        }
    }
    if (!compactHeight && (state.datasets.isNotEmpty() || state.datasetQuery.isNotBlank())) {
        /* 一份数据都没有且没在搜索时不给筛选框：它筛的是空清单，留着只是把空态那颗一键 CTA 往下顶。
         * 搜索无结果时也要留着（查询非空时仍要能看见/清空输入）。 */
        item {
            SearchField(
                value = ui.queryState.value,
                onValueChange = { ui.queryState.value = it },
                placeholder = "搜索数据集 / 报告 / 会话",
            )
        }
    }
    /* 空态优先（T-EMPTY-CTA-FOLD-1）：新用户第一屏就该看见「本机还没有数据集」与那颗一键 CTA。
     * 原来它排在导入入口那一整块之后，而那块有两颗 Button + 三颗 TextButton + 一排语言选择 +
     * 两行说明，在这个视口上把 CTA 顶到折叠线以下（LazyColumn 不组视口外的项 ⇒ 无障碍树里根本没有它）。
     * 判据 D-108 断的是「第一屏就点得到」，滚动不救它 ⇒ 改的是顺序，不是高度，也不放宽判据。 */
}


/** 搜索无结果：告诉用户是「没匹配上」而不是库空了，并给一键清空搜索的出路。 */
@Composable
private fun DsNoMatchEmpty(query: String, onClear: () -> Unit) {
    EmptyState(
        icon = AppIcons.ViewList,
        title = "没有匹配「$query」的数据集",
        hint = "换个关键词，或清空搜索查看本机全部材料。",
        action = { OutlinedButton(onClick = onClear) { Text("清空搜索") } },
    )
}

internal fun LazyListScope.dsHead2(state: AppUiState, actions: DatasetsActions, ui: DsUi) {
    val datasetsError = state.datasetsError
    val searching = state.datasetQuery.trim().isNotEmpty()
    when {
        /* 只有首轮回填前（列表还是空）才铺整块加载空态；已有列表时搜索防抖触发的重读不再闪这张大卡。 */
        state.datasetsLoading && state.datasets.isEmpty() -> item(key = "datasets-loading") {
            EmptyState(
                icon = AppIcons.ViewList,
                title = "正在读取本机数据集…",
                hint = "清单从应用私有目录读取；读完才会区分「一份也没有」和「暂时读不出」。",
                action = null,
            )
        }
        datasetsError != null -> item(key = "datasets-error") {
            EmptyState(
                icon = AppIcons.Warning,
                title = "数据集清单暂时读不出",
                hint = datasetsError,
                illustration = zcx.datainsight.ui.AppDoodle.Clumsy,
                action = {
                    OutlinedButton(onClick = { actions.onSearch(state.datasetQuery) }) {
                        Text("重试读取")
                    }
                },
            )
        }
        state.datasets.isEmpty() && searching -> item(key = "datasets-no-match") {
            DsNoMatchEmpty(
                query = state.datasetQuery.trim(),
                onClear = {
                    ui.queryState.value = ""
                    actions.onSearch("")
                },
            )
        }
        state.datasets.isEmpty() -> item {
            /* 空态给一条**能立刻跑通**的路（P1-3）：样例有指标、维度、时间列，
             * 「导入并分析」一键把导入 + 选数据 + 跑分析串完，直接落到报告上；
             * 只想先看看数据的人走下面那条「只导入」。 */
            EmptyState(
                icon = AppIcons.ViewList,
                title = "本机还没有数据集",
                hint = "从文件导入 PDF、Word、Excel、PowerPoint、TXT、CSV、JSON、ODS、HTML 或 Markdown，" +
                    "也可以直接粘贴数据或文字；纯数据、纯文字与混合内容都会统一进入报告生成。" +
                    "也可以用样例数据一键跑出第一份分析报告。",
                illustration = zcx.datainsight.ui.AppDoodle.Unboxing,
                action = {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Button(
                            onClick = actions.onSampleAnalyze,
                            enabled = !state.sampleImporting,
                            modifier = Modifier.fillMaxWidth(),
                            shape = MaterialTheme.shapes.medium,
                        ) {
                            Icon(AppIcons.SmartToy, contentDescription = null, modifier = Modifier.padding(end = 6.dp))
                            Text(if (state.sampleImporting) "正在导入样例并分析…" else "导入样例并立即分析")
                        }
                    }
                },
            )
        }
    }
    dsDataProblems(state, ui)
}

/* 读不出的记录要**摊在界面上并给得出路**（D7 `T-SANDBOX-ORPHAN-DEADEND-1` ①形）：
 * 这类记录不进清单，于是数据集页写「本机还没有数据集」；而导入那句说的是"拒绝自动淘汰"，
 * 用户撞上的现象是"库从此导不进去，应用一个字不说为什么"。
 * 位置排在空态那块**之后**：D-108 钉的是「第一屏点得到一键 CTA」，这张卡不许把它顶下折叠线。 */
private fun LazyListScope.dsDataProblems(state: AppUiState, ui: DsUi) {
    if (state.dataProblems.isNotEmpty()) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                NoteBanner("有 ${state.dataProblems.size} 件记录读不出或不安全：它们不算在上面的清单里，" +
                    "而只要它们在场，新的导入会被拒绝（原件一件未动）。")
                state.dataProblems.forEach { problem ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            "${problem.file}：${problem.reason}",
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.weight(1f),
                        )
                        TextButton(onClick = { ui.clearTargetState.value = problem.file }) {
                            Text("清掉这一件")
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun DsImportBlock(state: AppUiState, ui: DsUi, compactHeight: Boolean) {
Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    if (compactHeight) {
        /* 横屏：表格导入与正文入口并成一行（文案一字不改；两颗都仍是一按直达）。 */
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ImportTableButton(
                importing = state.fileImporting,
                onClick = ui.pickAnyFile,
                modifier = Modifier.weight(1f).height(44.dp),
            )
            PasteEntryButton(
                onClick = { ui.importOpenState.value = true },
                modifier = Modifier.weight(1.2f),
            )
        }
    } else {
        /* 竖屏也并成一行：导入与粘贴是同一层的两个入口，省出一整行还给首屏记录卡。 */
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ImportTableButton(
                importing = state.fileImporting,
                onClick = ui.pickAnyFile,
                modifier = Modifier.weight(1f).heightIn(min = 48.dp),
            )
            PasteEntryButton(onClick = { ui.importOpenState.value = true },
                modifier = Modifier.weight(1f).heightIn(min = 48.dp))
        }
    }
    if (ui.clipboardNoticeState.value.isNotBlank()) {
        Text(ui.clipboardNoticeState.value, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    DsOcrBlock(state = state, ui = ui)
}
}

@Composable
internal fun DsDataOverview(state: AppUiState) {
    val datasets = state.datasets
    val tables = DatasetMetricsWording.effectiveTableTotal(datasets)
    val images = datasets.sumOf { it.imageCount }
    val proseChars = datasets.sumOf { it.proseChars }
    val searching = state.datasetQuery.trim().isNotEmpty()
    SectionCard(
        SectionUi(
            title = "本机数据概况",
            tone = SectionTone.DATA,
            subtitle = if (searching) "当前搜索匹配 ${datasets.size} 份；清空搜索可看全量" else "按内容形态分别统计；三种形态都参与分析",
            trailing = {
                StatusPill(
                    text = if (searching) "匹配 ${datasets.size} 份" else "${datasets.size} 份材料",
                    tone = Tone.INFO,
                )
            },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DsMetric("表格张数", "$tables", Modifier.weight(1f))
                DsMetric("图片张数", "$images", Modifier.weight(1f))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DsMetric("正文/OCR 字", formatCharValue(proseChars), Modifier.weight(1f))
                DsMetric("异常记录", "${state.dataProblems.size}", Modifier.weight(1f))
            }
            Text(
                StorageRows.collapsedHint(state.sandboxUsed, state.sandboxCapacity, state.dataProblems.size),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** 紧凑读数行：标签在左、数值在右；把原来的 2×2 大瓦片压成两行，给记录清单让出首屏。 */
@Composable
private fun DsMetric(label: String, value: String, modifier: Modifier = Modifier) {
    Row(
        modifier
            .clip(MaterialTheme.shapes.small)
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            value,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DsContentFilter(selected: DatasetContentKind?, onSelect: (DatasetContentKind?) -> Unit) {
    val options = listOf<Pair<DatasetContentKind?, String>>(
        null to "全部",
        DatasetContentKind.TABLE to "表格",
        DatasetContentKind.PROSE to "正文",
        DatasetContentKind.MIXED to "混合材料",
    )
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        options.forEach { (kind, label) ->
            FilterChip(
                selected = selected == kind,
                onClick = { onSelect(kind) },
                label = { Text(label) },
            )
        }
    }
}

internal fun LazyListScope.dsList1(state: AppUiState, compactHeight: Boolean) {
if (!compactHeight) {
    item {
        Text(
            if (state.datasetQuery.isNotBlank()) "匹配 ${state.datasets.size} 份 · 仅保存在本机"
            else "共 ${state.datasets.size} 份 · 落在本机应用私有目录，换机不会跟着走",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
}

internal fun LazyListScope.dsList2(state: AppUiState) {
val migrationNote = state.datasetMigrationNote
if (migrationNote != null) {
    item(key = "migration-note") {
        NoteBanner(migrationNote)
    }
}
}

internal fun LazyListScope.dsList3(state: AppUiState, actions: DatasetsActions) {
if (state.runError != null) {
    item(key = "run-error") {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            ErrorBanner(message = "上一次执行失败：${state.runError}")
            TextButton(onClick = actions.onDismissRunError) { Text("知道了") }
        }
    }
}
}

internal fun LazyListScope.dsList4(state: AppUiState, actions: DatasetsActions, ui: DsUi) {
val kind = ui.contentFilterState.value
val shown = state.datasets.filter { kind == null || it.contentKind == kind }
items(shown, key = { it.datasetId }) { dataset ->
    DatasetCard(
        dataset = dataset,
        exporting = state.exporting,
        onHandToAgent = {
            /* 所有材料统一进报告聊天页：纯表格、纯正文与混合内容都由同一报告链消费。 */
            actions.onHandToAgent(dataset.datasetId)
            ui.chatTargetState.value = dataset.datasetId
            ui.chatSessionIdState.value = null
        },
        onExport = { ui.exportTargetState.value = dataset },
        onDelete = { ui.deleteTargetState.value = dataset },
        onReimport = { asProse -> actions.onReimport(dataset.datasetId, asProse) },
        reportCount = state.reportHistory.count { it.belongsTo(dataset.datasetId) },
        onViewReports = {
            actions.onHandToAgent(dataset.datasetId)
            ui.chatTargetState.value = dataset.datasetId
            ui.chatSessionIdState.value = null
        },
        onOpenTextRecord = {
            actions.onOpenTextRecord(dataset.datasetId)
            ui.textTargetState.value = dataset.datasetId
        },
        selecting = ui.batchSelectState.value,
        selected = dataset.datasetId in ui.selectedDatasetIds.value,
        onToggleSelected = {
            ui.selectedDatasetIds.value =
                if (dataset.datasetId in ui.selectedDatasetIds.value) ui.selectedDatasetIds.value - dataset.datasetId
                else ui.selectedDatasetIds.value + dataset.datasetId
        },
    )
}
}

private fun LazyListScope.dsBatchBar(ui: DsUi) {
    if (ui.batchSelectState.value && ui.selectedDatasetIds.value.isNotEmpty()) {
        item(key = "batch-delete") {
            TextButton(
                onClick = { ui.batchDeleteConfirmState.value = true },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("删除所选（${ui.selectedDatasetIds.value.size}）", color = MaterialTheme.colorScheme.error) }
        }
    }
}

/** P6.9：搜索框同时覆盖报告与会话——命中只给标题级入口，点一下去各自页面看全量。 */
private fun LazyListScope.dsSearchHits(state: AppUiState, actions: DatasetsActions) {
    val q = state.datasetQuery.trim()
    if (q.isBlank()) return
    val reportHits = state.reportHistory.filter {
        it.title.contains(q, ignoreCase = true) || it.subtitle.contains(q, ignoreCase = true)
    }
    val sessionHits = state.sessionCache.filter { it.visible }.filter {
        it.title.contains(q, ignoreCase = true) || it.id.contains(q, ignoreCase = true) ||
            it.datasetId.contains(q, ignoreCase = true)
    }
    if (reportHits.isEmpty() && sessionHits.isEmpty()) return
    item(key = "global-search-hits") {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (reportHits.isNotEmpty()) {
                Text(
                    "报告历史（匹配 ${reportHits.size} 份）",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                reportHits.take(3).forEach { hit ->
                    TextButton(onClick = actions.onOpenReports) { Text(hit.title, maxLines = 1) }
                }
            }
            if (sessionHits.isNotEmpty()) {
                Text(
                    "会话历史（匹配 ${sessionHits.size} 条）",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                sessionHits.take(3).forEach { hit ->
                    TextButton(onClick = actions.onOpenSessions) {
                        Text(hit.title.ifBlank { "会话 ${hit.id.take(8)}" }, maxLines = 1)
                    }
                }
            }
        }
    }
}

internal fun LazyListScope.dsTail(state: AppUiState, actions: DatasetsActions, ui: DsUi) {
dsBatchBar(ui)
dsSearchHits(state, actions)
if (state.fileImportNotice.isNotBlank()) {
    item {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            NoteBanner(state.fileImportNotice)
            TextButton(onClick = actions.onDismissFileImportNotice) { Text("知道了") }
        }
    }
}
val importError = state.fileImportError
if (importError != null) {
    item {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            ErrorBanner(message = "文件导入失败：$importError")
            TextButton(onClick = actions.onDismissFileImportNotice) { Text("知道了") }
        }
    }
}
/* 导出失败且没有可保存的文件时，错误只能落在这里（有文件时由导出回执对话框说）。
 * 报告页也有一条同样的横幅；两处读的是同一个 state.exportFileError。 */
val exportError = state.exportFileError
if (exportError != null && state.exportFile == null) {
    item { ErrorBanner(message = "导出失败：$exportError") }
}
}

internal fun LazyListScope.dsBottom(state: AppUiState, actions: DatasetsActions, compactHeight: Boolean) {
if (state.sampleImportError.isNotBlank()) {
    item {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            ErrorBanner(
                message = "样例一键动线没走完：${state.sampleImportError}",
                onRetry = actions.onSampleAnalyze,
            )
            TextButton(onClick = { actions.onDismissSampleImportError() }) { Text("先忽略，稍后手动导入") }
        }
    }
}
/* 横屏：份数那句挪到列表尾（矮屏首屏让给记录），文案与竖屏那份同源。 */
if (compactHeight && state.datasets.isNotEmpty()) {
    item(key = "count-tail") {
        Text(
            if (state.datasetQuery.isNotBlank()) "匹配 ${state.datasets.size} 份 · 仅保存在本机"
            else "共 ${state.datasets.size} 份 · 落在本机应用私有目录，换机不会跟着走",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
}


@Composable
internal fun DsOcrBlock(state: AppUiState, ui: DsUi) {
/* 图片识别（批 N）：识别结果只进预览，用户点确认才成为数据集。
 * 按钮文案把"要先看一眼再确认"说出来——不写"导入图片"，那会让人以为点完就完了。 */
OutlinedButton(
    onClick = { ui.imagePicker.launch(arrayOf("image/*")) },
    enabled = !state.ocrBusy && !state.fileImporting,
    modifier = Modifier.fillMaxWidth(),
    shape = MaterialTheme.shapes.medium,
) {
    Icon(AppIcons.Add, contentDescription = null, modifier = Modifier.padding(end = 6.dp))
    Text(if (state.ocrBusy) "正在识别这张图…" else "图片识别（先预览再导入）")
}
Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
    FilterChip(
        selected = ui.ocrChineseState.value,
        onClick = { ui.ocrChineseState.value = true },
        enabled = !state.ocrBusy,
        modifier = Modifier.heightIn(min = 48.dp),
        label = { Text("中文", style = MaterialTheme.typography.labelSmall) },
    )
    FilterChip(
        selected = !ui.ocrChineseState.value,
        onClick = { ui.ocrChineseState.value = false },
        enabled = !state.ocrBusy,
        modifier = Modifier.heightIn(min = 48.dp),
        label = { Text("英文 / 数字", style = MaterialTheme.typography.labelSmall) },
    )
}
    state.ocrError?.let {
        ErrorBanner(message = "图片识别失败：$it")
    }
    if (state.ocrNotice.isNotBlank()) {
        Text(state.ocrNotice, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
    }
    Text(
        "支持 Excel、CSV、Word、PDF、图片等格式；单文件 ≤25MB。图片可导入为正文、表格或混合材料。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
    )
}
