package zcx.datainsight.platform.agent

import java.net.URI

/** 百炼三类 Key 与官方 Base URL 的配套关系；自定义网关不参与判定。 */
enum class QwenAccessMode(val baseUrl: String) {
    PAY_AS_YOU_GO("https://dashscope.aliyuncs.com/compatible-mode/v1"),
    TOKEN_PLAN("https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"),
    CODING_PLAN("https://coding.dashscope.aliyuncs.com/v1"),
}

object QwenEndpointRules {
    /** Token Plan 与 Coding Plan 的专属 Key 都以 sk-sp- 开头，不能仅靠前缀区分两者。 */
    fun isPlanKey(raw: String): Boolean = raw.trim().startsWith("sk-sp-", ignoreCase = true)

    /** 只识别官方端点；用户自定义代理地址保持未知，不强行归类。 */
    fun modeForEndpoint(raw: String): QwenAccessMode? {
        val uri = runCatching { URI(raw.trim()) }.getOrNull() ?: return null
        val host = uri.host?.lowercase() ?: return null
        val path = uri.path.orEmpty()
        return when {
            host == "dashscope.aliyuncs.com" && path.startsWith("/compatible-mode") -> QwenAccessMode.PAY_AS_YOU_GO
            host == "token-plan.cn-beijing.maas.aliyuncs.com" -> QwenAccessMode.TOKEN_PLAN
            host == "coding.dashscope.aliyuncs.com" -> QwenAccessMode.CODING_PLAN
            else -> null
        }
    }

    /** 官方 Key 与官方端点错配时拒绝请求；空 Key 由调用方按“未提供”处理。 */
    fun mismatch(rawKey: String, endpoint: String): Boolean {
        val key = rawKey.trim()
        if (key.isEmpty()) return false
        val mode = modeForEndpoint(endpoint) ?: return false
        val planKey = isPlanKey(key)
        return when (mode) {
            QwenAccessMode.PAY_AS_YOU_GO -> planKey
            QwenAccessMode.TOKEN_PLAN,
            QwenAccessMode.CODING_PLAN -> !planKey
        }
    }
}
