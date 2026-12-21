package zcx.datainsight.platform.agent

/** 一次模型选择解析：用户选的是什么，实际落到哪一枚，以及是否发生了可见兜底。 */
data class ModelRoute(
    val requestedId: String,
    val effective: ModelOption,
    val usedFallback: Boolean,
    val note: String?,
)

/**
 * 本机优先路由：只有用户显式选择「本机优先（云端兜底）」时才允许换来源；
 * 具体模型的选择仍旧只用用户选中的那一枚，不静默改道。
 */
object ModelRoutes {
    const val AUTO_ID: String = "auto:local-first"
    const val AUTO_LABEL: String = "本机优先（云端兜底）"

    fun option(inputs: SourceInputs): ModelOption {
        val cloudReady = inputs.profiles.any { profile ->
            val receipt = inputs.keys[profile.id] ?: KeyReceipt.Absent
            ProviderCatalog.of(profile.id)?.requiresKey == false || receipt is KeyReceipt.Present
        } || inputs.studio?.ready == true
        val ready = inputs.localModelReady || cloudReady
        return ModelOption(
            id = AUTO_ID,
            label = AUTO_LABEL,
            sourceLabel = "自动",
            channel = null,
            detail = "本机就绪时只走本机；否则使用已就绪的 API Key 或 Step Studio，并显示实际来源",
            ready = ready,
            blockedReason = if (ready) null else "本机模型未就绪，且没有就绪的云端模型",
        )
    }

    fun resolve(selected: String, options: List<ModelOption>): ModelRoute {
        if (selected != AUTO_ID) {
            val effective = ModelSources.resolve(selected, options)
            return ModelRoute(effective.id, effective, usedFallback = false, note = null)
        }
        options.firstOrNull { it.channel == Channel.LOCAL && it.ready }?.let { local ->
            return ModelRoute(AUTO_ID, local, usedFallback = false, note = "本机模型已就绪，本轮只走本机")
        }
        options.firstOrNull { (it.channel == Channel.OPENAI || it.channel == Channel.STUDIO) && it.ready }?.let { cloud ->
            return ModelRoute(
                AUTO_ID,
                cloud,
                usedFallback = true,
                note = "本机模型未就绪，本轮使用云端兜底：${cloud.sourceLabel} · ${cloud.label}",
            )
        }
        val blocked = options.firstOrNull { it.id == AUTO_ID }
        return ModelRoute(
            AUTO_ID,
            ModelSources.resolve(ModelSources.RULE_ID, options),
            usedFallback = false,
            note = blocked?.blockedReason ?: "本机与云端都未就绪",
        )
    }
}
