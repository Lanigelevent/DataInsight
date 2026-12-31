package zcx.datainsight.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import zcx.datainsight.ui.LocalAppWindowSize
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.evidence.ReportEvidenceWording
import zcx.datainsight.platform.AgentAnswer
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.AnalysisOption
import zcx.datainsight.platform.AnalysisOptions
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.dataset.DatasetMetricsWording
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.agent.LocalReportPolicy
import zcx.datainsight.platform.agent.ReportMaterialPolicy
import zcx.datainsight.platform.RestoredSession
import zcx.datainsight.platform.RestoredMessage
import zcx.datainsight.ui.DropdownPicker
import zcx.datainsight.ui.DropdownSpec
import zcx.datainsight.ui.ErrorBanner
import zcx.datainsight.ui.ReportCardExtras
import zcx.datainsight.ui.NoteBanner
import zcx.datainsight.ui.StatusPill
import zcx.datainsight.ui.Tone

/**
 * 聊天式分析窗口（批 UI-CHAT-1 · S2/S3）。
 *
 * 一条记录 = 一份数据 = 一个聊天：进来先看到**设置气泡**（自动呈现，不占一屏表单），
 * 设好点「开始分析」，结果以**结果气泡**落到同一个流里；之后的追问与调整都作为消息继续。
 *
 * 口径：
 * · **发起分析只在这里**（气泡里那颗按钮），概览页只读。
 * · 消息流是**这一轮**的现场：设置 → 分析 → 追问若干轮。跨重启的历史仍在「会话历史」里
 *   （现读 `SessionRepository` 有会话计数但不暴露逐条正文，本批不新造第二套消息存储——
 *   设计件 §4 明写"不新造第三套存储"）。
 * · 追问消息在**本页本地累积**（`remember` 到这份记录上）；换记录即换一条聊天。
 */
/* 聊天里的消息只有两种：一问一答（用户问、助手答）与一条「调整留痕」。
 * 调整（换设定 / 换由谁生成）不静默生效——它在这个窗口里就是一条消息，
 * 用户回看时能数出"这一轮之后我改过什么"（设计件 §3 的 S3 口径）。 */
private sealed interface ChatMsg {
    data class Ask(
        val question: String,
        val answer: String,
        val evidence: zcx.datainsight.platform.evidence.ReportEvidenceSummary? = null,
        /** 会话里落了证据键但读不回：界面说"读不出"，不当作"没有证据"。 */
        val evidenceUnreadable: Boolean = false,
        /** 本回合的「本轮窗」行（T-MODEL-HEADER-SCOPE-2）：台账＋进程内计数两本账现数；旧消息没有。 */
        val usage: String? = null,
        /** 模型原始稿或净化掉的过程内容；默认折叠，不进入回答正文。 */
        val diagnostics: String = "",
    ) : ChatMsg
    data class Note(val text: String) : ChatMsg
}

/** 这一屏的十二件动作（S5-21 收成一件；体内名字改走 `actions.onX`，判据与文案零改）。 */

/** 从会话历史打开时的入参（S5-21 并成一件；会话号为 null 表示从记录卡进来）。 */
data class ChatSession(
    /** 批次C：从会话历史打开时的会话号；从记录卡进来为 null。 */
    val sessionId: String? = null,
    /** 批次C：ViewModel 读回的快照（只读展示；报告正文取归档，不反推 AgentReport）。 */
    val restored: RestoredSession? = null,
)

data class ChatActions(
    val onBack: () -> Unit = {},
    /** 进这条聊天时把"它用的就是这份数据"钉住（幂等）。 */
    val onSelectDataset: (String) -> Unit = {},
    val onSelectAnalysisOption: (String, String) -> Unit = { _, _ -> },
    val onSelectReportEngine: (String) -> Unit = {},
    val onGoalChange: (String) -> Unit = {},
    val onRun: () -> Unit = {},
    val onStop: () -> Unit = {},
    val onAsk: (String) -> Unit = {},
    val onSelectModel: (String) -> Unit = {},
    val onOpenSettings: () -> Unit = {},
    val onExportReport: (AgentReport, ExportFormat) -> Unit = { _, _ -> },
    val onShareText: (String, String) -> Unit = { _, _ -> },
    val sanitizeReport: suspend (String, String) -> zcx.datainsight.platform.export.SanitizedReportDocument =
        { title, markdown ->
            zcx.datainsight.platform.export.ReportSanitizer.sanitize(
                title, markdown, source = zcx.datainsight.platform.export.SanitizedSource.REPORT,
            )
        },
)

/** P6.7：调整留痕的折叠清单与追加口（两件一起走，构造函数不再各自占位）。 */
private class ProcessLog(val lines: List<String>, val add: (String) -> Unit)

/** 列表滚动与项数一起走（贴底/定位读的是同一组数）。 */
private class ChatScroll(
    val listState: androidx.compose.foundation.lazy.LazyListState,
    val itemCount: Int,
)

