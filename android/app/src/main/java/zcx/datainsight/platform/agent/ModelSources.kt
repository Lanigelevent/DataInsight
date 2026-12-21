package zcx.datainsight.platform.agent

import zcx.datainsight.platform.StudioModels
import zcx.datainsight.platform.StudioStatus

/**
 * 一把用户自备 API Key 的**档案**：名字、服务地址、模型名。
 *
 * 🔴 Key 的值不在这里，也不进 prefs：它只走 [CredentialStore]（密文、0600、原子写、可清除）。
 * 这一层与 `ModelAccess` 同一条纪律——档案是"有哪些来源"，凭据是"那把钥匙"，两件事分开存，
 * 免得"顺手把 Key 也写进档案 JSON"变成第二条落盘路径。
 */
data class KeyProfile(
    val id: String,
    val label: String,
    val baseUrl: String,
    val model: String,
)

/** 一把 Key 的**只读回执**：状态句 + 就绪位。值本身不在这里，界面也不许去嗅探句子内容。 */
data class KeyState(val status: String, val ready: Boolean)

/**
 * 分析界面能选的**一枚模型**。三种来源（API Key / Step Studio / AMOO）与"不用模型"各自出若干枚，
 * 汇成一张平表交给用户挑一个——**来源之间是共存关系，不是互斥关系**：
 * 用户可以同时存着几把 Key、保持着 Studio 登录、开着 AMOO，真正"这一轮用谁"在分析页选。
 *
 * [ready] 与 [blockedReason] 成对：没就绪时必有一句点名缺哪一样的话，界面不许只说"不可用"。
 */
data class ModelOption(
    val id: String,
    val label: String,
    val sourceLabel: String,
    /** null = 不使用 AI 模型（不打模型）。 */
    val channel: Channel?,
    val detail: String,
    val ready: Boolean,
    val blockedReason: String?,
)

/** 汇清单要的当下读数。每一格都有出处，读不到由各自那一档说话，不在这里猜。 */
data class SourceInputs(
    val profiles: List<KeyProfile>,
    /** 档案 id → 那把 Key 的三态读回。缺键按"没配过"说话，不折成"读不出"。 */
    val keys: Map<String, KeyReceipt>,
    val studio: StudioStatus?,
    val studioModels: StudioModels?,
    val amooEnabled: Boolean,
    val amooInstalled: Boolean,
    val accessibilityOn: Boolean,
    /** 5.3 实验功能开关（BuildConfig.AMOO_BRIDGE_ENABLED 现读）。 */
    val amooBridgeEnabled: Boolean = false,
    /** 5.2 本机模型是否已下载并逐文件校验。 */
    val localModelReady: Boolean = false,
    /** 当前所选本机模型的用户可见名称。 */
    val localModelLabel: String = ModelSources.LOCAL_LABEL,
)

/**
 * 统一模型入口的决策层（零 Android import ⇒ JVM 逐条问得到）。
 *
 * 三条纪律：
 * ① **共存**：三种来源各自独立配置，清单把它们全列出来；设置页不再"选一条通道"，
 *    "这一轮用谁"由分析页的选中项决定。
 * ② **认不出就是没选**：选中项对不上任何一枚 ⇒ 回不使用 AI 模型，绝不猜一个最像的。
 * ③ **不悄悄换通道**：选中的那枚没就绪时**保留选中**并带着原因，由 `ModelChannels.plan`
 *    落成"不调用 + 点名缺哪一样"，不在这里偷偷替换成另一枚能用的。
 *
 * 档案的编解码与分槽住 [KeyProfiles]，三行概览的措辞住 [SourceWording]——
 * 各管一件事，也让每个对象的函数数留在 detekt 的上限内。
 */
object ModelSources {

    /** 不用模型那一枚：永远在场、永远就绪，是默认档。 */
    const val RULE_ID: String = "rule"

    /** AMOO 只有一枚（它的通道是屏幕，没有模型目录）。 */
    const val AMOO_ID: String = "amoo"

    /** 5.2 本机模型只有一枚（清单固定在 asset 里）。 */
    const val LOCAL_ID: String = "local"
    const val LOCAL_LABEL: String = "Qwen3-1.7B（本机）"

    /** 旧版单把 Key 迁过来的档案号：它继续用原来的凭据文件名，老用户的 Key 不必重填。 */
    const val DEFAULT_PROFILE_ID: String = "default"

    const val KEY_PROFILES: String = "access.profiles"
    const val KEY_SELECTED: String = "access.selected"
    const val KEY_AMOO: String = "access.amoo"

    const val RULE_LABEL: String = "不使用 AI 模型（按固定规则计算）"
    const val AMOO_LABEL: String = "手机系统助手 AMOO"

    fun openaiId(profileId: String): String = "openai:$profileId"

    fun studioId(modelId: String): String = "studio:$modelId"

    fun channelOf(id: String): Channel? = when {
        id == RULE_ID -> null
        id == AMOO_ID -> Channel.AMOO
        id == LOCAL_ID -> Channel.LOCAL
        id.startsWith("openai:") -> Channel.OPENAI
        id.startsWith("studio:") -> Channel.STUDIO
        else -> null
    }

