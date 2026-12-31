package zcx.datainsight.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import zcx.datainsight.AppUiState
import zcx.datainsight.LocalModelChoice
import zcx.datainsight.platform.agent.LocalModelStatus
import zcx.datainsight.ui.ChoiceChip
import zcx.datainsight.ui.ErrorBanner
import zcx.datainsight.ui.KeyValueList

/** 本机模型细节：目录选择、下载校验状态与常驻内存释放。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun LocalModelPanel(state: AppUiState, actions: SettingsActions) {
    LaunchedEffect(Unit) { actions.onRefreshLocalModel() }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val selected = state.localModels.firstOrNull { it.selected }
        KeyValueList(
            listOf(
                "模型" to (selected?.let { "${it.name}（${it.id}）" } ?: state.selectedLocalModelId.ifBlank { "正在读取模型目录" }),
                "状态" to (state.localModelStatus?.wording() ?: "还没读过本机状态"),
                "常驻" to when {
                    !state.localModelReady -> "未就绪（下载并校验后可常驻）"
                    state.localModelLoaded -> "已加载（分析与追问复用同一份权重）"
                    else -> "未加载（首次本机分析时加载）"
                },
            ),
        )
        LocalModelChoices(state.localModels, actions.onSelectLocalModel)
        Text(
            "模型不随包；下载后逐文件 sha256 校验，失败不写就绪标记。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            "本机 4B 适合离线简略报告；复杂推理、表格算术与长文档建议优先使用服务商 API 或 Step Studio（不会自动切换）。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (state.localModelBusy) {
            Text(
                state.localModelProgress.ifBlank { "正在下载…" },
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (!state.localModelReady) {
            LocalModelDownloadButton(state, actions)
        }
        if (state.localModelReady && state.localModelLoaded) {
            TextButton(onClick = actions.onReleaseLocalModel, modifier = Modifier.fillMaxWidth()) {
                Text("释放本机模型内存")
            }
        }
        state.localModelError?.let { ErrorBanner(message = it) }
    }
}

@Composable
private fun LocalModelDownloadButton(state: AppUiState, actions: SettingsActions) {
    val insufficientRam = state.localModelStatus is LocalModelStatus.InsufficientRam
    Button(
        onClick = actions.onDownloadLocalModel,
        enabled = !state.localModelBusy && !insufficientRam,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            when {
                insufficientRam -> "内存不足，请换用更小的模型"
                state.localModelError != null -> "重试下载"
                else -> "下载并校验"
            },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LocalModelChoices(models: List<LocalModelChoice>, onSelect: (String) -> Unit) {
    if (models.size <= 1) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (model in models) {
            val mb = model.totalBytes / (1024L * 1024L)
            ChoiceChip(
                label = "${model.name} · ${mb}MB${if (model.recommended) " · 推荐" else ""}${if (model.ready) "" else "（未下载）"}",
                selected = model.selected,
                onClick = { onSelect(model.id) },
            )
        }
    }
}
