package zcx.datainsight.ui.screens

import android.content.ClipData
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AbilityCatalog
import zcx.datainsight.platform.AgentProfile
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.AgentStep
import zcx.datainsight.platform.AnalysisOption
import zcx.datainsight.platform.AnalysisOptions
import zcx.datainsight.platform.AuditWording
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.ReportExport
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.ReportHighlight
import zcx.datainsight.ui.MarkdownRichText
import zcx.datainsight.platform.BodyPiece
import zcx.datainsight.platform.BodyPieces
import zcx.datainsight.platform.ReportLine
import zcx.datainsight.platform.ReportLineKind
import zcx.datainsight.platform.ReportLines
import zcx.datainsight.platform.ShareCrypto
import zcx.datainsight.ui.AppTheme
import zcx.datainsight.ui.ChartView
import zcx.datainsight.ui.ReportCardExtras
import zcx.datainsight.ui.ErrorBanner
import zcx.datainsight.ui.FormatPickerDialog
import zcx.datainsight.ui.MonoText
import zcx.datainsight.ui.NoteBanner
import zcx.datainsight.ui.SectionCard
import zcx.datainsight.ui.SectionTone
import zcx.datainsight.ui.SectionUi
import zcx.datainsight.ui.StatusPill
import zcx.datainsight.ui.TagChip
import zcx.datainsight.ui.Tone
/**
 * 报告卡：要点 → 分析设定 → 报告正文 → （可展开）调用轨迹 / 口径与依据 / 提示词。
 *
 * [usesOldGoal] = 界面上的分析目标已经和**这份报告所用的目标**不同（EX-04 第 6 步选定的语义：
 * 保留旧报告并标明它仍是旧目标，而不是改一个字就把它清空）。判定住在
 * `RunIdentityCoordinator.goalDiverged`，这里只负责把它说给用户。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AgentReportCard(
    report: AgentReport,
    options: List<AnalysisOption>,
    modifier: Modifier = Modifier,
    extras: ReportCardExtras = ReportCardExtras(),
    onExport: (AgentReport, ExportFormat) -> Unit = { _, _ -> },
) {
    val briefLine = AnalysisOptions.summary(options, report.brief)
    // 轨迹与执行口径默认收起（D3-D-049）：它们要能核对，但不该把结论顶到几屏之外。
    var exportOpen by remember(report.generatedAt) { mutableStateOf(false) }
    SectionCard(
        SectionUi(
        title = report.headline,
        tone = SectionTone.OUTPUT,
        subtitle = report.engine?.label.orEmpty(),
        modifier = modifier,
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            var supplementaryOpen by remember(report.generatedAt) { mutableStateOf(false) }
            /* 过程、口径、要点卡与图默认折叠；最终响应只展示报告正文。 */
            TextButton(onClick = { supplementaryOpen = !supplementaryOpen }) {
                Text(
                    if (supplementaryOpen) "收起过程与口径"
                    else "过程与口径（${report.highlights.size + report.quality.size + report.charts.size} 项 · 默认折叠）",
                )
            }
            if (supplementaryOpen) {
                ReportLead(report, extras.usesOldGoal)
                ReportEvidenceLine(report.evidence)
                if (extras.redactionHits > 0) {
                    Text(
                        "出站已脱敏 ${extras.redactionHits} 处",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                ReportQualityCharts(report, briefLine)
                report.semanticContext?.let { semantics ->
                    Text(
                        "语义口径：" + semantics.summaryLines().joinToString("；") { it.removePrefix("- ") },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            /* 带走这一份（P1-1）：复制 / 分享的都是同一份 Markdown（与报告历史同源），
             * 复制走剪贴板、分享走系统分享面板——不需要文件权限。 */
            val context = LocalContext.current
            val clipboard = LocalClipboard.current
            val scope = rememberCoroutineScope()
            var copied by remember(report.generatedAt) { mutableStateOf(false) }
            var showEncryptedShare by remember { mutableStateOf(false) }
            /* 四个带走动作用 FlowRow：窄屏时整颗按钮换到下一行，而不是把「导出文件」
             * 挤成竖排单字（Row 定宽会把最后一个按钮的文字逐字折行，读不出来）。 */
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                TextButton(
                    onClick = {
                        scope.launch {
                            val markdown = ReportExport.markdown(report)
                            val safe = extras.sanitizeReport?.invoke(report.headline, markdown)
                                ?: zcx.datainsight.platform.export.ReportSanitizer.sanitize(
                                    report.headline,
                                    markdown,
                                    source = zcx.datainsight.platform.export.SanitizedSource.REPORT,
                                )
                            clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("报告 Markdown", safe.markdown)))
                            copied = true
                        }
                    },
                ) { Text(if (copied) "已复制 Markdown" else "复制 Markdown") }
                TextButton(
                    onClick = {
                        val markdown = ReportExport.markdown(report)
                        val callback = extras.onShareText
                        if (callback == null) shareMarkdown(context, report.headline, markdown)
                        else callback(report.headline, markdown)
                    },
                ) { Text("分享") }
                /* E2E 加密分享（D5-T-201）：口令不进链接，由发送者另通道告知接收者。 */
                TextButton(onClick = { showEncryptedShare = true }) { Text("加密分享") }
                /* 多格式导出（批 F）：Markdown / HTML / Word / PDF / Excel（带数据表）/ CSV；
                 * 文件由引擎或客户端 PDF 排版生成，下一步走系统选择器保存或分享面板发出。 */
                TextButton(onClick = { exportOpen = true }) { Text("导出文件") }
            }
            if (showEncryptedShare) {
                EncryptedShareDialog(
                    title = report.headline,
                    markdown = ReportExport.markdown(report),
                    onDismiss = { showEncryptedShare = false },
                    onShareText = extras.onShareText,
                    sanitizeReport = extras.sanitizeReport,
                )
            }
            Text(
                "报告正文",
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface,
            )
            // 报告正文**逐行成节点**（缺陷 H，D5-T-075）：以前整段原文塞一个 Text，
            // 用户读到的是带着 `##` 和竖线的生文本，更要命的是那一个节点几千字、bounds 被裁在
            // 视口里，uiautomator 会在页面仍在滚动时交出逐字节同一棵树（真机第 ⑦⑧⑨ 轮同一盏
            // 红灯的根因），它下面的「查看提示词」与追问卡就永远进不了界面树。
            // 仍然**不内嵌滚动**（D5-T-052 口径不变）：它所在的就是页面那张 LazyColumn，
            // 手指在正文上滑要能连着把整页往下带。正文长度由详尽程度控制。
            // 引擎给了 reportBody 就只画正文（抬头收进下面的「口径与依据」）；旧引擎退回全文。
            ReportBody(report.reportBody.ifBlank { report.report })

            ReportDiagnostics(report)
            ReportTrace(report)
            ReportFacts(report)
            ReportPrompt(report)
        }
    }
    if (exportOpen) {
        FormatPickerDialog(
            title = "导出这份报告",
            formats = ExportFormat.report,
            /* CSV / JSON 是「数据集」格式：报告没有关联数据集时写明原因，不让人点进死路。 */
            enabled = { format -> !format.needsDataset || report.datasetId.isNotBlank() },
            onPick = { format ->
                exportOpen = false
                onExport(report, format)
            },
            onDismiss = { exportOpen = false },
        )
    }
}

