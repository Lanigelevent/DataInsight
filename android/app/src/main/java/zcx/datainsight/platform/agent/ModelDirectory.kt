package zcx.datainsight.platform.agent

/** 模型条目的来源：同一枚模型可以同时被多个来源证实。 */
enum class ModelOrigin(val label: String) {
    LIVE("实时"),
    DOCUMENTED("官方文档"),
    OFFICIAL("模型目录"),
}

/** 模型能力大类：非对话模型只展示不选作报告模型，避免把图像/视频/语音模型填进聊天端点。 */
enum class ModelCategory(val label: String) {
    CHAT("对话"),
    IMAGE("图像"),
    VIDEO("视频"),
    AUDIO("语音"),
    DECISION("决策"),
    EMBEDDING("向量"),
    OTHER("其他");

    val selectable: Boolean get() = this == CHAT || this == DECISION
}

/** 模型选择器消费的一行：ID 必填，其余能力未知就保持 null/空。 */
data class ModelEntry(
    val id: String,
    val name: String = id,
    val contextTokens: Int? = null,
    val maxTokens: Int? = null,
    val inputModalities: List<String> = emptyList(),
    val reasoningEfforts: List<String> = emptyList(),
    val origins: Set<ModelOrigin> = setOf(ModelOrigin.LIVE),
    val category: ModelCategory = ModelCategory.CHAT,
    val note: String? = null,
) {
    val selectable: Boolean
        get() = category.selectable

    fun originLabel(): String =
        ModelOrigin.entries.filter { it in origins }.joinToString("+") { it.label }.ifBlank { "未标注" }
}

sealed class DirectoryOutcome {
    data class Listed(val entries: List<ModelEntry>) : DirectoryOutcome()
    data class Failed(val outcome: CatalogOutcome) : DirectoryOutcome()
}

data class LiveParse(val valid: Boolean, val entries: List<ModelEntry>)

/** 模型发现的纯层：实时回执解析、合并、去重、过滤；网络与界面都不住在这里。 */
object ModelDirectory {
    /** 实时 `/models` 列表：沿用 ModelCatalog 的七档归因，额外保留名称/容量/模态/推理等级。 */
    fun fetchLive(get: HttpGet, baseUrl: String, key: String, requiresKey: Boolean = true): DirectoryOutcome {
        val receipt = CredentialRules.check(baseUrl, "probe", key)
        if (receipt.addressReason != null) return DirectoryOutcome.Failed(CatalogOutcome.NotConfigured(receipt.addressReason))
        if (requiresKey && receipt.keyReason != null) {
            return DirectoryOutcome.Failed(CatalogOutcome.NotConfigured(CredentialRules.wording(receipt.keyReason)))
        }
        val url = ModelCatalog.listUrl(baseUrl)
        if (url.isEmpty()) return DirectoryOutcome.Failed(CatalogOutcome.NotConfigured("模型服务地址不合法"))
        return try {
            val (code, body) = get.call(url, key)
            classify(code, body)
        } catch (e: java.io.IOException) {
            DirectoryOutcome.Failed(CatalogOutcome.Network(e.message ?: e.javaClass.simpleName))
        }
    }

    fun classify(code: Int, body: String): DirectoryOutcome = when {
        code == 401 || code == 403 -> DirectoryOutcome.Failed(CatalogOutcome.Auth(code))
        code in 200..299 -> parseLive(body).let { parsed ->
            if (parsed.valid) DirectoryOutcome.Listed(parsed.entries)
            else DirectoryOutcome.Failed(CatalogOutcome.InvalidResponse("服务回了 HTTP $code，但模型清单形状不认识"))
        }
        code == 404 || code == 405 -> DirectoryOutcome.Failed(CatalogOutcome.Unsupported("模型列表接口返回 HTTP $code"))
        else -> DirectoryOutcome.Failed(CatalogOutcome.HttpError(code))
    }

    fun parseLive(body: String): LiveParse = ModelListParser.parse(body)

    fun mergeEntry(left: ModelEntry, right: ModelEntry): ModelEntry = left.copy(
        name = if (left.name == left.id && right.name != right.id) right.name else left.name,
        contextTokens = left.contextTokens ?: right.contextTokens,
        maxTokens = left.maxTokens ?: right.maxTokens,
        inputModalities = left.inputModalities.ifEmpty { right.inputModalities },
        reasoningEfforts = left.reasoningEfforts.ifEmpty { right.reasoningEfforts },
        origins = left.origins + right.origins,
        category = if (left.category == ModelCategory.CHAT && right.category != ModelCategory.CHAT) {
            right.category
        } else {
            left.category
        },
        note = left.note ?: right.note,
    )

    /** 合并两组清单（按 ID 去重、已有顺序在前），再按百炼文档口径补齐/排序。 */
    fun mergeForProvider(
        providerId: String?,
        baseUrl: String,
        existing: List<ModelEntry>,
        incoming: List<ModelEntry>,
    ): List<ModelEntry> {
        val byId = LinkedHashMap<String, ModelEntry>()
        for (entry in existing) byId[entry.id] = entry
        for (entry in incoming) {
            byId[entry.id] = byId[entry.id]?.let { mergeEntry(it, entry) } ?: entry
        }
        return completeForProvider(providerId, baseUrl, byId.values.toList())
    }

    /** 已有清单 + 官方文档清单（仅对百炼 Token Plan 生效）；不删除实时回执里的文档外新模型。 */
    fun completeForProvider(providerId: String?, baseUrl: String, entries: List<ModelEntry>): List<ModelEntry> {
        val liveIds = entries.filter { ModelOrigin.LIVE in it.origins }.map { it.id }.toSet()
        return TokenPlanDocs.withDocumented(entries, providerId, baseUrl, liveIds)
    }

    fun documentedFallback(providerId: String?, baseUrl: String): List<ModelEntry> =
        TokenPlanDocs.fallback(providerId, baseUrl)

    fun filter(entries: List<ModelEntry>, query: String): List<ModelEntry> {
        val needle = query.trim().lowercase()
        if (needle.isEmpty()) return entries
        return entries.filter { entry ->
            entry.id.lowercase().contains(needle) ||
                entry.name.lowercase().contains(needle) ||
                entry.category.label.lowercase().contains(needle) ||
                entry.inputModalities.any { modality ->
                    modality.lowercase().contains(needle) || (needle == "图像" && modality == "image")
                } ||
                entry.reasoningEfforts.any { it.lowercase().contains(needle) } ||
                (needle == "推理" && entry.reasoningEfforts.isNotEmpty())
        }
    }

    fun listedNotice(entries: List<ModelEntry>, liveCount: Int): String {
        if (entries.isEmpty()) return "连上了，但这份模型清单是空的：模型名请自己填，界面不猜。"
        val extras = entries.size - liveCount
        return if (extras > 0) {
            "拿到实时回执 $liveCount 个模型；补齐官方文档后共 ${entries.size} 个（已按 ID 去重）。"
        } else {
            "拿到 ${entries.size} 个模型（这是实时回执，不是写死的清单）。"
        }
    }

    fun categoryOf(id: String, type: String = "", outputModalities: List<String> = emptyList()): ModelCategory =
        ModelCategoryRules.of(id, type, outputModalities)
}
