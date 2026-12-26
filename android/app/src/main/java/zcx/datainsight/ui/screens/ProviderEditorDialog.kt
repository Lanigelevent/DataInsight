package zcx.datainsight.ui.screens

import android.content.Context
import android.view.inputmethod.InputMethodManager
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.util.Locale
import kotlinx.coroutines.delay
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.agent.CredentialRules
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.ModelCategory
import zcx.datainsight.platform.agent.ModelDirectory
import zcx.datainsight.platform.agent.ModelEntry
import zcx.datainsight.platform.agent.ModelOrigin
import zcx.datainsight.platform.agent.OfficialModelCatalog
import zcx.datainsight.platform.agent.ProviderBilling
import zcx.datainsight.platform.agent.ProviderCatalog
import zcx.datainsight.platform.agent.ProviderInput
import zcx.datainsight.platform.agent.QwenAccessMode
import zcx.datainsight.platform.agent.QwenEndpointRules
import zcx.datainsight.platform.agent.TokenPlanDocs
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.ui.StatusPill
import zcx.datainsight.ui.Tone

/** 字段与 Key 动作（三级）：整份编辑都在这一层，关掉就回到卡里。 */
@Suppress("CyclomaticComplexMethod")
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
    var pickerOpen by remember(state.editingProfileId) { mutableStateOf(false) }
    var localError by remember(state.editingProfileId) { mutableStateOf<String?>(null) }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    val view = LocalView.current
    val context = LocalContext.current
    val inputMethod = remember(context) {
        context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    }
    fun hideIme() {
        focusManager.clearFocus(force = true)
        keyboard?.hide()
        inputMethod?.hideSoftInputFromWindow(view.windowToken, 0)
    }
    /* 选择弹层关闭时焦点可能回落到编辑弹窗里的第一个输入框并重新弹出 IME；
     * 等弹层窗口退场后再强制收一次焦点与键盘，让主弹窗恢复完整高度。 */
    LaunchedEffect(pickerOpen) {
        if (!pickerOpen) {
            delay(250)
            hideIme()
        }
    }

    val isQwen = provider?.id?.startsWith("qwen") == true ||
        QwenEndpointRules.modeForEndpoint(accessBase) != null
    val catalogFresh = state.modelCatalogBase.isBlank() || state.modelCatalogBase == accessBase.trim()
    val modelEntries: List<ModelEntry> = if (catalogFresh) {
        state.modelEntries.ifEmpty { state.modelOptions.map { id -> ModelEntry(id = id) } }
    } else {
        emptyList()
    }
    val qwenMode = if (isQwen) QwenEndpointRules.modeForEndpoint(accessBase) else null
    val qwenMismatch = isQwen && keyInput.isNotBlank() && QwenEndpointRules.mismatch(keyInput, accessBase)

    fun pickQwenMode(mode: QwenAccessMode) {
        val oldLabel = accessLabel
        val known = listOf("qwen", "qwen-token-plan", "qwen-coding-plan")
            .mapNotNull { ProviderCatalog.of(it)?.label }
        accessBase = mode.baseUrl
        if (oldLabel.isBlank() || oldLabel == provider?.label || oldLabel in known) {
            val target = when (mode) {
                QwenAccessMode.PAY_AS_YOU_GO -> "qwen"
                QwenAccessMode.TOKEN_PLAN -> "qwen-token-plan"
                QwenAccessMode.CODING_PLAN -> "qwen-coding-plan"
            }
            accessLabel = ProviderCatalog.of(target)?.label.orEmpty()
        }
        localError = null
    }

    fun draftBase(): String = ProviderInput.normalize(accessBase)
    fun draftModel(): String = ProviderInput.normalize(accessModel)

    fun validateDraft(requireModel: Boolean): Boolean {
        val base = draftBase()
        val model = draftModel()
        val check = CredentialRules.check(base, if (model.isBlank()) "probe" else model, keyInput)
        val known = modelEntries.firstOrNull { it.id == model }
        localError = when {
            base.isBlank() -> "先填服务地址"
            requireModel && model.isBlank() -> "先填模型名"
            check.addressReason != null -> check.addressReason
            check.modelReason != null -> check.modelReason
            known != null && !known.selectable ->
                "这枚是${known.category.label}模型：当前应用只支持文本对话调用，不能选作报告模型。"
            qwenMismatch -> "Qwen Key 与端点类型不匹配：按量付费、Token Plan、Coding Plan 必须使用各自官方地址。"
            else -> null
        }
        return localError == null
    }

    fun saveAll() {
        if (!validateDraft(requireModel = true)) return
        val base = draftBase()
        val model = draftModel()
        val profileId = state.editingProfileId
        val saveConfig = { actions.onSaveAccess(profileId, accessLabel, base, model) }
        /* 粘贴了新 Key 后直接点主保存：先加密落盘 Key，成功再存配置；
         * 旧界面两件事分开，粘完 Key 点「保存接入配置」会静默丢掉 Key。 */
        if (showKeyField && keyInput.isNotBlank()) {
            actions.onSaveModelKey(profileId, keyInput) { saved ->
                if (saved) {
                    keyInput = ""
                    saveConfig()
                }
            }
        } else {
            saveConfig()
        }
    }

    AlertDialog(
        onDismissRequest = {
            if (pickerOpen) {
                hideIme()
                pickerOpen = false
            } else {
                hideIme()
                onDismiss()
            }
        },
        title = {
            if (pickerOpen) {
                Text("选择模型", style = MaterialTheme.typography.titleMedium)
            } else {
                Text(
                    when {
                        editing != null -> KeyProfiles.labelOf(editing)
                        provider != null -> provider.label
                        else -> "自定义接入"
                    },
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        },
        text = {
            if (pickerOpen) {
                ModelPickerContent(
                    entries = modelEntries,
                    selectedId = accessModel,
                    onPick = { entry ->
                        accessModel = ProviderInput.normalize(entry.id)
                        hideIme()
                        pickerOpen = false
                    },
                )
            } else Column(
                Modifier.fillMaxWidth().heightIn(max = 600.dp).imePadding().verticalScroll(rememberScrollState()),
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
                    val billing = if (isQwen) {
                        when (qwenMode) {
                            QwenAccessMode.PAY_AS_YOU_GO -> ProviderBilling.PAY_AS_YOU_GO
                            QwenAccessMode.TOKEN_PLAN, QwenAccessMode.CODING_PLAN -> ProviderBilling.PLAN
                            null -> ProviderBilling.CUSTOM
                        }
                    } else {
                        provider.billing
                    }
                    Text(
                        if (billing == ProviderBilling.PLAN) {
                            "接入方式：${billing.label}。Plan 与按量付费使用不同端点与专属 Key，不能混用。"
                        } else {
                            "接入方式：${billing.label}。"
                        },
                        style = accessText,
                        color = muted,
                    )
                }
                if (isQwen) {
                    QwenAccessSection(
                        mode = qwenMode,
                        mismatch = qwenMismatch,
                        onPick = ::pickQwenMode,
                    )
                }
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
                ProviderKeySection(
                    state = state,
                    editing = editing,
                    showKeyField = showKeyField,
                    keyInput = keyInput,
                    onKeyInput = { keyInput = it },
                )
                if (showKeyField) {
                    KeyActionsRow(
                        state = state,
                        actions = actions,
                        keyInput = { keyInput },
                        onKeySaved = { keyInput = "" },
                    )
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                ModelSection(
                    state = state,
                    actions = actions,
                    provider = provider,
                    baseUrl = accessBase,
                    keyInput = { keyInput },
                    model = accessModel,
                    onModelChange = { accessModel = ProviderInput.normalize(it) },
                    entries = modelEntries,
                    catalogFresh = catalogFresh,
                    onOpenPicker = {
                        hideIme()
                        pickerOpen = true
                    },
                )
                localError?.let { Text(it, style = accessText, color = MaterialTheme.colorScheme.error) }
                AccessFeedback(state)
                EditorActionRow(
                    state = state,
                    actions = actions,
                    baseUrl = draftBase(),
                    model = draftModel(),
                    keyInput = { keyInput },
                    onSave = {
                        hideIme()
                        saveAll()
                    },
                    validateTest = { validateDraft(requireModel = true) },
                )
            }
        },
        confirmButton = {
            if (pickerOpen) {
                TextButton(onClick = {
                    hideIme()
                    pickerOpen = false
                }) { Text("返回") }
            } else {
                TextButton(onClick = {
                    hideIme()
                    onDismiss()
                }) { Text("完成") }
            }
        },
    )
}

/** Qwen 三类接入方式：地址与计费口径一起切换，避免在清单外手改地址改错配套。 */
@Composable
private fun QwenAccessSection(
    mode: QwenAccessMode?,
    mismatch: Boolean,
    onPick: (QwenAccessMode) -> Unit,
) {
    Text("接入方式（阿里云百炼）", style = MaterialTheme.typography.labelMedium)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        QwenAccessMode.entries.forEach { item ->
            FilterChip(
                selected = mode == item,
                onClick = { onPick(item) },
                label = {
                    Text(
                        when (item) {
                            QwenAccessMode.PAY_AS_YOU_GO -> "按量付费"
                            QwenAccessMode.TOKEN_PLAN -> "Token Plan"
                            QwenAccessMode.CODING_PLAN -> "Coding Plan"
                        },
                    )
                },
            )
        }
    }
    Text(
        "三类接入的端点与专属 Key 不通用；选哪一类，服务地址会自动切到对应官方端点。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    if (mode == null) {
        Text(
            "当前地址不是官方三类端点（自定义代理/网关）：不做配套判定，按你填的地址发送。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    if (mismatch) {
        Text(
            "Qwen Key 与端点类型不匹配：按量付费、Token Plan、Coding Plan 必须使用各自官方地址。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.error,
        )
    }
}

/** Key 动作保持在 Key 栏正下方：保存/清除只针对这一栏，不和模型配置混在一排。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KeyActionsRow(
    state: AppUiState,
    actions: ApiKeyActions,
    keyInput: () -> String,
    onKeySaved: () -> Unit,
) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        OutlinedButton(
            onClick = {
                actions.onSaveModelKey(state.editingProfileId, keyInput()) { saved ->
                    if (saved) onKeySaved()
                }
            },
            enabled = !state.accessTesting,
        ) { Text("保存这把 Key") }
        TextButton(onClick = { actions.onClearModelKey(state.editingProfileId) }) { Text("清除已存 Key") }
    }
}

/** 模型选择区：字段 → 获取按钮 → 搜索与清单 → 来源说明；清单不再压在 Key 动作上面。 */
@Composable
private fun ModelSection(
    state: AppUiState,
    actions: ApiKeyActions,
    provider: zcx.datainsight.platform.agent.ModelProvider?,
    baseUrl: String,
    keyInput: () -> String,
    model: String,
    onModelChange: (String) -> Unit,
    entries: List<ModelEntry>,
    catalogFresh: Boolean,
    onOpenPicker: () -> Unit,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val officialAvailable = officialCatalogAvailable(provider, baseUrl)
    val selected = entries.firstOrNull { it.id == model }
    OutlinedTextField(
        value = model,
        onValueChange = onModelChange,
        label = { Text("模型名") },
        singleLine = true,
        keyboardOptions = KeyboardOptions(
            keyboardType = KeyboardType.Text,
            capitalization = KeyboardCapitalization.None,
            autoCorrectEnabled = false,
        ),
        modifier = Modifier.fillMaxWidth(),
    )
    if (selected != null) {
        val meta = modelMetaLine(selected)
        Text(
            buildString {
                append("已选：${selected.name} · ${selected.originLabel()}")
                if (selected.category != ModelCategory.CHAT) append(" · ${selected.category.label}模型")
                if (meta.isNotBlank()) append(" · $meta")
            },
            style = MaterialTheme.typography.labelSmall,
            color = muted,
        )
        entryNote(selected)?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = muted) }
        if (!selected.selectable) {
            Text(
                "这枚是${selected.category.label}模型：当前应用只支持文本对话调用，不能选作报告模型。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(
            onClick = { actions.onFetchModelList(state.editingProfileId, baseUrl, keyInput()) },
            enabled = !state.accessTesting,
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
        ) {
            Text(if (state.accessTesting) "正在获取…" else "获取模型列表", maxLines = 1)
        }
        if (officialAvailable) {
            OutlinedButton(
                onClick = { actions.onFetchOfficialModels(state.editingProfileId, baseUrl) },
                enabled = !state.accessTesting,
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
            ) {
                Text(if (state.accessTesting) "正在获取…" else "获取官方目录", maxLines = 1)
            }
        }
    }
    ModelCatalogSummary(
        providerId = provider?.id,
        baseUrl = baseUrl,
        state = state,
        catalogFresh = catalogFresh,
        entries = entries,
    )
    if (entries.isNotEmpty()) {
        OutlinedButton(onClick = onOpenPicker, modifier = Modifier.fillMaxWidth()) {
            Icon(AppIcons.ViewList, contentDescription = null, modifier = Modifier.size(18.dp))
            Text("浏览并选择模型（共 ${entries.size} 个）")
        }
    }
}

