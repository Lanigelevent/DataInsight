package zcx.datainsight.platform.domain.model

/** 模型的来源通道（与既有 platform/agent/ModelChannels.kt 的 Channel 一一对应，映射在 data 层做）。 */
enum class ModelChannel(val slug: String) {
    OPENAI("openai"),
    STUDIO("studio"),
    AMOO("amoo"),
    LOCAL("local"),
}

/** 一把用户自备 API Key 的档案：**不含 Key 值**（值只走 CredentialStore）。 */
data class KeyProfile(
    val id: String,
    val label: String,
    val baseUrl: String,
    val model: String,
)

/** 一把 Key 的只读回执：状态句 + 就绪位；domain 不持有值本身。 */
data class KeyStatus(val status: String, val ready: Boolean)

/** 分析界面能选的一枚模型；[channel] 为 null 表示不使用 AI 模型（不调用模型）。 */
data class ModelChoice(
    val id: String,
    val label: String,
    val sourceLabel: String,
    val channel: ModelChannel?,
    val ready: Boolean,
    val blockedReason: String? = null,
)
