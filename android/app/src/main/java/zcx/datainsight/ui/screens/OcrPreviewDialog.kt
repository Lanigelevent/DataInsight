package zcx.datainsight.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import zcx.datainsight.platform.OcrPreview

/**
 * 数据集页的 OCR 动作集合。
 *
 * 收成**一个 prop** 而不是摊成七个参数，是为了让"这一组动作属于同一件事（这一轮识别）"
 * 在签名上就看得出来——七个散参数最容易发生的就是接错一根（把 onConfirm 接到 onDismiss 上，
 * 界面上看不出来，点一下才发现这张图白读了）。
 */
data class OcrActions(
    val recognize: (android.net.Uri, Boolean) -> Unit,
    val onCell: (Int, Int, String) -> Unit,
    val onHeader: (Int, String) -> Unit,
    val onRawText: (String) -> Unit = {},
    val onAddRow: () -> Unit,
    val onRemoveRow: (Int) -> Unit,
    val onConfirm: () -> Unit,
    val onConfirmProse: () -> Unit = {},
    val onConfirmMixed: () -> Unit = {},
    val onDismiss: () -> Unit,
)

/**
 * 识别结果的**可编辑预览**（D3-D-056 第 4 条：不点确认就不进数据集）。
 *
 * 三件事必须在同一屏上说清，缺一件这个对话框就只是装饰：
 *   ① 每一格都能改（含表头）——OCR 把"销售额"读成"销 售 额"是常事；
 *   ② **哪几格机器自己都不信**要看得见（未确认格有底色），且右下角实时报还剩几格没管；
 *   ③ 确认按钮的话术不许假装"已经核对过了"——还有未确认格时它写的是「仍按现在的内容导入」，
 *      一个都没剩才写「导入」。
 *
 * 行数不设上限也不截断：截断会把"这一行没读到"藏起来，用户以为表就是这么大。
 */
/** 预览里的六个动作（与 OcrActions 同名同签名，便于原样转发）。 */
data class OcrPreviewActions(
    val onCell: (row: Int, col: Int, String) -> Unit = { _, _, _ -> },
    val onHeader: (col: Int, String) -> Unit = { _, _ -> },
    val onRawText: (String) -> Unit = {},
    val onAddRow: () -> Unit = {},
    val onRemoveRow: (row: Int) -> Unit = {},
    val onConfirm: () -> Unit = {},
    val onConfirmProse: () -> Unit = {},
    val onConfirmMixed: () -> Unit = {},
    val onDismiss: () -> Unit = {},
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OcrPreviewDialog(
    preview: OcrPreview,
    actions: OcrPreviewActions,
) {
    val onCell = actions.onCell
    val onHeader = actions.onHeader
    val onRawText = actions.onRawText
    val onAddRow = actions.onAddRow
    val onRemoveRow = actions.onRemoveRow
    val onConfirm = actions.onConfirm
    val onConfirmProse = actions.onConfirmProse
    val onConfirmMixed = actions.onConfirmMixed
    val onDismiss = actions.onDismiss
    val left = preview.unconfirmed()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("识别结果预览") },
        text = {
            Column(
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth().heightIn(max = 520.dp).imePadding().verticalScroll(rememberScrollState()),
            ) {
                Text(
                    "来源 ${preview.source} · ${preview.columns} 列 × ${preview.rows.size} 行 · " +
                        if (left > 0) "$left 格未确认" else "没有未确认的格",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                for (note in preview.notes) {
                    Text(note, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.tertiary)
                }
                Text(
                    "可先修正识别文字，再选择作为正文、表格或混合材料导入；三类内容都会进入同一分析链。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                TextField(
                    value = preview.rawText,
                    onValueChange = onRawText,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("识别出的文字（可编辑）") },
                    minLines = 3,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.fillMaxWidth()) {
                    preview.header.forEachIndexed { col, value ->
                        OcrCell(value, Modifier.weight(1f)) { text -> onHeader(col, text) }
                    }
                }
                preview.rows.forEachIndexed { rowIndex, row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.fillMaxWidth()) {
                        row.forEachIndexed { col, value ->
                            OcrCell(
                                value,
                                Modifier.weight(1f),
                                preview.uncertain.getOrNull(rowIndex)?.getOrNull(col) == true,
                            ) { text -> onCell(rowIndex, col, text) }
                        }
                        TextButton(onClick = { onRemoveRow(rowIndex) }) { Text("删行") }
                    }
                }
                OutlinedButton(onClick = onAddRow, modifier = Modifier.fillMaxWidth()) { Text("补一行") }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Button(onClick = onConfirm) {
                        Text(if (left > 0) "仍按现在的内容导入" else "作为表格导入")
                    }
                    TextButton(onClick = onConfirmProse, enabled = preview.rawText.isNotBlank()) {
                        Text("作为正文导入")
                    }
                    TextButton(onClick = onConfirmMixed, enabled = preview.rawText.isNotBlank()) {
                        Text("作为混合材料导入")
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("放弃这张图") } },
    )
}

/**
 * 一格的编辑器。`weight` 由**调用方**（在 `RowScope` 里）算好传进来：
 * 这个函数自己不在 RowScope 里，直接写 `Modifier.weight(1f)` 编译不过（本批红过一次）。
 */
@Composable
private fun OcrCell(value: String, modifier: Modifier = Modifier, uncertain: Boolean = false, onChange: (String) -> Unit) {
    TextField(
        value = value,
        onValueChange = onChange,
        singleLine = false,
        modifier = if (uncertain) {
            modifier.background(zcx.datainsight.ui.AppTheme.colors.ocrUncertain, RoundedCornerShape(6.dp))
        } else {
            modifier
        },
        colors = TextFieldDefaults.colors(
            focusedContainerColor = Color.Transparent,
            unfocusedContainerColor = Color.Transparent,
            focusedIndicatorColor = Color.Transparent,
            unfocusedIndicatorColor = Color.Transparent,
        ),
        textStyle = MaterialTheme.typography.bodySmall.copy(fontWeight = if (uncertain) FontWeight.Bold else FontWeight.Normal),
    )
}
