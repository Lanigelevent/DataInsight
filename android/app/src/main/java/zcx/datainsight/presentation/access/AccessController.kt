package zcx.datainsight.presentation.access


import zcx.datainsight.copy
import android.app.Application
import com.stragent.core.ports.LlmClient
import java.io.File
import java.util.concurrent.ConcurrentMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.AppUiState
import zcx.datainsight.BuildConfig
import zcx.datainsight.cap.device.DeviceReadiness
import zcx.datainsight.cap.device.KeystoreProtector
import zcx.datainsight.platform.LocalModelStore
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.agent.AmooScreenLlmClient
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ConnectionInput
import zcx.datainsight.platform.agent.ConnectionOutcome
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.CountingLlmClient
import zcx.datainsight.platform.agent.CredentialRules
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.EgressPolicy
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.KeyState
import zcx.datainsight.platform.agent.LocalLlmClient
import zcx.datainsight.platform.agent.LocalRuntimeOptions
import zcx.datainsight.platform.agent.ModelAccess
import zcx.datainsight.platform.agent.ModelChatFetch
import zcx.datainsight.platform.agent.ModelConnectionTester
import zcx.datainsight.platform.agent.ModelCredential
import zcx.datainsight.platform.agent.ModelEndpoint
import zcx.datainsight.platform.agent.CatalogOutcome
import zcx.datainsight.platform.agent.DirectoryOutcome
import zcx.datainsight.platform.agent.ModelCatalog
import zcx.datainsight.platform.agent.ModelDirectory
import zcx.datainsight.platform.agent.ModelEntry
import zcx.datainsight.platform.agent.OfficialCatalogOutcome
import zcx.datainsight.platform.agent.OfficialModelCatalog
import zcx.datainsight.platform.agent.TokenPlanDocs
import zcx.datainsight.platform.agent.ModelListFetch
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.ModelRoutes
import zcx.datainsight.platform.agent.ModelUsageLedger
import zcx.datainsight.platform.agent.OpenAiCompatLlmClient
import zcx.datainsight.platform.agent.ProviderCatalog
import zcx.datainsight.platform.agent.ProviderFailureWording
import zcx.datainsight.platform.agent.QwenEndpointRules
import zcx.datainsight.platform.agent.RedactingLlmClient
import zcx.datainsight.platform.agent.SourceInputs
import zcx.datainsight.platform.agent.StudioLlmClient
import zcx.datainsight.platform.agent.UnprovisionedLlmClient
import zcx.datainsight.platform.agent.residentLocalLlm
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.dataset.NodeDatasetMigration
import zcx.datainsight.platform.domain.repository.KeyWriteOutcome
import zcx.datainsight.platform.domain.usecase.access.ModelAccessUseCase
import zcx.datainsight.platform.domain.usecase.access.ModelChannelUseCase
import zcx.datainsight.platform.studio.StudioProtocol

/** 接入配置与凭据的当下形状（跑分析时读这一份，不在别处再拼一遍）。 */
data class AccessSnapshot(
    val chosen: Channel?,
    val base: String,
    val model: String,
    val key: KeyReceipt,
    val amooEnabled: Boolean,
    val apiReady: Boolean = key is KeyReceipt.Present,
)

internal interface AccessHost {
    val stateFlow: MutableStateFlow<AppUiState>
    val scope: CoroutineScope
    fun app(): Application
    val accessPrefs: FilePrefsStore
    val modelAccessUseCase: ModelAccessUseCase
    val modelChannelUseCase: ModelChannelUseCase
    val credentialSlots: ConcurrentMap<String, CredentialStore>
    val localServices: LocalServices
    val sandbox: DatasetSandbox
}

private data class ConnectionDraft(val base: String, val model: String, val key: String, val requiresKey: Boolean) {
    override fun toString(): String = "ConnectionDraft(model=$model, key=***, requiresKey=$requiresKey, address=已配置)"
}

internal class AccessController(private val host: AccessHost) {
    private val stateFlow get() = host.stateFlow
    private val scope get() = host.scope
    private val app get() = host.app()
    private val accessPrefs get() = host.accessPrefs
    private val modelAccessUseCase get() = host.modelAccessUseCase
    private val modelChannelUseCase get() = host.modelChannelUseCase
    private val credentialSlots get() = host.credentialSlots
    private val localServices get() = host.localServices
    private val sandbox get() = host.sandbox

    private val migrationGate = Any()
    private var migrationDone = false

    /* I-6（2026-12-29）：并发容器上的 computeIfAbsent（同一 profileId 只造一份；与 AppContainer 同口径）。 */
    fun storeFor(profileId: String): CredentialStore = credentialSlots.computeIfAbsent(profileId) {
        CredentialStore(
            File(app.filesDir, ModelCredential.DIR),
            KeystoreProtector(),
            KeyProfiles.credentialFile(profileId),
        )
    }