/** 聊天页的 remembered 状态（S5-22 收成一件；贴底项数在这里算，表达式与旧版逐字相同）。 */
private class ChatView(
    val basics: ChatBasics,
    val processLog: ProcessLog,
    val scroll: ChatScroll,
) {
    val report: AgentReport? get() = basics.report
    val specs: List<AnalysisOption> get() = basics.specs
    val briefLine: String get() = basics.briefLine
    val restoredArchive: ArchivedReport? get() = basics.restoredArchive
    val messages: androidx.compose.runtime.snapshots.SnapshotStateList<ChatMsg> get() = basics.messages
    val settingsOpen: androidx.compose.runtime.MutableState<Boolean> get() = basics.settingsOpen
}
@Composable
fun ChatScreen(
    state: AppUiState,
    dataset: DatasetSummary,
    modifier: Modifier = Modifier,
    actions: ChatActions = ChatActions(),
    session: ChatSession = ChatSession(),
) {
    val sessionId = session.sessionId
    val restored = session.restored
    val view = rememberChatView(state, dataset, sessionId, restored, actions)
    val report = view.report
    val specs = view.specs
    val briefLine = view.briefLine
    val restoredForThis = restored?.takeIf { it.id == sessionId && it.datasetId == dataset.datasetId }
    val restoredArchive = view.restoredArchive
    val messages = view.messages
    val historyReports = remember(state.reportHistory, dataset.datasetId) {
        state.reportHistory.filter { it.belongsTo(dataset.datasetId) }
    }
    val processNotes = view.processLog.lines
    val onProcessNote = view.processLog.add
    val settingsOpen = view.settingsOpen
    /* I-15（2026-12-29）：分析目标输入走本地草稿，不再逐字符写回 AppUiState（每击键全量 copy + 全屏重组）；
     * 停手 250ms 或点「开始分析」时再同步给 ViewModel；外部把目标改掉（切记录/恢复会话）时回填草稿。 */
    val goalDraft = rememberSaveable { mutableStateOf(state.agentGoal) }
    LaunchedEffect(state.agentGoal) {
        if (state.agentGoal != goalDraft.value) goalDraft.value = state.agentGoal
    }
    val listState = view.scroll.listState
    val itemCount = view.scroll.itemCount

    Column(modifier = modifier.fillMaxSize().imePadding()) {
        // 顶栏：返回 + 这条记录的身份
        ChatHeader(
            dataset = dataset,
            agentRunning = state.agentRunning,
            hasReport = hasAnyReport(report, restoredArchive, historyReports),
            onBack = actions.onBack,
            onStop = actions.onStop,
        )
        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            // ① 设置气泡（系统侧）：自动呈现，是这一条聊天的第一步
            chatSettingsItem(
                state = state,
                props = ChatProps(dataset, specs, briefLine, actions, goalDraft),
                settingsOpen = settingsOpen.value,
                onToggle = { settingsOpen.value = !settingsOpen.value },
                onNote = onProcessNote,
            )
            /* P6.7：调整留痕统一收进这一块折叠区，不再一条条冒成聊天气泡。 */
            if (processNotes.isNotEmpty()) {
                item(key = "chat-process-log") {
                    CollapsedReportAuxiliary(processNotes.joinToString("\n"))
                }
            }
            if (historyReports.isNotEmpty()) {
                item(key = "dataset-history") { DatasetReportHistory(historyReports) }
            }

            // ②a str-agent 阶段进度与正文增量分开显示：进度说明在等什么，正文流说明已经写了什么。
            state.agentProgress?.takeIf { state.agentRunning }?.let { progress ->
                item(key = "agent-progress") {
                    AgentProcessBubble(progress)
                }
            }
            // 分析过程只显示阶段，不把模型的思考/推理增量当报告正文展示。
            if (state.agentRunning && state.agentStreamText.isNotBlank()) {
                item(key = "report-stream") {
                    Bubble(mine = false) {
                        Text("正在生成报告正文…", style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
            // ② 结果气泡：用户那次"开始分析" + 报告正文
            chatRunItems(
                report = report,
                specs = specs,
                extras = RunItemExtras(state.reportUsesOldGoal, briefLine, state.egressRedactionHits, actions.sanitizeReport),
                onExport = actions.onExportReport,
                onShareText = actions.onShareText,
            )

            // ②b 批次C：历史会话的报告与阅读说明（报告正文来自归档；不伪造审计字段）
            if (report == null) chatRestoredItems(restoredArchive)
            chatRestoredStateItem(awaiting = sessionId != null && restoredForThis == null,
                loading = state.sessionViewLoading, error = state.sessionViewError)
            /* S1-4：失败与停止不再只藏在展开设置里；三态各自一句话，成功轮不占位。 */
            chatRunNotes(state.runError, state.agentStopped)
            // ③ 消息流：只剩追问（问 + 答）；调整留痕已在上面折叠区
            chatMessageItems(messages.filterIsInstance<ChatMsg.Ask>(), state.followupError)
            if (state.followupRunning) {
                item(key = "streaming") {
                    Bubble(mine = false) {
                        /* 本机模型的增量经 StreamingFollowupClient 落进 followupStreamText；
                         * 这里必须**渲染它**，否则回调白接（原来只摆一句固定的"正在组织回答…"，
                         * 用户在整个 20-40s 生成期间看不到一个字）。 */
                        Text(
                            state.followupStreamText.ifBlank { "正在组织回答…" },
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
            }
            state.agentError?.let { error ->
                item(key = "agent-error") { ErrorBanner("操作失败：$error") }
            }
        }

        state.followupError?.let { error ->
            ErrorBanner(
                message = "追问失败：$error",
                modifier = Modifier.padding(horizontal = 12.dp),
                onRetry = { actions.onAsk(state.followupQuestion) },
            )
        }
        if (report != null) {
            ChatComposer(
                datasetId = dataset.datasetId,
                running = state.followupRunning,
                onStop = actions.onStop,
                onSend = { q ->
                    messages += ChatMsg.Ask(q, "")
                    actions.onAsk(q)
                },
            )
        }
    }
}

/** 设置气泡要读的三件（S5-22：拆件时把 dataset/specs/briefLine 收成一件，参数不越线）。 */
private data class ChatProps(
    val dataset: DatasetSummary,
    val specs: List<AnalysisOption>,
    val briefLine: String,
    val actions: ChatActions,
    val goalDraft: androidx.compose.runtime.MutableState<String>,
)

/** 聊天气泡（批 U1）：身份靠**对齐＋尾角＋填充/描边**三件一起说，不靠文案。
 *  用户侧右对齐、宽度随内容（上限 82% 屏宽）、尾角朝右下；助手侧左对齐、浅底加描边、尾角朝左下。
 *  参考 iMessage/微信的条件圆角谱系与 Ethora「AI 消息必须可识别」那条；色值仍走 Material3 语义角色。 */
@Composable
internal fun Bubble(mine: Boolean, content: @Composable () -> Unit) {
    val screenW = LocalAppWindowSize.current.widthDp.dp
    val shape = RoundedCornerShape(
        topStart = 18.dp,
        topEnd = 18.dp,
        bottomStart = if (mine) 18.dp else 6.dp,
        bottomEnd = if (mine) 6.dp else 18.dp,
    )
    val scheme = MaterialTheme.colorScheme
    val assistantBrush = remember(scheme.primaryContainer, scheme.surfaceVariant) {
        Brush.verticalGradient(listOf(scheme.primaryContainer.copy(alpha = 0.42f), scheme.surfaceVariant))
    }
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
    ) {
        Box(
            Modifier
                .widthIn(max = if (mine) screenW * 0.82f else screenW * 0.96f)
                .shadow(1.dp, shape)
                .then(
                    if (mine) Modifier.background(scheme.primary, shape)
                    else Modifier.background(assistantBrush, shape),
                )
                .then(
                    if (mine) Modifier
                    else Modifier.border(1.dp, scheme.primary.copy(alpha = 0.14f), shape)
                )
                .padding(horizontal = 15.dp, vertical = 11.dp),
        ) {
            CompositionLocalProvider(
                LocalContentColor provides if (mine) scheme.onPrimary else scheme.onSurface,
                content = content,
            )
        }
    }
}

private fun hasAnyReport(report: AgentReport?, restored: ArchivedReport?, history: List<ArchivedReport>): Boolean =
    report != null || restored != null || history.isNotEmpty()

private fun datasetMaterialShape(dataset: DatasetSummary): String = DatasetMetricsWording.shape(dataset)

@Composable
private fun ChatHeader(
    dataset: DatasetSummary,
    agentRunning: Boolean,
    hasReport: Boolean,
    onBack: () -> Unit,
    onStop: () -> Unit,
) {
    Row(
        /* 顶栏隐藏时（Scaffold 的 topBar 组合为空）Scaffold 自己会把状态栏内边距加给内容，
         * 这里再 statusBarsPadding() 就是第二份——真机上聊天页抬头比其它页低约 40dp。 */
        Modifier.fillMaxWidth().padding(start = 4.dp, end = 12.dp, top = 4.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack) {
            Icon(
                AppIcons.ArrowBack,
                contentDescription = "返回分析列表",
                tint = MaterialTheme.colorScheme.primary,
            )
        }
        Column(Modifier.weight(1f)) {
            Text(
                dataset.name.ifBlank { dataset.datasetId },
                style = MaterialTheme.typography.titleMedium,
                maxLines = 2,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            )
            Text(
                /* 批 U5：状态由右侧药丸承担，副标题只留体量（原来"· 已出报告/待设置"与药丸说两遍）。 */
                datasetMaterialShape(dataset),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        StatusPill(
            text = when {
                agentRunning -> "正在分析…"
                hasReport -> "有报告"
                else -> "待开始"
            },
            tone = when {
                agentRunning -> Tone.INFO
                hasReport -> Tone.SUCCESS
                else -> Tone.NEUTRAL
            },
        )
    }

    /* S1-4：运行中始终有可见的停止出口（此前只有展开设置时才看得见）。 */
    if (agentRunning) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "正在分析…",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onStop) { Text("停止") }
        }
    }
}

@Composable
private fun ChatComposer(
    datasetId: String,
    running: Boolean,
    onStop: () -> Unit,
    onSend: (String) -> Unit,
) {
    var draft by remember(datasetId) { mutableStateOf("") }
    val haptics = LocalHapticFeedback.current
    val submit: () -> Unit = {
        val q = draft.trim()
        if (q.isNotEmpty() && !running) {
            draft = ""
            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            onSend(q)
        }
    }
    /* 批 U1：composer 压缩。判据（findFollowupEditor）要求「继续追问」标题、输入框、
     * 按钮**纵向严格有序**，所以三节点保留、只压高度与宽度：标题降为小标签、
     * 输入框 52dp 圆角、发送改右对齐 40dp pill（不再整宽横幅）。 */
    val composerShape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .shadow(4.dp, composerShape)
            .clip(composerShape)
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, composerShape)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            "继续追问",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        OutlinedTextField(
            value = draft,
            onValueChange = { draft = it },
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
            shape = RoundedCornerShape(16.dp),
            placeholder = { Text("接着这份报告问一句…", style = MaterialTheme.typography.bodyMedium) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
            keyboardActions = KeyboardActions(onSend = { submit() }),
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                focusedBorderColor = Color.Transparent,
                unfocusedBorderColor = Color.Transparent,
            ),
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            if (running) {
                OutlinedButton(onClick = onStop, modifier = Modifier.height(40.dp)) { Text("停止") }
            }
            Button(
                onClick = submit,
                enabled = draft.isNotBlank() && !running,
                modifier = Modifier.height(40.dp),
                shape = RoundedCornerShape(20.dp),
                contentPadding = PaddingValues(horizontal = 20.dp, vertical = 0.dp),
            ) {
                Text(
                    if (running) "正在回答…" else "继续追问",
                    style = MaterialTheme.typography.labelLarge,
                )
            }
        }
    }
}


private data class RunItemExtras(
    val usesOldGoal: Boolean,
    val briefLine: String,
    val redactionHits: Int,
    val sanitizeReport: suspend (String, String) -> zcx.datainsight.platform.export.SanitizedReportDocument,
)

private fun LazyListScope.chatRunItems(
    report: AgentReport?,
    specs: List<AnalysisOption>,
    extras: RunItemExtras,
    onExport: (AgentReport, ExportFormat) -> Unit,
    onShareText: (String, String) -> Unit,
) {
    if (report == null) return
    item(key = "run-user") {
        Bubble(mine = true) {
            Text(
                "开始分析　${extras.briefLine.ifBlank { "（设定未声明）" }}".trim(),
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
    item(key = "run-report") {
        /* 批 U1：报告是"卡片消息"，SectionCard 自己就是一层框——
         * 再套 Bubble 等于双层框（真机截图实抓）。这里单层承载。 */
        AgentReportCard(
            report = report,
            options = specs,
            extras = ReportCardExtras(extras.redactionHits, extras.usesOldGoal, onShareText, extras.sanitizeReport),
            onExport = onExport,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

private fun LazyListScope.chatRestoredItems(
    restoredArchive: ArchivedReport?,
) {
    if (restoredArchive == null) return
    item(key = "restored-report") {
        Bubble(mine = false) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(restoredArchive.title, style = MaterialTheme.typography.titleSmall)
                Text(
                    "${restoredArchive.savedLabel} · 历史归档（只读）",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                ReportBody(restoredArchive.markdown)
                CollapsedReportAuxiliary(restoredArchive.auxiliary)
            }
        }
    }
    item(key = "restored-note") {
        Bubble(mine = false) {
            Text(
                "这是从会话历史打开的归档：报告只读。要追问，点上面的「开始分析」重跑这一轮（会开新的一轮）。",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private fun LazyListScope.chatRestoredStateItem(
    awaiting: Boolean,
    loading: Boolean,
    error: String?,
) {
    if (!awaiting) return
    item(key = "restored-state") {
        Bubble(mine = false) {
            Text(
                if (loading) "正在读取这段会话…" else (error ?: "这份会话读不出"),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private fun LazyListScope.chatRunNotes(
    runError: String?,
    stopped: String?,
) {
    if (runError != null) {
        item(key = "run-error") { NoteBanner("上一次执行失败：${runError}") }
    }
    if (stopped != null) {
        item(key = "run-stopped") { NoteBanner(stopped) }
    }
}

private fun LazyListScope.chatMessageItems(
    asks: List<ChatMsg.Ask>,
    failure: String?,
) {
    items(asks.size, key = { "msg-$it" }) { i ->
        val m = asks[i]
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Bubble(mine = true) { Text(m.question, style = MaterialTheme.typography.bodyMedium) }
                if (m.answer.isNotBlank()) {
                    Bubble(mine = false) { Text(m.answer, style = MaterialTheme.typography.bodyMedium) }
                } else if (failure != null && i == asks.lastIndex) {
                    Bubble(mine = false) { Text("这一轮追问未完成", style = MaterialTheme.typography.bodyMedium) }
                }
                CollapsedReportAuxiliary(m.diagnostics)
                m.evidence?.let { evidence ->
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            "数字证据：${ReportEvidenceWording.line(evidence)}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        val reason = ReportEvidenceWording.reason(evidence.reasonCode)
                        if (reason.isNotBlank()) {
                            Text(
                                reason,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
                if (m.evidenceUnreadable) {
                    Text(
                        "数字证据：记录读不出（不当作无证据）",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                /* 本回合窗（T-MODEL-HEADER-SCOPE-2）：台账与进程内计数两本账现数，各行其位。 */
                m.usage?.let { usage ->
                    Text(
                        usage,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
        }
    }
}


@Composable
private fun DatasetReportHistory(entries: List<ArchivedReport>) {
    var expandedId by remember { mutableStateOf<String?>(null) }
    Bubble(mine = false) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("历史报告（${entries.size} 份）", style = MaterialTheme.typography.titleSmall)
            Text(
                "这里只展示当前数据集已归档的报告；打开旧报告不会改动当前分析设定。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            entries.forEach { entry ->
                TextButton(onClick = { expandedId = if (expandedId == entry.id) null else entry.id }) {
                    Text(
                        "${entry.title} · ${entry.savedLabel}",
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (expandedId == entry.id) {
                    ReportBody(entry.markdown)
                }
            }
        }
    }
}

private fun LazyListScope.chatSettingsItem(
    state: AppUiState,
    props: ChatProps,
    settingsOpen: Boolean,
    onToggle: () -> Unit,
    onNote: (String) -> Unit,
) {
    val dataset = props.dataset
    val specs = props.specs
    val briefLine = props.briefLine
    val actions = props.actions
    item(key = "settings") {
        Bubble(mine = false) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("先定这一轮怎么分析", style = MaterialTheme.typography.titleSmall)
                /* "选数据"这一步在聊天里已经由"点开哪条记录"完成——这里把它**显式写出来**：
                 * 用户一眼看到这条聊天用的是哪份表，设备判据（reveal「选数据」→ 再核数据集名）
                 * 也仍然咬得住同一个语义，不必为界面换范式去改那条尺子。 */
                val materialShape = datasetMaterialShape(dataset)
                Text(
                    "当前材料：${dataset.name.ifBlank { dataset.datasetId }}（$materialShape）",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    briefLine.ifBlank { "行业 / 报告种类 / 详尽程度由能力声明渲染；本机读不到声明时这一栏为空。" },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                AgentDeclaration(
                    agent = state.agents.firstOrNull { it.id == state.selectedAgentId },
                    catalog = state.catalog,
                )
                /* 模型与主操作常驻首屏：首次进入不用滚动就能看到当前模型并开始分析；
                 * 行业 / 报告种类 / 详尽程度 / 目标收进「改设置」折叠区。 */
                ChatModelAndRun(state, actions, onNote, props.goalDraft)
                TextButton(
                    onClick = { onToggle() },
                    contentPadding = PaddingValues(0.dp),
                ) { Text(if (settingsOpen) "收起设置" else "改设置") }
                if (settingsOpen) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("分析设定", style = MaterialTheme.typography.titleSmall)
                        ChatRoleAndOptions(state, specs, actions, onNote, dataset.proseChars > 0, props.goalDraft)
                    }
                }
            }
        }
    }
}

/* 项数必须与下面 LazyColumn 实际摆出的项逐条对齐；拆成多个函数会让两份清单再次分叉
 * （上一轮"贴底跟随差一格"的真机缺陷就是这么来的）。复杂度留在这里，由渲染测试与真机回归守行为。 */
@Suppress("CyclomaticComplexMethod")
@Composable
private fun rememberChatView(
    state: AppUiState,
    dataset: DatasetSummary,
    sessionId: String?,
    restored: RestoredSession?,
    actions: ChatActions,
): ChatView {
    val basics = rememberChatBasics(state, dataset, sessionId, restored)
    val report = basics.report
    val specs = basics.specs
    val briefLine = basics.briefLine
    val restoredForThis = restored?.takeIf { it.id == sessionId && it.datasetId == dataset.datasetId }
    val restoredArchive = basics.restoredArchive
    val messages = basics.messages
    val settingsOpenState = basics.settingsOpen
    val listState = rememberLazyListState()
    val atBottom = rememberAtBottom(listState)

    /* 追问提问**当场**落成一条消息（不等答案），答案到了再回填那一条。
     * 旧做法是"答案到了才把问答一起塞进去"，用户按下发送后屏上什么都不动，
     * 分不清"没发出去"与"还在想"——聊天流里这是两条不同的真相。 */
    ChatAnswerMerge(messages, state.followupAnswer, dataset.datasetId)

    /* 进这条聊天就把"它用的就是这份数据"钉住：`rememberSaveable` 恢复了 chatTarget、
     * 但选中态可能还是空的（进程重建 / 从别处进来），那时「开始分析」会恒灰且设置区不渲染。
     * 选中是幂等的（已经就是它时不重复发）。 */
    ChatDatasetPin(state, dataset, actions)

    /* 聊天流的方向只有一个：新东西在下面。所以每次追加/流式刷新都滚到**最后一项**。
     * 项数在这里现算，且必须与下面 LazyColumn 实际摆出的项**逐条对齐**：S1-4 与批次C 新增的
     * 流式正文、归档报告＋说明、读取态、失败与停止都要算进去——漏算哪一条，"贴底跟随"就滚到
     * 倒数第二项，最新那条仍在屏外（真实渲染测试 runError/stopped 两格当场抓到过这一形）。
     * 不靠 layoutInfo 猜：后者在动画与重组之间会滞后一帧，滚出来的位置就会差一格。 */
    /* P6.7：调整留痕（生成者/设定变更、历史里的「系统：…」）不再各占一条聊天气泡——
     * 统一归入设置气泡下方的「过程与调试信息」折叠区；气泡流里只剩用户提问与回答。 */
    val liveNotes = remember { mutableStateListOf<String>() }
    val processNotes = messages.filterIsInstance<ChatMsg.Note>().map { it.text } + liveNotes
    val askCount = messages.count { it is ChatMsg.Ask }
    val historyCount = state.reportHistory.count { it.belongsTo(dataset.datasetId) }
    /* 追加/流式刷新都滚到最后一项；项数必须与 LazyColumn 实际摆出的项逐条对齐：
     * 折叠区（有留痕时 1 项）、历史报告、进度、正文流、报告、读取态、失败/停止、问答条数都要算进去。 */
    val itemCount = 1 +
        (if (processNotes.isNotEmpty()) 1 else 0) +
        (if (historyCount > 0) 1 else 0) +
        (if (state.agentRunning && state.agentProgress != null) 1 else 0) +
        (if (state.agentRunning && state.agentStreamText.isNotBlank()) 1 else 0) +
        (if (report != null) 2 else 0) +
        (if (report == null && restoredArchive != null) 2 else 0) +
        (if (sessionId != null && restoredForThis == null) 1 else 0) +
        (if (state.runError != null) 1 else 0) +
        (if (state.agentStopped != null) 1 else 0) +
        (if (state.agentError != null) 1 else 0) +
        askCount +
        (if (state.followupRunning) 1 else 0)
    LaunchedEffect(itemCount, state.followupStreamText.length, state.agentStreamText.length) {
        if (itemCount > 1 && atBottom) listState.scrollToItem(itemCount - 1)
    }
    LaunchedEffect(state.agentError, state.followupError) {
        if (state.agentError != null || state.followupError != null) listState.scrollToItem(itemCount - 1)
    }
    /* D-109（2026-11-26）：报告一到就滚到**报告卡**，而不是最后一项。空态一键时列表从顶部起、
     * `atBottom` 为假，旧逻辑一格都不滚；报告卡顶部的「自动调用 N 步」与紧随的「分析要点」
     * 因此落在屏外（真机第四轮 D-109 的现场）。报告卡索引 = 设置(1) + 进度 + 流式正文 + 运行气泡(1)。
     * 这条不看 atBottom：新报告到达时用户要看到的正是这张卡。 */
    val reportCardIndex = 2 +
        (if (processNotes.isNotEmpty()) 1 else 0) +
        (if (historyCount > 0) 1 else 0) +
        (if (state.agentRunning && state.agentProgress != null) 1 else 0) +
        (if (state.agentRunning && state.agentStreamText.isNotBlank()) 1 else 0)
    val noRunProblem = state.runError == null && state.agentStopped == null && state.agentError == null
    LaunchedEffect(report?.generatedAt, report?.headline, state.runError, state.agentStopped, state.agentError) {
        if (report != null && noRunProblem) {
            listState.scrollToItem(reportCardIndex)
        }
    }
    return ChatView(
        basics = basics,
        processLog = ProcessLog(processNotes) { liveNotes += it },
        scroll = ChatScroll(listState, itemCount),
    )
}


private fun reportEngineLabel(id: String): String = ReportMaterialPolicy.label(id)

@Composable
private fun ChatRoleAndOptions(
    state: AppUiState,
    specs: List<AnalysisOption>,
    actions: ChatActions,
    onNote: (String) -> Unit,
    hasText: Boolean,
    goalDraft: androidx.compose.runtime.MutableState<String>,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val localBrief = LocalReportPolicy.isLocalSelected(state.selectedModelId)
        val engines = ReportMaterialPolicy.available(hasText, state.reportEngines, localBrief)
        val selectedEngine = ReportMaterialPolicy.effective(hasText, state.selectedReportEngineId, state.reportEngines, localBrief)
        if (engines.isNotEmpty()) {
            DropdownPicker(
                spec = DropdownSpec("报告引擎", selectedEngine, engines),
                optionLabel = ::reportEngineLabel,
                onSelect = { id ->
                    actions.onSelectReportEngine(id)
                    onNote("报告引擎改为 ${reportEngineLabel(id)}")
                },
            )
            ReportMaterialPolicy.note(hasText, localBrief)?.let { NoteBanner(it) }
        }
        for (spec in specs) {
            DropdownPicker(
                spec = DropdownSpec(spec.label, spec.resolve(state.analysisChoices[spec.name]), spec.values),
                optionLabel = spec::labelOf,
                description = spec.description,
                onSelect = { v ->
                    actions.onSelectAnalysisOption(spec.name, v)
                    onNote("分析设定：${spec.label} → ${spec.labelOf(v)}")
                },
            )
        }
        OutlinedTextField(
            value = goalDraft.value,
            onValueChange = { goalDraft.value = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("分析目标（可留空）") },
            singleLine = true,
        )
        /* 防抖写回：停手 250ms 才同步 VM（避免每击键一份 AppUiState）；开始分析前会立即提交一次。 */
        LaunchedEffect(goalDraft.value) {
            if (goalDraft.value != state.agentGoal) {
                kotlinx.coroutines.delay(250)
                actions.onGoalChange(goalDraft.value)
            }
        }
    }
}

@Composable
private fun ChatModelAndRun(
    state: AppUiState,
    actions: ChatActions,
    onNote: (String) -> Unit,
    goalDraft: androidx.compose.runtime.MutableState<String>,
) {
    val haptics = LocalHapticFeedback.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        /* 由谁生成就在这一屏里换（旧工作台的「选模型」那一步）：
         * 挪去设置页再回来才算"设置好了"，等于把一步拆成三步。 */
        ModelPicker(
            choices = state.modelChoices,
            selectedId = state.selectedModelId,
            onSelect = { id ->
                actions.onSelectModel(id)
                val label = state.modelChoices.firstOrNull { it.id == id }?.label ?: id
                onNote("由谁生成改为 $label")
            },
            onOpenSettings = actions.onOpenSettings,
        )
        if (LocalReportPolicy.isLocalSelected(state.selectedModelId)) {
            NoteBanner(LocalReportPolicy.NOTE)
        }
        if (state.modelChoices.none { it.ready && it.channel != null }) {
            Text(
                "当前未接入 AI 模型：用固定规则也能出报告；点上方模型一行可去设置接入模型。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        state.actionError?.let { ErrorBanner(message = "操作未完成：$it") }
        state.agentError?.let { ErrorBanner(message = "上一次分析未完成：$it") }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = {
                    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    /* 先把草稿提交，再发起分析——发起那一刻 state.agentGoal 就是用户眼下写的目标。 */
                    actions.onGoalChange(goalDraft.value)
                    actions.onRun()
                },
                enabled = !state.agentRunning && !state.running && state.selectedDatasetId != null,
                modifier = Modifier.weight(1f),
                shape = MaterialTheme.shapes.medium,
            ) {
                Text(if (state.agentRunning || state.running) "正在分析…" else "开始分析")
            }
        }
    }
}

private fun restoreChatMessages(restoredForThis: RestoredSession?): androidx.compose.runtime.snapshots.SnapshotStateList<ChatMsg> {
    val seed = mutableStateListOf<ChatMsg>()
    val ms = restoredForThis?.messages ?: return seed
    var i = 0
    while (i < ms.size) {
        val m = ms[i]
        val next = ms.getOrNull(i + 1)
        if (m.role == "user" && next?.role == "assistant") {
            seed += ChatMsg.Ask(m.content, next.content, next.evidence, next.evidenceUnreadable, next.usage, next.diagnostics)
            i += 2
        } else {
            seed += restoredSingle(m)
            i += 1
        }
    }
    return seed
}

private fun restoredSingle(m: RestoredMessage): ChatMsg =
    if (m.role == "user") {
        ChatMsg.Ask(m.content, "")
    } else {
        ChatMsg.Note(if (m.role == "system") "系统：${m.content}" else m.content)
    }


@Composable
private fun ChatAnswerMerge(
    messages: androidx.compose.runtime.snapshots.SnapshotStateList<ChatMsg>,
    answer: AgentAnswer?,
    datasetId: String,
) {
    LaunchedEffect(answer) {
        val ans = answer ?: return@LaunchedEffect
        if (ans.datasetId != datasetId) return@LaunchedEffect
        val blank = messages.indexOfLast {
            it is ChatMsg.Ask && it.question == ans.question && it.answer.isBlank()
        }
        if (blank >= 0) {
            messages[blank] = ChatMsg.Ask(ans.question, ans.answer, ans.evidence, usage = ans.usageLine, diagnostics = ans.diagnostics)
        } else if (messages.none { it is ChatMsg.Ask && it.question == ans.question && it.answer == ans.answer }) {
            messages += ChatMsg.Ask(ans.question, ans.answer, ans.evidence, diagnostics = ans.diagnostics)
        }
    }
}

private class ChatBasics(
    val report: AgentReport?,
    val specs: List<AnalysisOption>,
    val briefLine: String,
    val restoredArchive: ArchivedReport?,
    val messages: androidx.compose.runtime.snapshots.SnapshotStateList<ChatMsg>,
    val settingsOpen: androidx.compose.runtime.MutableState<Boolean>,
)

@Composable
private fun rememberChatBasics(
    state: AppUiState,
    dataset: DatasetSummary,
    sessionId: String?,
    restored: RestoredSession?,
): ChatBasics {
    /* 报告只在"它自己的那条记录"里露脸：`agentReport` 是全局最近一轮，换点另一条记录时
     * 若不按 datasetId 收窄，B 的聊天窗口会摆出 A 的报告——"一份数据=一条记录=一个会话"
     * 这句承诺当场破功。收窄之后，B 那边就是它自己的设置气泡（待设置）。 */
    /* 批次C：从历史打开时只认这条会话的归档，不拿全局最近一轮报告顶位。 */
    val report = if (sessionId == null) state.agentReport?.takeIf { it.datasetId == dataset.datasetId } else null
    val localBrief = LocalReportPolicy.isLocalSelected(state.selectedModelId)
    val specs = remember(state.catalog, state.agents, state.selectedAgentId, state.selectedModelId) {
        val profile = state.agents.firstOrNull { it.id == state.selectedAgentId }
        LocalReportPolicy.forSelection(
            AnalysisOptions.specs(state.catalog.byMethod(profile?.reportMethod ?: "")),
            state.selectedModelId,
        )
    }
    val summaryChoices = if (localBrief) AnalysisOptions.resolve(specs, state.analysisChoices) else state.analysisChoices
    val engineId = ReportMaterialPolicy.effective(
        dataset.proseChars > 0,
        state.selectedReportEngineId,
        state.reportEngines,
        localBrief,
    )
    val briefLine = listOf(
        reportEngineLabel(engineId),
        AnalysisOptions.summary(specs, summaryChoices),
    ).filter { it.isNotBlank() }.joinToString(" · ")
    // 首屏只留模型与主操作；高级设定默认收起，点「改设置」再展开，避免新用户一进来就面对一屏下拉。
    val settingsOpenState = rememberSaveable(dataset.datasetId, report?.generatedAt) { mutableStateOf(false) }
    /* 批次C：打开历史会话时按 messages[] 还原"问-答"与其它消息；没有快照就是空流。
     * 报告只认这份会话自己的 reportId（由归档提供正文），不拿全局最近报告顶位。 */
    val restoredForThis = restored?.takeIf { it.id == sessionId && it.datasetId == dataset.datasetId }
    val messages = remember(dataset.datasetId, sessionId, restoredForThis) {
        restoreChatMessages(restoredForThis)
    }
    val restoredArchive = remember(restoredForThis, state.reportHistory) {
        restoredForThis?.reportId?.let { id -> state.reportHistory.firstOrNull { it.id == id } }
    }
    return ChatBasics(report, specs, briefLine, restoredArchive, messages, settingsOpenState)
}

/* S1-4：只有用户本来贴底时才跟随新内容；正在翻历史时不被抢滚。 */
@Composable
private fun rememberAtBottom(listState: androidx.compose.foundation.lazy.LazyListState): Boolean {
    val atBottom by remember(listState) {
        derivedStateOf {
            val info = listState.layoutInfo
            val last = info.visibleItemsInfo.lastOrNull() ?: return@derivedStateOf true
            last.index >= info.totalItemsCount - 1
        }
    }
    return atBottom
}

@Composable
private fun ChatDatasetPin(state: AppUiState, dataset: DatasetSummary, actions: ChatActions) {
    LaunchedEffect(dataset.datasetId) {
        if (state.selectedDatasetId != dataset.datasetId) actions.onSelectDataset(dataset.datasetId)
    }
}
