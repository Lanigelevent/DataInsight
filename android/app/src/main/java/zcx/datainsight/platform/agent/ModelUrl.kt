package zcx.datainsight.platform.agent

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** 地址检查发生在创建带凭据的请求前；明文只接受精确回环，不把私网等同于可信。 */
internal object ModelUrl {
    /** 一条地址到底行不行：`Bad.reason` 就是给用户看的那句话。配置面与发请求前**共用这一份口径**。 */
    sealed class Checked {
        data class Ok(val url: HttpUrl) : Checked()
        data class Bad(val reason: String) : Checked()
    }

    fun checked(base: String): Checked {
        val url = base.toHttpUrlOrNull() ?: return Checked.Bad("模型服务地址不合法")
        if (url.username.isNotEmpty() || url.password.isNotEmpty()) return Checked.Bad("模型服务地址不能含登录信息")
        if (url.query != null || url.fragment != null) return Checked.Bad("模型服务地址不能含查询参数或片段")
        val loopback = url.host == "127.0.0.1" || url.host == "localhost" || url.host == "::1"
        if (!url.isHttps && !loopback) return Checked.Bad("模型服务只允许 HTTPS（本地回环测试除外）")
        return Checked.Ok(url)
    }

    fun chatUrl(base: String): HttpUrl = endpointUrl(base, "/chat/completions")

    fun modelsUrl(base: String): HttpUrl = endpointUrl(base, "/models")

    /** 接受 base、完整 chat 端点或完整 models 端点；后两种不再重复拼一层。 */
    private fun endpointUrl(base: String, suffix: String): HttpUrl {
        val checked = checked(base)
        if (checked is Checked.Bad) throw LlmTransportException(checked.reason)
        val url = (checked as Checked.Ok).url
        val path = url.encodedPath.trimEnd('/')
        val root = when {
            path.endsWith("/chat/completions") -> path.removeSuffix("/chat/completions")
            path.endsWith("/models") -> path.removeSuffix("/models")
            else -> path
        }
        return url.newBuilder().encodedPath(root + suffix).build()
    }
}
