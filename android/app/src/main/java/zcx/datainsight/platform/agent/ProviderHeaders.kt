package zcx.datainsight.platform.agent

import okhttp3.Request
import zcx.datainsight.BuildConfig
import java.util.UUID

/**
 * OpenCode Go 的接入要求（官方 Where can I use it）：
 * 客户端要有自己的 User-Agent，且每次对话带稳定的 `x-opencode-session` 供路由与缓存。
 * 其他厂商只补一个可识别的 User-Agent；不发会话头。
 */
internal object ProviderHeaders {
    private val processSession = UUID.randomUUID().toString()

    fun isOpenCode(url: String): Boolean =
        runCatching { java.net.URI(url).host }
            .getOrNull()
            ?.equals("opencode.ai", ignoreCase = true) == true

    fun apply(builder: Request.Builder, url: String, sessionId: String? = null) {
        builder.header("User-Agent", "DataInsight/${BuildConfig.VERSION_NAME} (Android)")
        if (isOpenCode(url)) builder.header("x-opencode-session", sessionId ?: processSession)
    }
}