/** 同一弹窗里的模型选择步骤：搜索在顶部、清单是唯一可滚动区，选中即回编辑。 */
@Composable
private fun ModelPickerContent(
    entries: List<ModelEntry>,
    selectedId: String,
    onPick: (ModelEntry) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    val filtered = remember(entries, query) { ModelDirectory.filter(entries, query) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            label = { Text("搜索模型（ID/名称/能力）") },
            singleLine = true,
            leadingIcon = { Icon(AppIcons.Search, contentDescription = null, modifier = Modifier.size(18.dp)) },
            trailingIcon = {
                if (query.isNotEmpty()) {
                    IconButton(onClick = { query = "" }) {
                        Icon(AppIcons.Close, contentDescription = "清空模型搜索", modifier = Modifier.size(18.dp))
                    }
                }
            },
            modifier = Modifier.fillMaxWidth(),
        )
        Text(
            "显示 ${filtered.size} / 共 ${entries.size} 个；点一枚即填入模型名",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (filtered.isEmpty()) {
            Text(
                "没有匹配的模型；换个关键词，或点「返回」后直接手动输入模型名。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            val live = entries.count { ModelOrigin.LIVE in it.origins }
            val docs = entries.count { ModelOrigin.DOCUMENTED in it.origins }
            val official = entries.count { ModelOrigin.OFFICIAL in it.origins }
            val parts = listOfNotNull(
                live.takeIf { it > 0 }?.let { "实时 $it" },
                docs.takeIf { it > 0 }?.let { "官方文档 $it" },
                official.takeIf { it > 0 }?.let { "模型目录 $it" },
            ).joinToString(" · ")
            if (parts.isNotBlank()) {
                Text(
                    "来源：$parts（按 ID 去重合并）",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            LazyColumn(
                modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                items(filtered, key = { it.id }) { entry ->
                    ModelRow(entry = entry, selected = entry.id == selectedId, onPick = { onPick(entry) })
                }
            }
        }
    }
}

@Composable
private fun ModelCatalogSummary(
    providerId: String?,
    baseUrl: String,
    state: AppUiState,
    catalogFresh: Boolean,
    entries: List<ModelEntry>,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val text = when {
        !catalogFresh && state.modelOptions.isNotEmpty() ->
            "地址已修改：先重新获取模型列表（不展示旧地址的回显，避免把旧清单填到新地址）"
        entries.isEmpty() -> "模型清单：还没问过（点「获取模型列表」或「测试连接」拿实时回执" +
            (if (OfficialModelCatalog.providerFor(providerId.orEmpty(), baseUrl) != null) "；也可点「获取官方目录」" else "") + "）"
        else -> {
            val live = entries.count { ModelOrigin.LIVE in it.origins }
            val docs = entries.count { ModelOrigin.DOCUMENTED in it.origins }
            val official = entries.count { ModelOrigin.OFFICIAL in it.origins }
            val parts = listOfNotNull(
                live.takeIf { it > 0 }?.let { "实时 $it" },
                docs.takeIf { it > 0 }?.let { "官方文档 $it" },
                official.takeIf { it > 0 }?.let { "模型目录 $it" },
            ).joinToString(" · ")
            val unsupported = entries.count { !it.selectable }
            buildString {
                append("共 ${entries.size} 个模型")
                if (parts.isNotBlank()) append("（$parts；按 ID 去重合并）")
                if (unsupported > 0) append(" · 其中 $unsupported 个非对话模型仅供核对，不能选作报告模型")
            }
        }
    }
    Text(text, style = MaterialTheme.typography.labelSmall, color = muted)
    if (TokenPlanDocs.applies(providerId, baseUrl)) {
        Text(
            "官方文档清单：个人版 ${TokenPlanDocs.PERSONAL.size} 个 / 团队版 ${TokenPlanDocs.PERSONAL.size + TokenPlanDocs.TEAM_ONLY.size} 个" +
                "（${TokenPlanDocs.CHECKED_AT} 核对；团队版专属模型仅在实时回执确认套餐后补齐）",
            style = MaterialTheme.typography.labelSmall,
            color = muted,
        )
    }
}

@Composable
private fun ModelRow(entry: ModelEntry, selected: Boolean, onPick: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(12.dp)
    val meta = modelMetaLine(entry)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(if (selected) scheme.primaryContainer else scheme.surfaceContainerLow)
            .clickable(enabled = entry.selectable, role = Role.Button) { onPick() }
            .semantics { this.selected = selected }
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(entry.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (entry.id != entry.name) {
                    Text(entry.id, style = MaterialTheme.typography.labelSmall, color = scheme.onSurfaceVariant, maxLines = 1)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(entry.originLabel(), style = MaterialTheme.typography.labelSmall, color = scheme.primary)
                if (entry.category != ModelCategory.CHAT) {
                    Text(
                        "${entry.category.label}模型",
                        style = MaterialTheme.typography.labelSmall,
                        color = if (entry.selectable) scheme.tertiary else scheme.error,
                    )
                }
                if (!entry.selectable) {
                    Text("本应用不支持", style = MaterialTheme.typography.labelSmall, color = scheme.error)
                }
            }
            if (meta.isNotBlank()) {
                Text(
                    meta,
                    style = MaterialTheme.typography.labelSmall,
                    color = scheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            entryNote(entry)?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.labelSmall,
                    color = scheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (selected) {
            Icon(AppIcons.Check, contentDescription = "已选中", tint = scheme.primary)
        } else if (!entry.selectable) {
            StatusPill(text = "不可选", tone = Tone.NEUTRAL)
        }
    }
}

private fun entryNote(entry: ModelEntry): String? = when (entry.id) {
    "auto" -> "官方文档：按请求内容自动匹配底层模型；不支持 tool_choice 与 thinking budget 参数。"
    "decision-model" -> "官方文档：领域决策模型；若该端点不支持对话调用，测试连接会直接报错。"
    else -> entry.note
}

private fun modelMetaLine(entry: ModelEntry): String = buildList {
    entry.contextTokens?.let { add("上下文 ${formatTokens(it)}") }
    entry.maxTokens?.let { add("输出 ${formatTokens(it)}") }
    if ("image" in entry.inputModalities) add("图像输入")
    if (entry.reasoningEfforts.isNotEmpty()) add("推理 ${entry.reasoningEfforts.joinToString("/")}")
}.joinToString(" · ")

private fun formatTokens(tokens: Int): String = when {
    tokens >= 1_000_000 -> String.format(Locale.US, "%.1fM", tokens / 1_000_000.0).replace(".0M", "M")
    tokens >= 1_000 -> String.format(Locale.US, "%dK", tokens / 1000)
    else -> tokens.toString()
}

/** 官方公共目录入口的可用性；与取数层共用同一份 providerFor 映射。 */
private fun officialCatalogAvailable(provider: zcx.datainsight.platform.agent.ModelProvider?, baseUrl: String): Boolean =
    OfficialModelCatalog.providerFor(provider?.id.orEmpty(), baseUrl) != null

@Composable
private fun AccessFeedback(state: AppUiState) {
    val accessText = MaterialTheme.typography.bodySmall
    val accessErrorColor = MaterialTheme.colorScheme.error
    state.keyNotice?.let { Text(it, style = accessText) }
    listOfNotNull(state.keyError, state.accessError).forEach {
        Text(it, style = accessText, color = accessErrorColor)
    }
    state.accessTestNotice?.let { Text(it, style = accessText) }
    if (state.accessSaved) Text("已保存：到分析页「选模型」那一步就能挑到它。", style = accessText)
}

/** 底部主操作：主保存（含先存 Key）+ 固定名测试；测试名不随状态变化。 */
@Composable
private fun EditorActionRow(
    state: AppUiState,
    actions: ApiKeyActions,
    baseUrl: String,
    model: String,
    keyInput: () -> String,
    onSave: () -> Unit,
    validateTest: () -> Boolean,
) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Button(onClick = onSave, enabled = !state.accessTesting, modifier = Modifier.weight(1f)) {
            Text("保存接入配置")
        }
        OutlinedButton(
            onClick = {
                if (validateTest()) {
                    actions.onTestModelAccess(state.editingProfileId, baseUrl, model, keyInput())
                }
            },
            enabled = !state.accessTesting,
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
        ) {
            if (state.accessTesting) {
                CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
            } else {
                Icon(AppIcons.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
            }
            Text("测试连接")
        }
    }
}