    /**
     * 读档案列表。**旧版单把 Key 的一次性迁移**在这里：盘上还没有档案 JSON、但老键位或默认槽里
     * 有东西时，合成一份默认档案并落盘——老用户不必重填 Key，也不必重新配地址。
     */
    fun loadProfiles(): List<KeyProfile> {
        val decoded = KeyProfiles.decode(accessPrefs.get(ModelSources.KEY_PROFILES, ""))
        if (decoded.isNotEmpty()) return decoded
        val base = accessPrefs.get(ModelAccess.KEY_BASE, "")
        val model = accessPrefs.get(ModelAccess.KEY_MODEL, "")
        val legacy = storeFor(ModelSources.DEFAULT_PROFILE_ID).read()
        if (base.isBlank() && model.isBlank() && legacy !is KeyReceipt.Present) return emptyList()
        val migrated = listOf(KeyProfile(ModelSources.DEFAULT_PROFILE_ID, "", base, model))
        accessPrefs.set(ModelSources.KEY_PROFILES, KeyProfiles.encode(migrated))
        return migrated
    }

    /**
     * 统一入口的一次现读：档案 + 各把 Key 的三态 + 选中项 + AMOO 三件 + Studio 实况，
     * 汇成分析页那张可选模型平表。**三种来源共存**，这里不做任何互斥裁剪。
     */
    suspend fun reloadSources() {
        val profiles = withContext(Dispatchers.IO) { loadProfiles() }
        val current = stateFlow.value
        val editingId = current.editingProfileId.ifBlank { ModelSources.DEFAULT_PROFILE_ID }
        val keys = withContext(Dispatchers.IO) {
            val saved = profiles.associate { it.id to storeFor(it.id).read() }.toMutableMap()
            /* 新建预置或预置尚未保存时，刚存的 Key 也要在编辑面立刻读回状态；
             * 档案列表仍只列已保存的，不把"未保存"混进分析页可选来源。 */
            if (editingId !in saved) saved[editingId] = storeFor(editingId).read()
            saved
        }
        val selected = withContext(Dispatchers.IO) { accessPrefs.get(ModelSources.KEY_SELECTED, ModelSources.RULE_ID) }
        val amoo = withContext(Dispatchers.IO) { accessPrefs.get(ModelSources.KEY_AMOO, "") == "on" }
        val installed = withContext(Dispatchers.IO) { DeviceReadiness.amooInstalled(app) }
        val a11y = withContext(Dispatchers.IO) { DeviceReadiness.accessibilityOn(app) }
        val localReady = withContext(Dispatchers.IO) { LocalModelStore.ready(app) }
        if (stateFlow.value.localModelReady != localReady) stateFlow.update { it.copy(localModelReady = localReady) }
        val inputs = SourceInputs(
            profiles, keys, current.studio, current.studioModels, amoo, installed, a11y,
            BuildConfig.AMOO_BRIDGE_ENABLED, localReady, localModelLabel(),
        )
        val choices = modelChannelUseCase.choices(inputs)
        val route = modelChannelUseCase.route(selected, choices)
        val picked = route.effective
        /* 编辑面那一格**不许在这里被"纠正"**：用户点预置厂商时 `editKeyProfile` 已经把
         * `editingProfileId` 设成那个 id，可那份档案还没保存 ⇒ 在 keyProfiles 里找不到。
         * 旧写法 `editing?.id ?: DEFAULT` 会把它覆盖回默认值，于是"点预置厂商没反应"——
         * 只有已经存过的那几份点得动（2026-12-07 真机复现）。
         * 现在只在这一格为空时兜默认；删除档案由 `deleteKeyProfile` 自己把 id 收回默认。 */
        /* 读数面（accessBase / accessModel / keyStatus / keyReady / accessChannel）一律念**选中那一枚**：
         * 设置页「模型通道」那张卡答的是"这一轮谁在跑"，不是"我正在编辑哪一份档案"。
         * 编辑面自己从 keyProfiles[editingProfileId] 与 keyStates 取，两组字段各说各的事，不混用。 */
        val pickedProfileId = ModelSources.profileIdOf(picked.id)
        val pickedProfile = pickedProfileId?.let { pid -> profiles.firstOrNull { it.id == pid } }
        val pickedReceipt = pickedProfileId?.let { keys[it] } ?: KeyReceipt.Absent
        stateFlow.update {
            it.copy(
                keyProfiles = profiles,
                keyStates = keys.mapValues { (_, r) -> KeyState(CredentialRules.status(r), r is KeyReceipt.Present) },
                editingProfileId = editingId,
                accessBase = when (picked.channel) {
                    Channel.OPENAI -> pickedProfile?.baseUrl.orEmpty()
                    Channel.STUDIO -> StudioProtocol.DEFAULT_API_BASE
                    else -> ""
                },
                accessModel = when (picked.channel) {
                    Channel.OPENAI -> pickedProfile?.model.orEmpty()
                    Channel.STUDIO -> ModelSources.studioModelOf(picked.id) ?: "auto"
                    else -> ""
                },
                keyStatus = CredentialRules.status(pickedReceipt),
                keyReady = pickedReceipt is KeyReceipt.Present,
                selectedModelId = route.requestedId,
                modelChoices = choices,
                amooEnabled = amoo,
                amooInstalled = installed,
                accessibilityOn = a11y,
                /* 「模型通道」那张卡念的生效通道由选中项派生：两处说同一件事，不许各判一次。 */
                accessChannel = ModelAccess.channelRaw(picked.channel),
            )
        }
    }

