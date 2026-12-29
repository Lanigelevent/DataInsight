package zcx.datainsight.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import android.content.ClipData
import android.widget.Toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.platform.ShareCrypto
import zcx.datainsight.platform.WorkflowErrors

@Composable
internal fun EncryptedShareDialog(
    title: String,
    markdown: String,
    onDismiss: () -> Unit,
    onShareText: ((String, String) -> Unit)? = null,
    sanitizeReport: (suspend (String, String) -> zcx.datainsight.platform.export.SanitizedReportDocument)? = null,
) {
    var passphrase by remember { mutableStateOf("") }
    var shareUrl by remember { mutableStateOf<String?>(null) }
    var urlCopied by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()

    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("加密分享") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (shareUrl == null) {
                    EncryptedSharePassphrase(
                        passphrase = passphrase,
                        enabled = !busy,
                        onPassphrase = { passphrase = it },
                    )
                } else {
                    Text(
                        "加密完成。把下面的链接发给接收者，再另开渠道告诉 ta 口令。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    // 口令提示（不复制进口令，只提醒）
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            "口令：$passphrase",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSecondaryContainer,
                            modifier = Modifier.padding(12.dp),
                        )
                    }
                    // 链接（可复制）
                    OutlinedTextField(
                        value = shareUrl!!,
                        onValueChange = {},
                        readOnly = true,
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    EncryptedShareLinkActions(
                        urlCopied = urlCopied,
                        onCopy = {
                            scope.launch {
                                clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("加密分享链接", shareUrl!!)))
                                urlCopied = true
                            }
                        },
                        onShare = {
                            val callback = onShareText
                            if (callback == null) shareMarkdown(context, title, shareUrl!!)
                            else callback(title, shareUrl!!)
                        },
                    )
                }
            }
        },
        confirmButton = {
            if (shareUrl == null) {
                TextButton(
                    onClick = {
                        if (busy) return@TextButton
                        busy = true
                        scope.launch {
                            try {
                                val safe = sanitizeReport?.invoke(title, markdown)
                                    ?: zcx.datainsight.platform.export.ReportSanitizer.sanitize(
                                        title,
                                        markdown,
                                        source = zcx.datainsight.platform.export.SanitizedSource.REPORT,
                                    )
                                val payload = withContext(Dispatchers.Default) {
                                    ShareCrypto.encrypt(safe.markdown, passphrase, safe.title)
                                }
                                shareUrl = ShareCrypto.buildShareUrl(payload, safe.title)
                            } catch (e: Exception) {
                                WorkflowErrors.report(
                                    workflow = "SHARE_LINK",
                                    stage = "encrypt",
                                    cause = null,
                                    userMessage = "加密失败：${e.message ?: e.javaClass.simpleName}",
                                    code = "ENCRYPT_FAILED",
                                    nextStep = "换一个口令或稍后重试。",
                                    fields = mapOf("causeType" to e.javaClass.simpleName),
                                )
                                Toast.makeText(context, "加密失败：${e.message}", Toast.LENGTH_SHORT).show()
                            } finally {
                                busy = false
                            }
                        }
                    },
                    enabled = passphrase.isNotEmpty() && !busy,
                ) { Text(if (busy) "加密中…" else "加密") }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("关闭") }
        },
    )
}

/**
 * 加密分享对话框（D5-T-201）。
 *
 * 两步流程：
 *   1. 用户输入口令 → 点「加密」→ 生成分享链接
 *   2. 链接出现后 → 可复制链接 / 可分享链接 / 口令显示在界面上提醒用户另通道告知
 *
 * 口令只在内存中，关闭对话框即丢弃——不落盘、不进日志、不进剪贴板（剪贴板只放链接）。
 */
/** 加密链接的两颗按钮（复制 / 分享）：从对话框体搬出，体只留读数与分支。 */
@Composable
private fun EncryptedShareLinkActions(
    urlCopied: Boolean,
    onCopy: () -> Unit,
    onShare: () -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onClick = onCopy) { Text(if (urlCopied) "已复制" else "复制链接") }
        TextButton(onClick = onShare) { Text("分享链接") }
    }
}

/** 口令那一格（说明 + 输入）：从对话框体搬出，体只挑分支。 */
@Composable
private fun EncryptedSharePassphrase(passphrase: String, enabled: Boolean, onPassphrase: (String) -> Unit) {
    Text(
        "设置一个口令，报告将用 AES-256-GCM 加密。口令不会进入链接——你需要另开渠道告诉接收者。",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    OutlinedTextField(
        value = passphrase,
        onValueChange = onPassphrase,
        label = { Text("口令") },
        singleLine = true,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth(),
    )
}
