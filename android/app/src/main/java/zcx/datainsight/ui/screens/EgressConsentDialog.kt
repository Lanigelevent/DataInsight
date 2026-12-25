package zcx.datainsight.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import zcx.datainsight.platform.agent.EgressPrompt

/** 外发同意确认：展示接收地址、脱敏命中数、是否含样本行与脱敏后的内容节选；默认不发送，用户明确同意才继续。 */
@Composable
internal fun EgressConsentDialog(prompt: EgressPrompt?, onDecision: (Boolean) -> Unit) {
    val current = prompt ?: return
    val preview = current.preview
    AlertDialog(
        onDismissRequest = { onDecision(false) },
        title = { Text("确认发送到外部服务") },
        text = {
            Column(Modifier.fillMaxWidth().heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                Text(
                    "这一轮会把材料发送给「${preview.channel.label}」：${preview.destination}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    "发送前已自动脱敏 ${preview.masked} 处；" +
                        if (preview.includesSampleRows) "本次包含少量数据样本行。" else "本次不含数据样本行。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(12.dp))
                Text("以下为将要发送内容（已脱敏）的节选：", style = MaterialTheme.typography.labelMedium)
                Spacer(Modifier.height(6.dp))
                Text(
                    preview.text.take(1600),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onDecision(true) }) { Text("同意并继续") }
        },
        dismissButton = {
            TextButton(onClick = { onDecision(false) }) { Text("取消") }
        },
    )
}