    /** 打开接入面时读一次：Key 只交"已配置（尾号 ab12）"那种句子，值本身不交。 */
    fun refreshAccessForm() {
        scope.launch { reloadSources() }
    }

    /** 接入面切到另一份档案；传空串 = 开一份新的（档案号由纯层现算，不与现有的撞）。 */
    fun editKeyProfile(profileId: String) {
        scope.launch {
            val profiles = withContext(Dispatchers.IO) { loadProfiles() }
            val wanted = profileId.ifBlank { KeyProfiles.nextId(profiles) }
            stateFlow.update {
                val switching = it.editingProfileId != wanted
                it.copy(
                    editingProfileId = wanted,
                    keyNotice = null,
                    keyError = null,
                    accessError = null,
                    accessSaved = false,
                    accessTestNotice = null,
                    modelOptions = if (switching) emptyList() else it.modelOptions,
                    modelEntries = if (switching) emptyList() else it.modelEntries,
                    modelCatalogBase = if (switching) "" else it.modelCatalogBase,
                )
            }
            reloadSources()
        }
    }

    /** 存 Key：校验 → 加密 → 原子落盘都在 `CredentialStore` 里，这里只把结果翻成界面上的那一句。 */
    fun saveModelKey(profileId: String, raw: String, onResult: (Boolean) -> Unit = {}) {
        scope.launch {
            val outcome = withContext(Dispatchers.IO) { modelAccessUseCase.saveKey(profileId, raw) }
            val notice = (outcome as? KeyWriteOutcome.Saved)?.let { "已保存（${CredentialRules.display(it.fingerprint)}）。" }
            val error = when (outcome) {
                is KeyWriteOutcome.Rejected -> outcome.reason
                is KeyWriteOutcome.Failed -> outcome.reason
                is KeyWriteOutcome.Saved -> null
            }
            stateFlow.update { it.copy(keyNotice = notice, keyError = error) }
            reloadSources()
            onResult(outcome is KeyWriteOutcome.Saved)
        }
    }

    /** 一键清除：删完由存储层读回确认，界面念的是**确认之后**的状态，不是"我删过了"。 */
    fun clearModelKey(profileId: String) {
        scope.launch {
            val gone = withContext(Dispatchers.IO) { modelAccessUseCase.clearKey(profileId) }
            stateFlow.update {
                it.copy(
                    keyNotice = if (gone) "已清除：这把 Key 现在用不了，界面不会假装还能出报告。" else null,
                    keyError = if (gone) null else "没清掉：Key 还在盘上（读回来仍认得它）。",
                )
            }
            reloadSources()
        }
    }

    /** 删掉一份档案：档案与它那把 Key 一起清，别的档案不动。 */
    fun deleteKeyProfile(profileId: String) {
        scope.launch {
            withContext(Dispatchers.IO) {
                val rest = loadProfiles().filterNot { it.id == profileId }
                accessPrefs.set(ModelSources.KEY_PROFILES, KeyProfiles.encode(rest))
                storeFor(profileId).clear()
                /* 删掉最后一份时要把**老键位**一起清：`loadProfiles()` 见空表且老键位非空，
                 * 会把默认档案"迁"回来——用户看到的就是"删了又长出来"（2026-12-07 真机复现：
                 * 删完变成一份标签为空、只剩地址与模型名的 default 档案）。 */
                if (rest.isEmpty()) {
                    accessPrefs.set(ModelAccess.KEY_BASE, "")
                    accessPrefs.set(ModelAccess.KEY_MODEL, "")
                }
                /* 选中的正是被删那一枚时退回不使用 AI 模型：留着一个指向不存在档案的选中项，
                 * 下一次跑分析会拿着空地址发请求，症状长得像"模型坏了"。 */
                if (ModelSources.profileIdOf(accessPrefs.get(ModelSources.KEY_SELECTED, "")) == profileId) {
                    accessPrefs.set(ModelSources.KEY_SELECTED, ModelSources.RULE_ID)
                }
            }
            stateFlow.update { it.copy(editingProfileId = ModelSources.DEFAULT_PROFILE_ID, keyNotice = "已删除这份接入档案及其 Key。") }
            reloadSources()
        }
    }

