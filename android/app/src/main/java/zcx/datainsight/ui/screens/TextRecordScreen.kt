package zcx.datainsight.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import android.content.ClipData
import kotlinx.coroutines.launch
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.text.CiteState
import zcx.datainsight.platform.text.TextChapterReview
import zcx.datainsight.platform.text.TextRecordExport
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.platform.text.TextReportKind
import zcx.datainsight.platform.text.TextSummaryReport
import zcx.datainsight.ui.ErrorBanner
import zcx.datainsight.ui.FormatPickerDialog
import zcx.datainsight.ui.NoteBanner
import zcx.datainsight.ui.SectionCard
import zcx.datainsight.ui.SectionTone
import zcx.datainsight.ui.SectionUi
import zcx.datainsight.ui.StatusPill
import zcx.datainsight.ui.Tone

/**
 * T1b：正文记录的阅读页。
 *
 * 性质写在脸上：这一页给的是**确定性读数**与**抽取式要点**（原文句子＋段号），
 * 不是模型总结。没有模型通道时不出现"摘要"字样冒充模型产出（路线 S4-B 同一条纪律）。
 *
 * 字数口径与记录卡一致：都数**原文字符**（view.prose.length），
 * 不拿"段落去空白后的字数"冒充同一个"字"（设备上曾读到卡片 125 / 回执 123 两个数）。
 */
@Composable
fun TextRecordScreen(
    ui: TextRecordUi,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    /** T1c：导出成文件（与预览 / 复制 / 分享同一份 Markdown）。 */
    onExport: (TextRecordView, ExportFormat) -> Unit = { _, _ -> },
    onShareText: ((String, String) -> Unit)? = null,
    sanitizeText: suspend (String, String) -> zcx.datainsight.platform.export.SanitizedReportDocument =
        { title, markdown ->
            zcx.datainsight.platform.export.ReportSanitizer.sanitize(
                title, markdown, source = zcx.datainsight.platform.export.SanitizedSource.TEXT_RECORD,
            )
        },
    /** T2：模型总结——选档位 / 运行 / 停止。没有真模型通道时点运行会得到如实拒绝，不冒充。 */
    onSelectSummaryKind: (String) -> Unit = {},
    onRunSummary: () -> Unit = {},
    onStopSummary: () -> Unit = {},
    /** T3-a：文本追问（材料只从段落取）。 */
    onRunFollowup: (String) -> Unit = {},
    onStopFollowup: () -> Unit = {},
    /** T3-b：混合记录的统一分析入口（打开聊天页；结构化统计与正文语义分析共同进入报告链）。 */
    onOpenTableAnalysis: () -> Unit = {},
) {
    val view = ui.view
    val loading = ui.loading
    val error = ui.error
    var raw by rememberSaveable(view?.id) { mutableStateOf(false) }
    var exportOpen by rememberSaveable(view?.id) { mutableStateOf(false) }
    var copied by rememberSaveable(view?.id) { mutableStateOf(false) }
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    Column(modifier = modifier.fillMaxSize()) {
        Row(
            /* 与聊天页同一条：顶栏隐藏时 Scaffold 已经给过状态栏内边距，这里不再重复。 */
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
            Text(
                view?.name ?: "正文记录",
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                modifier = Modifier.weight(1f),
            )
            StatusPill(text = "正文", tone = Tone.INFO)
        }
        if (loading) NoteBanner("正在读取正文…")
        if (error != null) ErrorBanner(message = error)
        if (view == null) return@Column
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            item(key = "honesty") {
                /* T3-b：混合记录先交表格/图片计数——两条链各吃哪份材料写在脸上。 */
                view.mixedTable?.let { shape ->
                    NoteBanner("混合记录：$shape＋正文 ${view.stats.chars} 字；章节综述与统一报告会同时消费两类材料，摘要/追问按各自选定的材料处理。")
                    TextButton(onClick = onOpenTableAnalysis) { Text("进入统一分析（$shape）") }
                }
                NoteBanner("确定性分析（未接模型）：下面的要点是从原文里挑出的句子，不是模型对内容的理解。")
            }
            /* T2：模型总结（主动触发，不自动跑）：三档 ＋ 运行三态 ＋ 引文回指三态。 */
            item(key = "model") {
                ModelSummaryCard(ui, onSelectSummaryKind, onRunSummary, onStopSummary)
            }
            /* T3-a：追问（材料只从段落取）。 */
            item(key = "followup") {
                TextFollowupCard(ui, onRunFollowup, onStopFollowup)
            }
            /* T1c：带走这一份的口子——复制 / 分享 / 导出**共用** TextRecordExport 的同一段 Markdown，
             * 不出现"屏上一套、发出去另一套"。 */
            item(key = "actions") {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(onClick = {
                        scope.launch {
                            val safe = sanitizeText(view.name, TextRecordExport.markdown(view))
                            clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("正文", safe.markdown)))
                            copied = true
                        }
                    }) { Text(if (copied) "已复制" else "复制") }
                    TextButton(onClick = {
                        val markdown = TextRecordExport.markdown(view)
                        val callback = onShareText
                        if (callback == null) shareMarkdown(context, view.name, markdown)
                        else callback(view.name, markdown)
                    }) { Text("分享") }
                    TextButton(onClick = { exportOpen = true }) { Text("导出") }
                }
            }
            item(key = "stats") { StatsCard(view) }
            item(key = "points") { PointsCard(view) }
            if (view.stats.outline.isNotEmpty()) {
                item(key = "outline") { OutlineCard(view) }
            }
            item(key = "terms") { TermsCard(view) }
            item(key = "prose") { ProseCard(view, raw) { raw = !raw } }
        }
        if (exportOpen) {
            FormatPickerDialog(
                title = "导出「${view.name}」",
                formats = ExportFormat.report,
                enabled = { format -> !format.needsDataset },
                onPick = { format ->
                    exportOpen = false
                    onExport(view, format)
                },
                onDismiss = { exportOpen = false },
            )
        }
    }
}

