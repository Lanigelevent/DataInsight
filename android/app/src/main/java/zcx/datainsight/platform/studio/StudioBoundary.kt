package zcx.datainsight.platform.studio

import java.net.URI
import org.json.JSONObject

/**
 * EX-09 出访边界（批 CT-1-b）：五条口径全部只看**配置**，白名单不许由响应的 Location 自行扩张。
 *   ① 传输白名单：明文只在回环放行；
 *   ② cookie 目的地必须逐字等于配置的两个 origin 之一（hostname 相等 ≠ origin 相等）；
 *   ③ 表单只回发起它的那个 origin（307/308 原样重发也不许跨主机）；
 *   ④（收 cookie 的那一侧在 Transport：Set-Cookie 只按这一跳的目的地收）；
 *   ⑤ 越界就地失败：三种拒绝各有文案与 code，文案里没有凭据与路径。
 * 判定全是纯函数（只吃 URL 与 env），JVM 单测逐条打；真实跳转面由本地 mock 数出来。
 */
class StudioBoundary(private val env: StudioEnv) {

    fun originOf(urlText: String): String = try {
        val url = URI(urlText)
        val host = (url.host ?: "").lowercase()
        if (host.isEmpty()) "" else {
            val port = url.port
            val default = (url.scheme == "https" && port == 443) || (url.scheme == "http" && port == 80)
            val suffix = if (port != -1 && !default) ":$port" else ""
            "${url.scheme}://$host$suffix"
        }
    } catch (_: java.net.URISyntaxException) {
        ""
    }

    fun isLoopbackHost(hostname: String): Boolean {
        val host = hostname.lowercase().removePrefix("[").removeSuffix("]")
        if (host == "localhost" || host == "::1") return true
        return Regex("^127(\\.\\d{1,3}){3}$").matches(host)
    }

    fun transportAllowed(urlText: String): Boolean = try {
        val url = URI(urlText)
        when (url.scheme) {
            "https" -> true
            "http" -> isLoopbackHost(url.host ?: "")
            else -> false
        }
    } catch (_: java.net.URISyntaxException) {
        false
    }

    fun trustedOrigins(): List<String> = listOf(originOf(env.loginHost), originOf(env.apiBase)).filter { it.isNotEmpty() }

    fun cookieTargetAllowed(urlText: String): Boolean {
        if (!transportAllowed(urlText)) return false
        val origin = originOf(urlText)
        return origin.isNotEmpty() && origin in trustedOrigins()
    }

    fun bodyTargetAllowed(urlText: String, chainOrigin: String): Boolean =
        cookieTargetAllowed(urlText) && originOf(urlText) == chainOrigin

    /** 越界时的失败信封：不发那一帧、不带 body、不带 cookie，文案里也没有凭据与路径。 */
    fun refusal(kind: String, form: Boolean): JSONObject = when (kind) {
        "plain" -> StudioProtocol.failure(StudioProtocol.REFUSAL_PLAIN, "capability_failed")
        "body" -> StudioProtocol.failure(StudioProtocol.REFUSAL_BODY, "needs_login")
        else -> StudioProtocol.failure(StudioProtocol.REFUSAL_CROSS, if (form) "needs_login" else "model_unavailable")
    }

    /** 这一跳的目的地还能不能带凭据：先看在不在配置内，再看是不是明文降级。 */
    fun refuseFor(urlText: String, form: Boolean): JSONObject? {
        if (!transportAllowed(urlText)) return refusal("plain", form)
        if (!cookieTargetAllowed(urlText)) return refusal("cross", form)
        return null
    }
}
