package zcx.datainsight.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.ProviderBilling
import zcx.datainsight.platform.agent.ProviderCatalog
import zcx.datainsight.platform.agent.ProviderInput

/** 字段与 Key 动作（三级）：整份编辑都在这一层，关掉就回到卡里。 */
@Composable
internal fun ProviderEditorDialog(state: AppUiState, actions: ApiKeyActions, onDismiss: () -> Unit) {
    /* 表单念的是**正在编辑那一份档案**，不是 state.accessBase/accessModel——
     * 后两者是读数面（这一轮选中的那一枚），两组字段各说各的事，混用会出现
     * "我改的是 A，框里显示的却是 B"。 */
    val editing = state.keyProfiles.firstOrNull { it.id == state.editingProfileId }
    val provider = ProviderCatalog.of(state.editingProfileId)
    val showKeyField = provider?.requiresKey != false || provider.keyOptional == true
    val accessText = MaterialTheme.typography.bodySmall
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    var accessBase by remember(state.editingProfileId, editing?.baseUrl) {
        mutableStateOf(editing?.baseUrl ?: provider?.baseUrl.orEmpty())
    }
    var accessModel by remember(state.editingProfileId, editing?.model) {
        mutableStateOf(editing?.model ?: provider?.defaultModel.orEmpty())
    }
    var accessLabel by remember(state.editingProfileId, editing?.label) {
        mutableStateOf(editing?.label ?: provider?.label.orEmpty())
    }
    var keyInput by remember(state.editingProfileId) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(
                when {
                    editing != null -> KeyProfiles.labelOf(editing)
                    provider != null -> provider.label
                    else -> "自定义接入"
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        },
        text = {
            Column(
                Modifier.fillMaxWidth().heightIn(max = 520.dp).imePadding().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    when {
                        editing != null -> "正在编辑：${KeyProfiles.labelOf(editing)}（已保存过，改完再存一次）"
                        provider != null -> "这套默认值来自 ${provider.label}；可以直接改。"
                        else -> "填名字 / 地址 / 模型名；Key 单独存。"
                    },
                    style = accessText,
                    color = muted,
                )
                if (provider != null) {
                    Text(
                        if (provider.billing == ProviderBilling.PLAN) {
                            "接入方式：${provider.billing.label}。Plan 与按量付费使用不同端点与专属 Key，不能混用。"
                        } else {
                            "接入方式：${provider.billing.label}。"
                        },
                        style = accessText,
                        color = muted,
                    )
                }
                ProviderKeySection(
                    state = state,
                    editing = editing,
                    showKeyField = showKeyField,
                    keyInput = keyInput,
                    onKeyInput = { keyInput = it },
                )
                AccessActionsRow(
                    state = state,
                    actions = actions,
                    baseUrl = accessBase,
                    model = accessModel,
                    showKeyField = showKeyField,
                    keyInput = { keyInput },
                    onKeySaved = { keyInput = "" },
                )
                AccessFeedback(state, onPick = { accessModel = ProviderInput.normalize(it) })
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                OutlinedTextField(
                    value = accessLabel,
                    onValueChange = { accessLabel = it },
                    label = { Text("名字（可选，便于分辨几把 Key）") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = accessBase,
                    onValueChange = { accessBase = ProviderInput.normalize(it) },
                    label = { Text("服务地址（http/https）") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = accessModel,
                    onValueChange = { accessModel = ProviderInput.normalize(it) },
                    label = { Text("模型名") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Text,
                        capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { actions.onSaveAccess(state.editingProfileId, accessLabel, accessBase, accessModel) },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("保存接入配置") }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("完成") } },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AccessActionsRow(
    state: AppUiState,
    actions: ApiKeyActions,
    baseUrl: String,
    model: String,
    showKeyField: Boolean,
    keyInput: () -> String,
    onKeySaved: () -> Unit,
) {
    /* 三颗动作键用 FlowRow：窄屏时整颗换行，而不是把最后一颗挤成竖排单字
     * （与报告卡「带走」那一排同一口径，2026-11-13 已立案过一次）。 */
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (showKeyField) {
            OutlinedButton(
                onClick = {
                    actions.onSaveModelKey(state.editingProfileId, keyInput()) { saved ->
                        if (saved) onKeySaved()
                    }
                },
            ) { Text("保存这把 Key") }
        }
        OutlinedButton(
            onClick = { actions.onTestModelAccess(state.editingProfileId, baseUrl, model, keyInput()) },
            enabled = !state.accessTesting,
        ) { Text("测试连接") }
        OutlinedButton(
            onClick = { actions.onFetchModelList(state.editingProfileId, baseUrl, keyInput()) },
            enabled = !state.accessTesting,
        ) { Text("获取模型列表") }
        if (showKeyField) {
            TextButton(onClick = { actions.onClearModelKey(state.editingProfileId) }) { Text("清除已存 Key") }
        }
    }
}

@Composable
private fun AccessFeedback(state: AppUiState, onPick: (String) -> Unit) {
    val accessText = MaterialTheme.typography.bodySmall
    val accessErrorColor = MaterialTheme.colorScheme.error
    state.keyNotice?.let { Text(it, style = accessText) }
    listOfNotNull(state.keyError, state.accessError).forEach {
        Text(it, style = accessText, color = accessErrorColor)
    }
    state.accessTestNotice?.let { Text(it, style = accessText) }
    if (state.accessSaved) Text("已保存：到分析页「选模型」那一步就能挑到它。", style = accessText)
    /* 实时回执才有资格进界面：这一列表除了 GET /models 的回包没有第二个出处，
       空表就说"还没问过"，不摆一份写死的"常用模型"顶位。 */
    Text(
        if (state.modelOptions.isEmpty()) "模型清单：还没问过（点「测试连接」或「获取模型列表」拿实时回执）"
        else "模型清单（实时回执 ${state.modelOptions.size} 个，点一下就填进上面那栏）",
        style = accessText,
    )
    Column(
        Modifier.fillMaxWidth().heightIn(max = 220.dp).verticalScroll(rememberScrollState()),
    ) {
        state.modelOptions.take(24).forEach { name ->
            TextButton(onClick = { onPick(name) }, modifier = Modifier.fillMaxWidth()) {
                Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