    fun profileIdOf(id: String): String? = id.removePrefix("openai:").takeIf { id.startsWith("openai:") && it.isNotEmpty() }

    fun studioModelOf(id: String): String? = id.removePrefix("studio:").takeIf { id.startsWith("studio:") && it.isNotEmpty() }

    /**
     * 汇出当下可选的全部模型。顺序固定：API Key 各档案 → Studio 各模型 → AMOO → 不使用 AI 模型。
     * 顺序也住这一处：界面自己排就等于把"哪一枚属于哪个来源"又写了一遍。
     */
    fun build(inputs: SourceInputs): List<ModelOption> =
        apiOptions(inputs) + studioOptions(inputs) + amooOption(inputs) + localOption(inputs) + ModelRoutes.option(inputs) + ModelOption(
            id = RULE_ID,
            label = RULE_LABEL,
            sourceLabel = "本机",
            channel = null,
            detail = "按预设顺序调用能力，不联网、不花额度；没配任何来源时也能出报告",
            ready = true,
            blockedReason = null,
        )

    private fun apiOptions(inputs: SourceInputs): List<ModelOption> = inputs.profiles.map { profile ->
        val receipt = inputs.keys[profile.id] ?: KeyReceipt.Absent
        val requiresKey = ProviderCatalog.of(profile.id)?.requiresKey != false
        val ready = !requiresKey || receipt is KeyReceipt.Present
        val detail = buildString {
            append(KeyProfiles.labelOf(profile))
            if (profile.baseUrl.isNotBlank()) append(" · ").append(profile.baseUrl)
            if (receipt is KeyReceipt.Present) append(" · ").append(CredentialRules.display(receipt.fingerprint))
        }
        ModelOption(
            id = openaiId(profile.id),
            label = profile.model.ifBlank { KeyProfiles.labelOf(profile) },
            sourceLabel = ModelChannels.shortLabel(Channel.OPENAI),
            channel = Channel.OPENAI,
            detail = detail,
            ready = ready,
            blockedReason = if (ready) null else CredentialRules.status(receipt),
        )
    }

    /**
     * Studio 那一侧要列哪些模型：拉过目录就按目录列（站点清单与兜底清单都算，来源写在 detail 里）；
     * 没拉过就只列当前配置的那一枚（空则 auto）——**不替站点编一份清单**。
     */
    private fun studioOptions(inputs: SourceInputs): List<ModelOption> {
        val listed = inputs.studioModels?.models?.map { it.id }?.filter { it.isNotBlank() }.orEmpty()
        val ids = listed.ifEmpty { listOf(inputs.studio?.model?.takeIf { it.isNotBlank() } ?: "auto") }
        val ready = inputs.studio?.ready == true
        return ids.map { model ->
            ModelOption(
                id = studioId(model),
                label = if (model == "auto") "自动（由站点决定）" else model,
                sourceLabel = ModelChannels.shortLabel(Channel.STUDIO),
                channel = Channel.STUDIO,
                detail = if (inputs.studioModels?.fromSite == true) "站点清单" else "内置兜底清单",
                ready = ready,
                blockedReason = if (ready) null else "Step Studio 还没有可用的登录态：先在设置里登录或粘贴登录态",
            )
        }
    }

    private fun amooOption(inputs: SourceInputs): List<ModelOption> {
        /* P6.5：不再按「装没装」硬门禁藏选项——没装也能选，驱动到打开目标应用那一步再点名。 */
        val gate = AmooBridgeGate.evaluate(
            flagEnabled = inputs.amooBridgeEnabled,
            installed = inputs.amooInstalled,
            accessibilityOn = inputs.accessibilityOn,
            switchOn = inputs.amooEnabled,
        )
        return listOf(
            ModelOption(
                id = AMOO_ID,
                label = AMOO_LABEL,
                sourceLabel = ModelChannels.shortLabel(Channel.AMOO),
                channel = Channel.AMOO,
                detail = "通道是屏幕，不占模型目录；实验功能开关与无障碍都齐才可驱动",
                ready = !gate.blocked,
                blockedReason = gate.reason,
            ),
        )
    }

    /**
     * 选中项解析。**认不出才回不使用 AI 模型**；认得出但没就绪时原样交回（带着原因），
     * 由 `ModelChannels.plan` 决定"不调用并点名"，不在这里悄悄换一枚能用的。
     */
    fun resolve(selected: String, options: List<ModelOption>): ModelOption {
        val fallback = options.firstOrNull { it.id == RULE_ID }
            ?: ModelOption(RULE_ID, RULE_LABEL, "本机", null, "", true, null)
        if (selected.isBlank()) return fallback
        return options.firstOrNull { it.id == selected } ?: fallback
    }
}

private fun localOption(inputs: SourceInputs): List<ModelOption> = listOf(
        ModelOption(
            id = ModelSources.LOCAL_ID,
            label = inputs.localModelLabel,
            sourceLabel = ModelChannels.shortLabel(Channel.LOCAL),
            channel = Channel.LOCAL,
            detail = "本机推理，不联网、不占额度；模型按需下载且不随包",
            ready = inputs.localModelReady,
            blockedReason = if (inputs.localModelReady) null else "本机模型未下载或未校验：去设置页「本机模型」下载并校验",
        ),
    )
