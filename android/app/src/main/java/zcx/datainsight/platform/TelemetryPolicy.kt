package zcx.datainsight.platform

import java.net.URI

/** 遥测的隐私策略（纯层）：默认关闭、显式 opt-in、字段白名单、仅本地/HTTPS 端点。 */
object TelemetryPolicy {
    const val PREFS_NAME = "datainsight.ui"
    const val KEY_OPT_IN = "telemetry.opt_in"
    const val SCHEMA = "datainsight-telemetry/1"
    const val MAX_QUEUE = 50
    const val MAX_MESSAGE_CHARS = 300
    const val MAX_STACK_CHARS = 4000

    private val KINDS = setOf(
        "crash", "anr", "app_start", "analysis_finished", "followup_finished",
        "text_summary_finished", "text_followup_finished",
    )
    private val FIELDS = setOf(
        "event", "outcome", "cancelled", "elapsedMs", "versionName", "versionCode",
        "sdk", "errorType", "message", "stack", "thread", "reason",
    )

    fun parseStored(raw: String?): Boolean = raw == "true"

    fun encode(enabled: Boolean): String = if (enabled) "true" else "false"

    fun allowKind(kind: String): Boolean = kind in KINDS

    fun allowedField(key: String): Boolean = key in FIELDS

    /** 字段只留白名单键；文本先脱敏再截断，stack 用更大的上限。 */
    fun cleanFields(fields: Map<String, Any?>): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        for ((key, value) in fields) {
            if (!allowedField(key)) continue
            val limit = if (key == "stack") MAX_STACK_CHARS else MAX_MESSAGE_CHARS
            val redacted = CredentialRedaction.redact(DiagnosticsRedaction.redactText(value?.toString().orEmpty()))
            out[key] = redacted.take(limit)
        }
        return out
    }

    /** 上报端点：只接受 HTTPS，或本机回环的 HTTP（本地测试/自建调试）；拒绝 userinfo 与片段。 */
    fun normalizeEndpoint(raw: String?): String? {
        val text = raw?.trim().orEmpty()
        if (text.isEmpty()) return null
        val uri = runCatching { URI(text) }.getOrNull() ?: return null
        if (uri.userInfo != null || uri.fragment != null) return null
        val host = uri.host?.lowercase().orEmpty()
        if (host.isBlank()) return null
        val local = host == "localhost" || host == "127.0.0.1" || host == "::1"
        val scheme = uri.scheme?.lowercase()
        return if (scheme == "https" || (scheme == "http" && local)) text.trimEnd('/') else null
    }

    fun mayUpload(optIn: Boolean, endpoint: String?, pending: Int): Boolean =
        optIn && pending > 0 && normalizeEndpoint(endpoint) != null
}