    /** 存接入配置：整张表单先过校验（地址那一半只认 `ModelUrl` 那一份口径）。 */
    fun saveAccess(profileId: String, label: String, baseUrl: String, model: String) {
        scope.launch {
            val receipt = withContext(Dispatchers.IO) { storeFor(profileId).read() }
            val key = (receipt as? KeyReceipt.Present)?.key ?: ""
            val check = CredentialRules.check(baseUrl, model, key)
            val problem = check.addressReason ?: check.modelReason
            if (problem != null) {
                stateFlow.update { it.copy(accessError = problem, accessSaved = false) }
                return@launch
            }
            /* Qwen 三类 Key 与官方端点错配时拒绝保存：只靠连接测试拦不够，
             * 存进去的错配配置要到下一次分析才报错，用户会误以为已经配好。 */
            if (profileId.startsWith("qwen") && QwenEndpointRules.mismatch(key, baseUrl)) {
                stateFlow.update {
                    it.copy(
                        accessError = "Qwen Key 与端点类型不匹配：按量付费、Token Plan、Coding Plan 必须使用各自官方地址。",
                        accessSaved = false,
                    )
                }
                return@launch
            }
            withContext(Dispatchers.IO) {
                val profiles = loadProfiles().toMutableList()
                val updated = KeyProfile(profileId, label.trim(), baseUrl.trim(), model.trim())
                val at = profiles.indexOfFirst { it.id == profileId }
                if (at >= 0) profiles[at] = updated else profiles.add(updated)
                accessPrefs.set(ModelSources.KEY_PROFILES, KeyProfiles.encode(profiles))
                /* 老键位跟着写一份：设置页「模型通道」那张卡与接入自证仍读它们，
                 * 两处不同源就会出现"这边存了、那边念旧的"。 */
                accessPrefs.set(ModelAccess.KEY_BASE, baseUrl.trim())
                accessPrefs.set(ModelAccess.KEY_MODEL, model.trim())
            }
            stateFlow.update {
                it.copy(
                    editingProfileId = profileId,
                    accessBase = baseUrl.trim(), accessModel = model.trim(),
                    accessError = null, accessSaved = true,
                )
            }
            reloadSources()
        }
    }