/**
 * 「谁来做这次分析」的一行只读声明（批 CD 取代原第 2 步的选择卡，**D3-D-057** 产品口径）。
 *
 * 三个事实一个都不能少：名字（缺声明退回 id，不编）、类别（由 `kind` 派生，不是界面猜的）、
 * 自带几个工具（权威是档案声明的 `tools`，**D3-D-047**；名字用能力面里的中文标题，缺标题退回方法名）。
 * 走查判据 `D-038` / `D-039` 读的就是后两件——它们从"卡面"改读"这一行"：事实没变、出处变了，
 * 所以台账两格都不作废，只由同批把取法一起改掉（不留半红基线过夜）。
 */
@Composable
internal fun AgentDeclaration(agent: AgentProfile?, catalog: AbilityCatalog) {
    val tools = agent?.toolFace.orEmpty().map { method -> catalog.byMethod(method)?.title ?: method }
    val kindLabel = agent?.kindLabel.orEmpty()
    val kind = if (kindLabel.isEmpty()) "" else "$kindLabel · "
    val who = agent?.name?.ifBlank { agent.id }.orEmpty()
    val line = when {
        agent == null -> "智能体档案还在加载或尚未合成：重进一次分析页让它再读一遍（不是你没选——这一步本来不用选）"
        tools.isEmpty() -> "分析由「$who」完成 · ${kind}未声明自带工具"
        else -> "分析由「$who」完成 · ${kind}自带 ${tools.size} 个工具：${tools.joinToString("、")}"
    }
    Text(
        line,
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}


/** 折叠预览给几段、正文长到几段才值得折：短报告整份铺开，不加那一下点击。 */
private const val PreviewPieces = 20
private const val FoldMinPieces = 30

/**
 * 报告正文：markdown 拆成**一行一个节点**，超过 [FoldMinPieces] 段就默认只给前 [PreviewPieces] 段。
 *
 * 两个动机的分量不一样：
 * - 读感——原来 `## 总体结论` 和 `| 步骤 | 能力 |` 是当正文显示给用户的，层次全丢了；
 * - 可达——原来整段几千字挤在**一个** Text 节点里，节点 bounds 被裁在视口内，于是页面还在滚、
 *   `uiautomator` 却反复交出逐字节同一棵树（真机第 ⑦⑧⑨ 轮「提示词入口」假红的根因，D5-T-075），
 *   它下面的提示词按钮与追问卡进不了界面树，用户和走查工具都被挡在树外面。
 *
 * 折叠不是藏内容：展开后同样逐行铺在页面里（**不内嵌滚动**，D5-T-052 口径不变），
 * 按钮上写明还剩多少字，用户知道自己按下会得到什么。
 */
@Composable
internal fun ReportBody(text: String, fold: Boolean = true) {
    val pieces = remember(text) { BodyPieces.of(ReportLines.parse(text)) }
    var expanded by remember(text) { mutableStateOf(false) }
    val foldable = fold && pieces.size > FoldMinPieces
    val shown = if (!foldable || expanded) pieces else pieces.take(PreviewPieces)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (piece in shown) {
            BodyPieceView(piece)
        }
    }
    if (foldable) {
        val hidden = pieces.drop(shown.size).sumOf { piece -> BodyPieces.chars(piece) }
        TextButton(onClick = { expanded = !expanded }) {
            Text(
                if (expanded) "收起报告正文" else "展开全文（还有 $hidden 字 · 共 ${pieces.size} 段）",
                style = MaterialTheme.typography.labelMedium,
            )
        }
    }
}

