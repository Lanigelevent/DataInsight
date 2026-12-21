package zcx.datainsight.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.export.SanitizationSummary
import zcx.datainsight.platform.export.SharePreviewState

/**
 * 格式选择：报告与数据集各有一张矩阵（[ExportFormat.report] / [ExportFormat.dataset]）。
 *
 * 不可选的格式仍列出来并写明原因（比如报告没有数据集时导不了 CSV），
 * 不做"点下去才报错"的暗门。
 */
@Composable
fun FormatPickerDialog(
    title: String,
    formats: List<ExportFormat>,
    enabled: (ExportFormat) -> Boolean = { true },
    onPick: (ExportFormat) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(
                Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                for (format in formats) {
                    val usable = enabled(format)
                    /* A-1 与 A-6 在这一行上是同根：原来两种状态**都是 TextButton**，不可选那支吃
                     * Material3 的禁用内容色（`onSurface` 的 38% alpha）——走查实测标题 CSV **3.03**、
                     * TSV **2.93**，比它自己那句说明「数据表，UTF-8 带 BOM」的 **5.79** 还低，
                     * 主次倒挂就是这么来的；而"看着是一颗按钮、点下去没反应"正是 A-6 抱怨的形状。
                     * 现在按**有没有动作**分两形：能导的才是按钮（标题显式走 primary，弹层容器上
                     * 暗色 6.52 / 浅色 5.55，都高于说明行的 5.83 / 5.13）；不能导的是普通一行
                     * （标题与说明同为 onSurfaceVariant，层级交给字号与字重，而不是"灰到看不清"），
                     * 原因照旧写在同一行里——这是 C-2 立的范式：禁用一律带"为什么"和"怎么才能"。 */
                    val noteText = if (usable) format.note else "当前内容导不了 ${format.label}：${format.note}"
                    if (usable) {
                        TextButton(
                            onClick = { onPick(format) },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(Modifier.fillMaxWidth()) {
                                Text(
                                    "${format.label}（.${format.extension}）",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.fillMaxWidth(),
                                )
                                Text(
                                    noteText,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    } else {
                        Column(Modifier.fillMaxWidth()) {
                            Text(
                                "${format.label}（.${format.extension}）",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Text(
                                noteText,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}

/**
 * 导出回执：文件名、大小、张数，以及「保存到…」（系统选择器）与「分享」（系统面板）。
 *
 * `file` 只在本机私有目录里，界面不显示路径——用户选的是保存位置，不是应用的内部结构。
 */
/** 导出回执的读数面（四格一起给：文件名/大小 × 进行中 × 已保存 × 失败）。 */
data class ExportFileUi(
    val export: ExportFileResult,
    val saving: Boolean,
    val saved: Boolean,
    val error: String?,
)

/** 导出回执的三件动作。 */
data class ExportFileActions(
    val onSave: (Uri) -> Unit = {},
    val onShare: () -> Unit = {},
    val onDismiss: () -> Unit = {},
)

@Composable
fun ExportFileDialog(
    ui: ExportFileUi,
    actions: ExportFileActions,
) {
    val export = ui.export
    val saving = ui.saving
    val saved = ui.saved
    val error = ui.error
    val onSave = actions.onSave
    val onShare = actions.onShare
    val onDismiss = actions.onDismiss
    // SAF：让系统决定落点；mime 由格式矩阵给，文件名带扩展名。
    val launcher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument(export.mime),
    ) { uri -> if (uri != null) onSave(uri) }
    val label = ExportFormat.byId(export.format)?.label ?: export.format.uppercase()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("已生成 $label 文件") },
        text = {
            Column(
                Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    export.filename,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TagChip(text = export.sizeLabel)
                    TagChip(text = label, tone = Tone.INFO)
                    if (export.sheets.isNotEmpty()) {
                        TagChip(text = "工作表：${export.sheets.joinToString(" / ")}")
                    }
                }
                /* MA-3.2：回执必须说清脱敏到什么程度。这几行由 ExportFileResult.safetyLines 单处给出
                 * （作用域、原文数据、不保证匿名都在里面），界面不再自己拼第二份说法。 */
                for (line in export.safetyLines) {
                    if (line == SanitizationSummary.RawDataNote) {
                        NoteBanner(line)
                    } else {
                        Text(
                            line,
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                if (export.preview.isNotBlank()) {
                    Text(
                        "内容预览（已脱敏）",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(max = 140.dp)
                            .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.small)
                            .verticalScroll(rememberScrollState())
                            .padding(10.dp),
                    ) {
                        Text(
                            export.preview,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                if (saved) {
                    NoteBanner("已保存到你选的位置。")
                } else {
                    NoteBanner("「保存到…」由系统选择器决定位置；「分享」不申请存储权限，只把这一个文件交给接收方。")
                }
                if (error != null) {
                    ErrorBanner(message = error)
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { launcher.launch(export.filename) },
                enabled = !saving,
            ) {
                Icon(Icons.Filled.Download, contentDescription = null, modifier = Modifier.padding(end = 4.dp))
                Text(if (saving) "保存中…" else if (saved) "另存到…" else "保存到…")
            }
        },
        dismissButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                TextButton(onClick = onShare) { Text("分享") }
                TextButton(onClick = onDismiss) { Text("关闭") }
            }
        },
    )
}

/**
 * 分享前预览（MA-3.2）：先给读数与已脱敏片段，确认后才把整份交给系统分享面板。
 *
 * 片段来自脱敏后的正文；这里不出现原文，也不出现"匿名"承诺——边界句与回执同源。
 */
@Composable
fun SharePreviewDialog(
    preview: SharePreviewState,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("分享前预览") },
        text = {
            Column(
                Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    preview.title,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(
                    preview.summary.headline,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(
                    preview.summary.caveat,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (preview.snippet.isNotBlank()) {
                    Text(
                        "已脱敏内容（片段）",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.small)
                            .padding(10.dp),
                    ) {
                        Text(
                            preview.snippet,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    Text(
                        "这份内容没有正文，只分享标题。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text("分享") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消") }
        },
    )
}