    /**
     * 测试连接以当前草稿的 chat 端点为准；模型列表是独立的最佳努力结果。
     * 认证失败、网络失败、HTTP 错误与坏回执各自分开，不再把“列不出模型”冒充“连不上”。
     */
    fun testModelConnection(profileId: String, baseUrl: String, model: String, keyInput: String) {
        scope.launch {
            stateFlow.update { it.copy(accessTesting = true, accessTestNotice = null) }
            try {
                val draft = withContext(Dispatchers.IO) {
                    val profile = loadProfiles().firstOrNull { it.id == profileId }
                    val receipt = storeFor(profileId).read()
                    val draftBase = baseUrl.ifBlank { profile?.baseUrl ?: accessPrefs.get(ModelAccess.KEY_BASE, "") }
                    val draftModel = model.ifBlank { profile?.model ?: accessPrefs.get(ModelAccess.KEY_MODEL, "") }
                    val draftKey = keyInput.ifBlank { (receipt as? KeyReceipt.Present)?.key.orEmpty() }
                    ConnectionDraft(draftBase, draftModel, draftKey, ProviderCatalog.of(profileId)?.requiresKey ?: false)
                }
                val outcome = withContext(Dispatchers.IO) {
                    ModelConnectionTester.test(
                        ModelChatFetch,
                        ModelListFetch,
                        ConnectionInput(draft.base, draft.model, draft.key, draft.requiresKey, profileId),
                    )
                }
                val connected = outcome as? ConnectionOutcome.Connected
                stateFlow.update { current ->
                    val fresh = connected?.let { catalogAfterLive(current, profileId, draft.base, it.entries) }
                    current.copy(
                        accessTesting = false,
                        accessTestNotice = ModelConnectionTester.wording(outcome),
                        modelEntries = fresh ?: current.modelEntries,
                        modelOptions = fresh?.map { entry -> entry.id } ?: current.modelOptions,
                        modelCatalogBase = if (fresh != null) draft.base else current.modelCatalogBase,
                    )
                }
            } catch (e: CancellationException) {
                stateFlow.update { it.copy(accessTesting = false) }
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "MODEL_ACCESS",
                    stage = "test_connection",
                    cause = e,
                    userMessage = "测试连接失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = profileId,
                )
                stateFlow.update { it.copy(accessTesting = false, accessTestNotice = failure.userMessage) }
            }
        }
    }

    /**
     * 只拿模型清单：用表单当前未保存的地址与 Key 问 `/v1/models`，不要求模型名先猜对。
     * 本地服务（Ollama/LM Studio/vLLM/llama.cpp）靠这一手拿到本机实际模型名；
     * 百炼 Token Plan 还会按官方文档清单补齐并标注来源。
     */
    fun fetchModelList(profileId: String, baseUrl: String, keyInput: String) {
        scope.launch {
            stateFlow.update { it.copy(accessTesting = true, accessTestNotice = null) }
            try {
                val draft = withContext(Dispatchers.IO) { resolveDirectoryDraft(profileId, baseUrl, keyInput) }
                val outcome = withContext(Dispatchers.IO) {
                    ModelDirectory.fetchLive(ModelListFetch, draft.base, draft.key, draft.requiresKey)
                }
                applyDirectoryOutcome(profileId, draft.base, outcome)
            } catch (e: CancellationException) {
                stateFlow.update { it.copy(accessTesting = false) }
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "MODEL_ACCESS",
                    stage = "fetch_models",
                    cause = e,
                    userMessage = "获取模型列表失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = profileId,
                )
                stateFlow.update { it.copy(accessTesting = false, accessTestNotice = failure.userMessage) }
            }
        }
    }

    private data class DirectoryDraft(val base: String, val key: String, val requiresKey: Boolean)

    private fun resolveDirectoryDraft(profileId: String, baseUrl: String, keyInput: String): DirectoryDraft {
        val profile = loadProfiles().firstOrNull { it.id == profileId }
        val receipt = storeFor(profileId).read()
        val draftBase = baseUrl.ifBlank { profile?.baseUrl ?: accessPrefs.get(ModelAccess.KEY_BASE, "") }
        val draftKey = keyInput.ifBlank { (receipt as? KeyReceipt.Present)?.key.orEmpty() }
        return DirectoryDraft(draftBase, draftKey, ProviderCatalog.of(profileId)?.requiresKey ?: false)
    }

    private fun applyDirectoryOutcome(profileId: String, base: String, outcome: DirectoryOutcome) {
        when (outcome) {
            is DirectoryOutcome.Listed -> applyListedDirectory(profileId, base, outcome.entries)
            is DirectoryOutcome.Failed -> applyFailedDirectory(profileId, base, outcome)
        }
    }

    private fun applyListedDirectory(profileId: String, base: String, entries: List<ModelEntry>) {
        stateFlow.update { current ->
            val existing = if (current.modelCatalogBase == base) current.modelEntries else emptyList()
            val merged = ModelDirectory.mergeForProvider(profileId, base, existing, entries)
            current.copy(
                accessTesting = false,
                accessTestNotice = ModelDirectory.listedNotice(merged, entries.size),
                modelEntries = merged,
                modelOptions = merged.map { entry -> entry.id },
                modelCatalogBase = base,
            )
        }
    }

    private fun applyFailedDirectory(profileId: String, base: String, outcome: DirectoryOutcome.Failed) {
        val fallback = ModelDirectory.documentedFallback(profileId, base)
        val wording = ModelCatalog.wording(outcome.outcome)
        val notice = if (fallback.isNotEmpty()) {
            "实时回执没拿到（$wording）；已先列出官方文档基础清单 ${fallback.size} 个（团队版需实时回执确认后补齐）。"
        } else {
            wording
        }
        stateFlow.update { current ->
            val keepSameBase = current.modelCatalogBase == base
            val existing = if (keepSameBase) current.modelEntries else emptyList()
            val entries = when {
                fallback.isNotEmpty() -> ModelDirectory.mergeForProvider(profileId, base, existing, fallback)
                keepSameBase -> current.modelEntries
                else -> emptyList()
            }
            current.copy(
                accessTesting = false,
                accessTestNotice = notice,
                modelEntries = entries,
                modelOptions = entries.map { entry -> entry.id },
                modelCatalogBase = if (fallback.isNotEmpty() || keepSameBase) base else "",
            )
        }
    }

    /** 从官方公共目录（models.dev）取模型；不携带任何端点 Key，也不改动当前地址。 */
    fun fetchOfficialModels(profileId: String, baseUrl: String) {
        scope.launch {
            stateFlow.update { it.copy(accessTesting = true, accessTestNotice = null) }
            try {
                val base = withContext(Dispatchers.IO) {
                    baseUrl.ifBlank {
                        loadProfiles().firstOrNull { it.id == profileId }?.baseUrl
                            ?: accessPrefs.get(ModelAccess.KEY_BASE, "")
                    }
                }
                val outcome = withContext(Dispatchers.IO) { OfficialModelCatalog.fetch(profileId, base) }
                when (outcome) {
                    is OfficialCatalogOutcome.Listed -> {
                        stateFlow.update { current ->
                            val existing = if (current.modelCatalogBase == base) current.modelEntries else emptyList()
                            val merged = ModelDirectory.mergeForProvider(profileId, base, existing, outcome.entries)
                            current.copy(
                                accessTesting = false,
                                accessTestNotice = "官方目录：拿到 ${outcome.entries.size} 个对话模型；合并后共 ${merged.size} 个。",
                                modelEntries = merged,
                                modelOptions = merged.map { entry -> entry.id },
                                modelCatalogBase = base,
                            )
                        }
                    }
                    is OfficialCatalogOutcome.Failed -> {
                        stateFlow.update {
                            it.copy(
                                accessTesting = false,
                                accessTestNotice = "官方目录没拿到：${outcome.message}",
                            )
                        }
                    }
                }
            } catch (e: CancellationException) {
                stateFlow.update { it.copy(accessTesting = false) }
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "MODEL_ACCESS",
                    stage = "fetch_official_models",
                    cause = e,
                    userMessage = "获取官方目录失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = profileId,
                )
                stateFlow.update { it.copy(accessTesting = false, accessTestNotice = failure.userMessage) }
            }
        }
    }

    /** 测试连接拿到的实时清单与同地址旧清单合并并补官方文档；空回执仅百炼 Token Plan 走文档兜底。 */
    private fun catalogAfterLive(
        current: AppUiState,
        profileId: String,
        base: String,
        entries: List<ModelEntry>,
    ): List<ModelEntry>? {
        val existing = if (current.modelCatalogBase == base) current.modelEntries else emptyList()
        if (entries.isEmpty() && existing.isEmpty() && !TokenPlanDocs.applies(profileId, base)) return null
        return ModelDirectory.mergeForProvider(profileId, base, existing, entries)
    }

    /** 分析页选中一枚模型：落 prefs，下一次跑分析就用它。认不出的 id 由纯层退回不使用 AI 模型。 */
    fun selectModel(id: String) {
        scope.launch {
            val choices = stateFlow.value.modelChoices
            val target = choices.firstOrNull { it.id == id } ?: ModelSources.resolve(id, choices)
            withContext(Dispatchers.IO) { accessPrefs.set(ModelSources.KEY_SELECTED, target.id) }
            reloadSources()
        }
    }

    /** AMOO 那一路的开关。它与 Key、与 Studio 登录**互不排斥**：三者可以同时配好。 */
    fun setAmooEnabled(enabled: Boolean) {
        scope.launch {
            withContext(Dispatchers.IO) { accessPrefs.set(ModelSources.KEY_AMOO, if (enabled) "on" else "") }
            reloadSources()
        }
    }

    /**
     * 由**分析页选中的那一枚**解析出这一轮真正要用的通道与端点。
     * 与 `reloadSources()` 吃同一份输入、走同一个 `ModelSources.resolve`——两边不同源就会出
     * "界面选了 A、实际发的是 B"那种没有任何一格会红的错。
     */
    suspend fun accessSnapshot(): AccessSnapshot = withContext(Dispatchers.IO) {
        val profiles = loadProfiles()
        val keys = profiles.associate { it.id to storeFor(it.id).read() }
        val selected = accessPrefs.get(ModelSources.KEY_SELECTED, ModelSources.RULE_ID)
        val amoo = accessPrefs.get(ModelSources.KEY_AMOO, "") == "on"
        val current = stateFlow.value
        val inputs = SourceInputs(
            profiles, keys, current.studio, current.studioModels, amoo,
            DeviceReadiness.amooInstalled(app), DeviceReadiness.accessibilityOn(app),
            BuildConfig.AMOO_BRIDGE_ENABLED, LocalModelStore.ready(app), localModelLabel(),
        )
        val route = ModelRoutes.resolve(selected, ModelSources.build(inputs))
        val picked = route.effective
        /* 通道**只从选中项派生**，这里不写任何 Channel 字面量：写死一个通道就是把
         * "用户没选/没就绪"演成"模型通道坏了"（归因污染，in-process-interim-honesty 那条锁）。 */
        val channel = picked.channel
        val profileId = ModelSources.profileIdOf(picked.id)
        val profile = profileId?.let { pid -> profiles.firstOrNull { it.id == pid } }
        AccessSnapshot(
            chosen = channel,
            base = when (channel) {
                Channel.OPENAI -> profile?.baseUrl.orEmpty()
                /* Studio 的地址是站点自己的，不是用户填的那个 OpenAI 兼容地址——
                 * 拿错地址会把 Studio 的请求发到另一家服务商去。 */
                Channel.STUDIO -> StudioProtocol.DEFAULT_API_BASE
                else -> ""
            },
            model = when (channel) {
                Channel.OPENAI -> profile?.model.orEmpty()
                Channel.STUDIO -> ModelSources.studioModelOf(picked.id) ?: "auto"
                else -> ""
            },
            key = if (channel == Channel.OPENAI) (keys[profileId] ?: KeyReceipt.Absent) else KeyReceipt.Absent,
            amooEnabled = amoo,
            apiReady = picked.ready,
        )
    }

    /**
     * 按当下 plan 造模型端口。三条口径：
     * ① 只有 plan 真要求模型时才造真客户端；确定性那一档继续用**大声失败**的占位端口
     *    ——留着它是故意的：谁把 readiness 硬编成 true，这一格就会当场说话；
     * ② Studio 的配置源批 CT-1-b 起在**本地会话文件**（StudioClient 读 files/studio/），
     *    就绪度是真读数：有没有一枚可用的会话 cookie；
     * ③ AMOO 的通道是屏幕（5.3）不是 HTTP：旗标开才造屏幕客户端，关着仍是大声失败的占位；
     *    它不出站请求，所以后面不包脱敏。
     * ④ `register = false` 给接入自证用：自证造端口只为问一次「通不通」，**不该把自证的脱敏命中
     *    计进用户分析回合的窗口**；停止槽位由协调器/文本控制器在拿到客户端后按工作流登记。
     */
    fun clientFor(plan: ChannelPlan, access: AccessSnapshot, register: Boolean = true): LlmClient = when (plan) {
        is ChannelPlan.Deterministic -> UnprovisionedLlmClient()
        is ChannelPlan.Classic -> realClient(plan.channel, access, register)
        is ChannelPlan.FactNarration -> realClient(plan.channel, access, register)
    }

    /** MA-2.3 只读错误文案：确定性路径与 AMOO 屏幕通道原样保留；两条 HTTP 通道按失败分类换固定文案。 */
    fun providerFailureText(plan: ChannelPlan, access: AccessSnapshot, reason: String): String {
        if (plan is ChannelPlan.Deterministic || access.chosen == Channel.AMOO) return reason
        return ProviderFailureWording.message(configured = true, reason)
    }

    fun realClient(channel: Channel, access: AccessSnapshot, register: Boolean = true): LlmClient {
        /* 2026-12-24 第二刀（用户拍板 C）：本地通道跳过 core 的 LLM 语义审查（省 1 次 ~9.7K 字符调用 ≈4 分钟，
         * core 读这个 System 属性并如实返回 failure 文案——qualityNotes 会写「仅确定性门禁，语义层未审」）；
         * 非本地通道显式清 0，避免属性残留把远程链的语义审查也跳过。 */
        System.setProperty("stragent.skip.semantic.review", if (channel == Channel.LOCAL) "1" else "0")
        val endpoint = ModelEndpoint(access.base, access.model, (access.key as? KeyReceipt.Present)?.key ?: "")
        val base: LlmClient = when (channel) {
            Channel.OPENAI -> {
                val usageDir = File(app.filesDir, "usage")
                OpenAiCompatLlmClient(endpoint) { model, tokens, ok, code, start, end ->
                    ModelUsageLedger.append(
                        usageDir,
                        ModelUsageLedger.UsageRow(model, ok, code, tokens, ModelUsageLedger.Times(start, end)),
                        channel = "openai",
                        provider = "openai-compatible",
                    )
                }
            }
            Channel.STUDIO -> localServices.studioClient?.let { studio ->
                val usageDir = File(app.filesDir, "usage")
                StudioLlmClient(endpoint, studio.chat, { studioInProcessReady() }) { model, tokens, ok, code, start, end ->
                    ModelUsageLedger.append(
                        usageDir,
                        ModelUsageLedger.UsageRow(model, ok, code, tokens, ModelUsageLedger.Times(start, end)),
                    )
                }
            } ?: UnprovisionedLlmClient()
            /* 5.3 屏幕驱动：旗标开才造真客户端；关着保持大声失败的占位（不把没接通演成已接通）。
             * T-AMOO-NARRATE-1：每次实际 drive 成功/失败各落一行 usage 台账（channel=amoo）。 */
            Channel.AMOO -> if (BuildConfig.AMOO_BRIDGE_ENABLED) {
                val usageDir = File(app.filesDir, "usage")
                AmooScreenLlmClient(zcx.datainsight.cap.amoo.AndroidAmooScreenPort(app)) { model, tokens, ok, code, start, end ->
                    ModelUsageLedger.append(
                        usageDir,
                        ModelUsageLedger.UsageRow(model, ok, code, tokens, ModelUsageLedger.Times(start, end)),
                        channel = "amoo",
                        provider = "amoo-screen",
                    )
                }
            } else {
                UnprovisionedLlmClient()
            }
            Channel.LOCAL -> {
                val usageDir = File(app.filesDir, "usage")
                /* 运行时选项每次走客户端都现读一遍：覆盖文件改了之后下一个请求就按新选项重建句柄，
                 * 不用重启进程（MNN 只在 load 之前读这些键，重建是唯一办法）。 */
                residentLocalLlm.setOptions(
                    LocalRuntimeOptions.load(app.filesDir),
                )
                val spec = LocalModelStore.spec(app)
                LocalLlmClient(LocalModelStore.root(app), modelId = spec?.id ?: "qwen3-1.7b") { model, tokens, ok, code, start, end, ttft ->
                    ModelUsageLedger.append(
                        usageDir,
                        ModelUsageLedger.UsageRow(model, ok, code, tokens, ModelUsageLedger.Times(start, end, ttft = ttft)),
                        channel = "local",
                        provider = "local-runtime",
                    )
                }
            }
        }
        /* 出站内容面脱敏（I1；I-2 2026-12-29 收口）：除本机外的通道都包——AMOO 会写进第三方应用对话历史，
         * 同意预览已是脱敏文本，发送前不脱敏就是"预览与实发不一致"。本机内容不出设备，不包。 */
        val client: LlmClient = if (!EgressPolicy.needsContentRedaction(channel)) base else RedactingLlmClient(base) { summary ->
            if (register) stateFlow.update { it.copy(egressRedactionHits = it.egressRedactionHits + summary.hits) }
        }
        /* 两本账（T-MODEL-HEADER-SCOPE-2）：入口计数与盘上台账是不同来源的同一件事；
         * 只计数不改行为，取消键仍指向被包装的真实客户端。 */
        return CountingLlmClient(client)
    }

    /** 四个就绪度生产者的汇合（任务 #27）。每个读数都要有出处，读不到由 `notReady` 点名。 */
    fun readinessOf(access: AccessSnapshot): ChannelReadiness {
        return ModelAccess.readiness(
            key = access.key,
            studioReady = studioInProcessReady(),
            accessibilityOn = DeviceReadiness.accessibilityOn(app),
            amooInstalled = DeviceReadiness.amooInstalled(app),
            amooEnabled = access.amooEnabled,
        ).copy(
            amooBridgeEnabled = BuildConfig.AMOO_BRIDGE_ENABLED,
            localModelReady = LocalModelStore.ready(app),
            openAiReady = access.apiReady,
        )
    }

    private fun localModelLabel(): String =
        LocalModelStore.spec(app)?.let { "${it.name}（本机）" } ?: ModelSources.LOCAL_LABEL

    /** Studio 的进程内配置源（批 CT-1-b）：读本地会话文件里有没有一枚可用的 cookie。
     *  开关（enabled）是另一件事——开关关着也可以先登录好，两件事由 statusDetail 分开说。 */
    fun studioInProcessReady(): Boolean = localServices.studioClient?.inProcessReady() ?: false

    /**
     * 把引擎旧库里的那批数据搬进沙箱（一次）。失败逐件入账并**说出来**：
     * 原件保留未动，界面不该把"没搬成"演成"本机没有数据"。
     */
    fun ensureMigrated(): MigrationReport = synchronized(migrationGate) {
        if (migrationDone) return MigrationReport(emptyList(), emptyList(), alreadyDone = true)
        val filesDir = app.filesDir
        /* 迁移源同样要 canonical：`/data/user/0` 与 `/data/data` 互为别名，SandboxPaths 会把别名前缀当符号链拒掉，
         * 于是全新安装里"旧引擎库 1 件没搬"实为没走到源目录（与沙箱根同一处根因，2026-11-23 实机现场）。 */
        val report = NodeDatasetMigration.migrate(File(filesDir.canonicalPath, "data"), sandbox, sandbox.store.paths.root.toFile())
        migrationDone = true
        if (report.failed.isNotEmpty()) {
            val why = report.failed.joinToString("；") { (file, reason) -> "${File(file).name}：$reason" }
            stateFlow.update { it.copy(datasetMigrationNote = "旧引擎库有 ${report.failed.size} 件没搬进本机沙箱（$why）；原件保留未动，重新导入同一份材料可回到同一编号。") }
        }
        report
    }
}
