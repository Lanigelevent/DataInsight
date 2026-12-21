package zcx.datainsight.platform.agent

import org.json.JSONObject

/**
 * MA-2.3 只读呈现层：能力画像与失败分类只负责“怎么说”，不参与通道选择、重试或 fallback。
 *
 * 三个边界：
 *  1. 能力 UNKNOWN 必须念成“未确认”，不能念成“支持”或“不支持”；
 *  2. 错误文案不拼接服务端正文/异常原文（可能带 Key、签名 URL 或用户内容）；
 *  3. 诊断摘要只收协议/认证/能力/上下文窗，不收端点、Key、会话或模型正文。
 */
object ProviderCapabilityWording {

    fun rows(capabilities: ModelCapabilities): List<Pair<String, String>> = buildList {
        add("协议" to when (capabilities.protocol) {
            ProviderProtocol.OPENAI_CHAT_COMPAT -> "OpenAI 兼容（chat）"
            ProviderProtocol.STUDIO_WEBSOCKET -> "Step Studio WebSocket"
            ProviderProtocol.AMOO_SCREEN -> "AMOO 屏幕通道"
            ProviderProtocol.LOCAL_MNN -> "本机 MNN（文本）"
        })
        add("认证" to when (capabilities.auth) {
            ProviderAuth.API_KEY -> "API Key"
            ProviderAuth.STUDIO_SESSION -> "Studio 会话"
            ProviderAuth.ACCESSIBILITY -> "无障碍服务"
            ProviderAuth.LOCAL_FILE -> "本机模型文件"
        })
        add("上下文窗口" to (capabilities.contextWindowTokens?.let { "$it tokens" } ?: "未声明"))
        add("工具调用" to support(capabilities.tools))
        add("视觉" to support(capabilities.vision))
        add("流式" to if (capabilities.streaming) "支持" else "不支持")
    }

    private fun support(value: CapabilitySupport): String = when (value) {
        CapabilitySupport.SUPPORTED -> "支持"
        CapabilitySupport.UNSUPPORTED -> "不支持"
        CapabilitySupport.UNKNOWN -> "未确认"
    }
}

/** 模型不可用时的用户文案：按 HTTP/网络形状分类，不拼接原始异常正文。 */
object ProviderFailureWording {

    fun message(configured: Boolean, reason: String): String {
        val text = reason.trim()
        if (text.contains("调用已取消")) return text
        if (!configured) return "模型通道未配置或尚未就绪"
        val http = Regex("HTTP\\s+(\\d{3})", RegexOption.IGNORE_CASE).find(text)?.groupValues?.get(1)?.toIntOrNull()
        val kind = failureKind(text, http) ?: return "模型调用失败（未提供可分类的 HTTP 或网络错误码）"
        return words(kind, http)
    }

    private fun failureKind(text: String, http: Int?): FailureKind? {
        if (http != null) return ModelErrorPolicy.classify(http, text)
        return when {
            text.contains("超时", ignoreCase = true) || text.contains("timeout", ignoreCase = true) -> FailureKind.TIMEOUT
            text.contains("连接失败", ignoreCase = true) || text.contains("连不上", ignoreCase = true) ||
                text.contains("network", ignoreCase = true) -> FailureKind.TRANSPORT
            else -> null
        }
    }

    private fun words(kind: FailureKind, http: Int?): String =
        when (ProviderFailureClassifier.classify(true, kind, http).kind) {
            ProviderFailureKind.AUTH -> "认证被拒绝（HTTP $http）：请检查 Key 或重新登录"
            ProviderFailureKind.NETWORK -> if (kind == FailureKind.TIMEOUT) "模型通道超时；请检查网络后重试" else "模型通道网络连接失败；请检查网络后重试"
            ProviderFailureKind.SERVER -> "模型通道服务端错误（HTTP $http）；可稍后重试"
            ProviderFailureKind.RATE_LIMIT -> "模型通道限流（HTTP $http）；已按既有策略处理"
            ProviderFailureKind.BAD_REQUEST -> "模型通道拒绝了这次请求（HTTP $http）；请检查模型名或参数"
            ProviderFailureKind.CONTEXT_LIMIT -> "内容超过模型上下文上限；可缩短问题或换更大上下文模型"
            ProviderFailureKind.NOT_CONFIGURED -> "模型通道未配置或尚未就绪"
        }
}

/** 诊断包里的能力摘要：只有非敏感画像字段。 */
data class ProviderCapabilitySummary(
    val channel: Channel,
    val protocol: ProviderProtocol,
    val contextWindowTokens: Int?,
    val tools: CapabilitySupport,
    val vision: CapabilitySupport,
    val streaming: Boolean,
    val auth: ProviderAuth,
)

object ModelCapabilityDiagnostics {
    fun summary(capabilities: ModelCapabilities): ProviderCapabilitySummary = ProviderCapabilitySummary(
        channel = capabilities.channel,
        protocol = capabilities.protocol,
        contextWindowTokens = capabilities.contextWindowTokens,
        tools = capabilities.tools,
        vision = capabilities.vision,
        streaming = capabilities.streaming,
        auth = capabilities.auth,
    )

    fun json(summary: ProviderCapabilitySummary): String = JSONObject()
        .put("channel", summary.channel.name)
        .put("protocol", summary.protocol.name)
        .put("contextWindowTokens", summary.contextWindowTokens ?: JSONObject.NULL)
        .put("tools", summary.tools.name)
        .put("vision", summary.vision.name)
        .put("streaming", summary.streaming)
        .put("auth", summary.auth.name)
        .toString(2)
}
