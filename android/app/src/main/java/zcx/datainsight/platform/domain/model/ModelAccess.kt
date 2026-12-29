package zcx.datainsight.platform.domain.model

/** 一把用户自备 API Key 的档案：**不含 Key 值**（值只走 CredentialStore）。 */
data class KeyProfile(
    val id: String,
    val label: String,
    val baseUrl: String,
    val model: String,
)

/** 一把 Key 的只读回执：状态句 + 就绪位；domain 不持有值本身。 */
data class KeyStatus(val status: String, val ready: Boolean)