@Composable
private fun BodyPieceView(piece: BodyPiece) {
    when (piece) {
        is BodyPiece.Line -> ReportLineRow(piece.line)
        is BodyPiece.Table -> ReportTableRows(piece)
    }
}

/** 一行按类别换字形：标题给字号、列表给圆点、分隔线给发丝、代码块给等宽底色、引用给左边线。 */
@Composable
private fun ReportLineRow(line: ReportLine) {
    when (line.kind) {
        ReportLineKind.Heading -> Text(
            MarkdownRichText.render(line.rawText),
            style = if (line.level <= 2) MaterialTheme.typography.titleMedium else MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(top = 4.dp),
        )

        ReportLineKind.Bullet -> Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.padding(start = 2.dp),
        ) {
            // 圆点用没有文本的 Box：它不进无障碍树，读屏时不会被念成一个"点"
            Box(
                Modifier
                    .padding(top = 7.dp)
                    .size(4.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.onSurfaceVariant)
            )
            Text(
                MarkdownRichText.render(line.rawText),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
        }

        ReportLineKind.Divider -> Box(
            Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(MaterialTheme.colorScheme.outlineVariant)
        )

        /* D5-T-198：代码块用等宽字体 + 浅色底，不做行内 Markdown 解析（rawText == text）。 */
        ReportLineKind.CodeBlock -> Text(
            line.text,
            style = MaterialTheme.typography.bodySmall.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace),
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier
                .fillMaxWidth()
                .background(
                    zcx.datainsight.ui.AppTheme.colors.codeBackground,
                    MaterialTheme.shapes.small,
                )
                .padding(horizontal = 8.dp, vertical = 4.dp),
        )

        /* D5-T-198：引用块左边加一条竖线，文字用 onSurfaceVariant 降一档。 */
        ReportLineKind.BlockQuote -> Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.padding(start = 2.dp),
        ) {
            Box(
                Modifier
                    .width(3.dp)
                    .heightIn(min = 20.dp)
                    .background(MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.small),
            )
            Text(
                MarkdownRichText.render(line.rawText),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
        }

        else -> Text(
            MarkdownRichText.render(line.rawText),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/** 一张表格块：表头给底色与小字号，数据行按列权重铺开。 */
@Composable
private fun ReportTableRows(piece: BodyPiece.Table) {
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        val head = piece.head
        if (head != null) {
            ReportTableRowCells(head.cells, piece.weights, head = true)
        }
        for (row in piece.rows) {
            ReportTableRowCells(row.cells, piece.weights, head = false)
        }
    }
}

@Composable
private fun ReportTableRowCells(cells: List<String>, weights: List<Float>, head: Boolean) {
    val base = Modifier.fillMaxWidth()
    val shaped = if (head) {
        base
            .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.small)
            .padding(horizontal = 8.dp, vertical = 3.dp)
    } else {
        base.padding(start = 8.dp, end = 8.dp)
    }
    Row(modifier = shaped, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (index in cells.indices) {
            Text(
                cells[index],
                style = if (head) MaterialTheme.typography.labelLarge else MaterialTheme.typography.bodySmall,
                color = if (head) {
                    MaterialTheme.colorScheme.onSurface
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                modifier = Modifier.weight(weights.getOrElse(index) { 1f }),
            )
        }
    }
}

/**
 * 走系统分享面板发一份 Markdown 文本。
 *
 * 用纯文本分享（不用文件）：报告是文字、没有附件权限问题，任何接收方都能直接读；
 * 面板打不开也要说出来（点一下毫无反应比报错更糟）。
 */
internal fun shareMarkdown(context: Context, title: String, markdown: String): zcx.datainsight.platform.ExportShareOutcome {
    val safe = if (zcx.datainsight.platform.export.ShareTextPolicy.isPrebuiltLink(markdown)) {
        markdown
    } else {
        zcx.datainsight.platform.export.ReportSanitizer.sanitize(
            title,
            markdown,
            source = zcx.datainsight.platform.export.SanitizedSource.REPORT,
        ).markdown
    }
    return zcx.datainsight.platform.TextShare.share(context, title, safe)
}

// ------------------------------------------------------------- 选模型

/**
 * 第 2 步的入口：一行显示"这一轮由谁写报告"，点开才是全部可选模型。
 *
 * 为什么用弹窗而不是下拉菜单：每一枚除了名字还要带**来源、明细、就绪与否、未就绪缺哪一样**，
 * 下拉菜单那种窄条装不下这四件，而未就绪的原因恰恰是用户最需要看见的那一句。
 */
@Composable
internal fun ModelPicker(
    choices: List<ModelOption>,
    selectedId: String,
    onSelect: (String) -> Unit,
    onOpenSettings: () -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    val current = choices.firstOrNull { it.id == selectedId }
    val configured = choices.filter { it.channel != null }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(MaterialTheme.shapes.medium)
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.medium)
                .clickable(onClickLabel = "选择模型") { open = true }
                .heightIn(min = 52.dp)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    current?.label ?: ModelSources.RULE_LABEL,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    if (current == null) "还没选：不用模型也能出报告"
                    else "${current.sourceLabel} · ${if (current.ready) "就绪" else "未就绪"}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (current != null && !current.ready) TagChip(text = "未就绪", tone = Tone.WARNING)
            Icon(
                AppIcons.ExpandMore,
                contentDescription = "展开模型清单",
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        /* 未就绪的原因就地念一遍：不用点开弹窗也知道这一轮为什么不会打模型。 */
        if (current != null && !current.ready) {
            Text(
                current.blockedReason ?: "这一枚还没就绪，原因没读到",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
        if (configured.isEmpty()) {
            Text(
                "还没配好任何模型来源。可以先用「不使用 AI 模型」出报告；要用真模型，去设置页「模型接入」" +
                    "存一把 API Key、登录 Step Studio，或打开 AMOO——三者可以同时配好。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedButton(onClick = onOpenSettings, modifier = Modifier.fillMaxWidth()) {
                Text("去设置接入模型")
            }
        }
    }
    if (open) {
        ModelPickerDialog(
            choices = choices,
            selectedId = selectedId,
            onSelect = { id ->
                open = false
                onSelect(id)
            },
            onOpenSettings = {
                open = false
                onOpenSettings()
            },
            onDismiss = { open = false },
        )
    }
}

/** 全部可选模型：按纯层给出的顺序平铺，来源用标签区分，未就绪的写明缺哪一样。 */
@Composable
private fun ModelPickerDialog(
    choices: List<ModelOption>,
    selectedId: String,
    onSelect: (String) -> Unit,
    onOpenSettings: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("选模型（这一轮由谁写报告）") },
        text = {
            Column(
                Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    "这里只列已经配置好的后端模型；点一枚即可用于本轮报告。不使用 AI 模型是不调用模型的确定性选项。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                val ready = choices.filter { it.ready }
                val blocked = choices.filterNot { it.ready }
                for (option in ready) {
                    val selected = option.id == selectedId
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .clip(MaterialTheme.shapes.medium)
                            .background(
                                if (selected) MaterialTheme.colorScheme.primaryContainer
                                else MaterialTheme.colorScheme.surfaceContainerLow,
                            )
                            .clickable(onClickLabel = "选择 ${option.label}") { onSelect(option.id) }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                option.label,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.weight(1f),
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                            TagChip(text = option.sourceLabel, tone = Tone.INFO)
                            if (selected) {
                                Icon(
                                    AppIcons.Check,
                                    contentDescription = "当前选中",
                                    tint = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                        Text(
                            option.detail,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                if (blocked.isNotEmpty()) {
                    Text(
                        "未就绪（不计入可选模型）",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    for (option in blocked) {
                        Text(
                            "${option.label}：${option.blockedReason ?: "原因没读到"}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onOpenSettings) { Text("去设置接入模型") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("关闭") } },
    )
}

// -------------------------------------------------------------- E2E 加密分享对话框