@Composable
private fun StatsCard(view: TextRecordView) {    SectionCard(
        SectionUi(
        title = "确定性读数",
        tone = SectionTone.DATA,
        subtitle = "每一项都能由原文复算",
        ),
    ) {
        Text(
            "${view.prose.length} 字 · ${view.stats.segmentCount} 段 · ${view.stats.sentenceCount} 句",
            style = MaterialTheme.typography.bodyMedium,
        )
        if (view.stats.duplicateSegments.isNotEmpty()) {
            Text(
                "重复段（与前面某段逐字相同）：段 " + view.stats.duplicateSegments.joinToString("、"),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun PointsCard(view: TextRecordView) {
    SectionCard(
        SectionUi(
        title = "抽取式要点",
        tone = SectionTone.OUTPUT,
        subtitle = "原文句子＋段号；引文可逐字回指",
        ),
    ) {
        if (view.points.isEmpty()) {
            Text("没有可抽的句子（正文太短或全是标题）", style = MaterialTheme.typography.bodySmall)
        }
        for (p in view.points) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    "段 ${p.segmentIndex}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary,
                )
                Text(p.quote, style = MaterialTheme.typography.bodyMedium)
                Text(
                    p.why,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun OutlineCard(view: TextRecordView) {
    SectionCard(
        SectionUi(
        title = "结构树",
        tone = SectionTone.DATA,
        subtitle = "标题行来自原文，不是提炼",
        ),
    ) {
        for (item in view.stats.outline) {
            Text(
                "段 ${item.segmentIndex} · ${"#".repeat(item.level)} ${item.title}",
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

@Composable
private fun TermsCard(view: TextRecordView) {
    SectionCard(
        SectionUi(
        title = "高频词",
        tone = SectionTone.DATA,
        subtitle = "中文按二元组（无词典）、拉丁按词；是计数不是关键词理解",
        ),
    ) {
        Text(
            view.stats.topTerms.joinToString("　") { "${it.term}×${it.count}" },
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun ProseCard(view: TextRecordView, raw: Boolean, onToggle: () -> Unit) {
    SectionCard(
        SectionUi(
        title = "原文",
        tone = SectionTone.SYSTEM,
        subtitle = "阅读版按段落排；原文是逐字那份",
        ),
    ) {
        TextButton(
            onClick = onToggle,
            modifier = Modifier.semantics {
                contentDescription = "切换原文与阅读版"
            },
        ) { Text(if (raw) "阅读版" else "原文") }
        if (raw) {
            Text(view.prose, style = MaterialTheme.typography.bodySmall)
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (segment in view.content.segments) {
                    Text(
                        "段 ${segment.index}　${segment.text}",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
        }
    }
}

/**
 * T2：模型总结卡。三档选择、运行三态、结果三态（已核 / 未核 / 失败块）。
 *
 * 口径写在卡里而不是藏在提示词里：正文是模型生成、可能出错；"已核"是机检（引文在原文中
 * 逐字命中），不是模型自评。没有真模型通道时点「生成总结」会得到一句点名缺口的拒绝
 * （编排层原话），界面不预判通道、也不把"没跑"画成"跑过"。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ModelSummaryCard(
    ui: TextRecordUi,
    onSelectKind: (String) -> Unit,
    onRun: () -> Unit,
    onStop: () -> Unit,
) {
    val selected = TextReportKind.byId(ui.summaryKind) ?: TextReportKind.SUMMARY
    SectionCard(
        SectionUi(
            title = "模型总结",
            tone = SectionTone.MODEL,
            subtitle = "由模型生成；要点与数字逐条回指原文，未命中的单独标出",
        ),
    ) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (kind in TextReportKind.entries) {
                TextButton(
                    onClick = { onSelectKind(kind.id) },
                    enabled = !ui.summaryRunning,
                ) {
                    Text(
                        if (kind == selected) "● ${kind.label}" else kind.label,
                        color = if (kind == selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        Text(
            selected.hint,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (ui.summaryRunning) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    ui.summaryStage.ifBlank { "正在总结…" },
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = onStop) { Text("停止") }
            }
        } else {
            TextButton(onClick = onRun) { Text("生成总结") }
        }
        ui.summaryError?.let { ErrorBanner(message = "总结失败：$it") }
        /* 结果只挂在它自己那条记录上：切换记录后旧报告不跟过来（内存态与 view 不同源时宁可不摆）。 */
        ui.summaryReport?.takeIf { it.datasetId == ui.view?.id }?.let { report -> SummaryResult(report) }
        ui.chapterReview?.takeIf { it.datasetId == ui.view?.id }?.let { review -> ReviewResult(review) }
    }
}

@Composable
private fun SummaryResult(report: TextSummaryReport) {    NoteBanner(TextSummaryReport.NATURE_LINE)
    Text(
        report.caption(),
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Text(report.summary, style = MaterialTheme.typography.bodyMedium)
    if (report.diagnostics.isNotBlank()) {
        var open by remember(report.generatedAt) { mutableStateOf(false) }
        TextButton(onClick = { open = !open }) {
            Text(if (open) "收起过程与调试信息" else "过程与调试信息（默认折叠）")
        }
        if (open) Text(report.diagnostics, style = MaterialTheme.typography.bodySmall)
    }
    if (report.points.isNotEmpty()) {
        Text(
            "要点回指（${report.points.size} 条 · 已核 ${report.verifiedPoints.size} · 未核 ${report.uncheckedPoints.size}）",
            style = MaterialTheme.typography.titleSmall,
        )
        for (p in report.points) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    if (p.state == CiteState.VERIFIED) "段 ${p.segmentIndex} · 已核" else "段 ${p.segmentIndex} · 未核（${p.why}）",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (p.state == CiteState.VERIFIED) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error,
                )
                Text(p.text, style = MaterialTheme.typography.bodySmall)
                if (p.quote.isNotBlank()) {
                    Text(
                        "引文：${p.quote}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
    if (report.numbers.isNotEmpty()) {
        Text(
            "数字回指（${report.numbers.size} 个 · 已核 ${report.verifiedNumbers.size} · 未核 ${report.uncheckedNumbers.size}）",
            style = MaterialTheme.typography.titleSmall,
        )
        for (n in report.numbers) {
            Text(
                if (n.state == CiteState.VERIFIED) "${n.number} · 锚点 ${n.anchor} · 已核" else "${n.number} · 锚点 ${n.anchor} · 未核（${n.why}）",
                style = MaterialTheme.typography.bodySmall,
                color = if (n.state == CiteState.VERIFIED) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.error,
            )
        }
    }
    Text(
        buildString {
            append("覆盖：${report.route} · 分块 ${report.chunkCount} 块")
            if (report.failedChunks.isNotEmpty()) {
                append(" · 失败块 ").append(report.failedChunks.joinToString("、") { "第 ${it + 1} 块" })
            }
            append(" · 用时 ").append(String.format(java.util.Locale.US, "%.1f", report.durationMs / 1000.0)).append("s")
            append(" · token ").append(report.totalTokens)
        },
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** T2 二刀：章节综述结果（四档中的 `chapter-review`）——性质句与由谁生成口径在上，正文按块渲染。 */@Composable
private fun ReviewResult(review: TextChapterReview) {
    NoteBanner(TextChapterReview.NATURE_LINE)
    Text(
        review.caption(),
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Text(
        "材料 ${review.segmentCount} 段 · 用时 ${String.format(java.util.Locale.US, "%.1f", review.elapsedMs / 1000.0)}s",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    ReportBody(review.markdown)
    if (review.diagnostics.isNotBlank()) {
        var open by remember(review.generatedAt) { mutableStateOf(false) }
        TextButton(onClick = { open = !open }) {
            Text(if (open) "收起过程与调试信息" else "过程与调试信息（默认折叠）")
        }
        if (open) Text(review.diagnostics, style = MaterialTheme.typography.bodySmall)
    }
}

/** T3-a：追问卡——材料只从正文段落取；每轮问答带材料口径与回合窗（与两本账同一把尺）。 */
@Composable
private fun TextFollowupCard(
    ui: TextRecordUi,
    onRun: (String) -> Unit,
    onStop: () -> Unit,
) {
    var question by rememberSaveable(ui.view?.id) { mutableStateOf("") }
    SectionCard(
        SectionUi(
            title = "追问",
            tone = SectionTone.MODEL,
            subtitle = "材料只从正文段落取；回答与引文可回指段号",
        ),
    ) {
        for (turn in ui.followupTurns) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    "问：${turn.question}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(turn.answer, style = MaterialTheme.typography.bodyMedium)
                if (turn.materialLine.isNotBlank()) {
                    Text(
                        turn.materialLine,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                turn.usageLine?.takeIf { it.isNotBlank() }?.let {
                    Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (turn.diagnostics.isNotBlank()) {
                    val summary = turn.diagnostics.lineSequence()
                        .map { it.trim() }
                        .firstOrNull { it.startsWith("推理过程：") }
                    CollapsedReportAuxiliary(turn.diagnostics, summary)
                }
            }
        }
        OutlinedTextField(
            value = question,
            onValueChange = { question = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("问这份正文……") },
            minLines = 1,
            shape = MaterialTheme.shapes.medium,
            textStyle = MaterialTheme.typography.bodySmall,
        )
        if (ui.followupRunning) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("正在按段落回答…", style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                TextButton(onClick = onStop) { Text("停止") }
            }
        } else {
            TextButton(onClick = { onRun(question); question = "" }, enabled = question.isNotBlank()) { Text("提问") }
        }
        ui.followupError?.let { ErrorBanner(message = "追问失败：$it") }
    }
}
