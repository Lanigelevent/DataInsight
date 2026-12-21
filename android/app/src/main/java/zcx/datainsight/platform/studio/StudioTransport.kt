package zcx.datainsight.platform.studio

import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URL
import org.json.JSONObject

/**
 * Studio 登录链的实体请求与重定向（批 CT-1-b）。
 *
 * 守卫在**拨号之前**（EX-09），不是事后擦日志；边界判定住在 [StudioBoundary]，
 * 本件只做传输、跳转链与 cookie jar 的合并：
 *   · 追一跳之前先判目的地，越域或明文降级 ⇒ 整条链就地失败，凭据一帧都不多发；
 *   · Set-Cookie 只按**这一跳的目的地**收（越界主机的响应没有资格写 jar，防 POISON 投毒）；
 *   · 307/308 要原样重发表单 ⇒ 额外要求目的地就是发起这一跳的那个 origin。
 */
class StudioTransport(private val env: StudioEnv) {

    private val boundary = StudioBoundary(env)

    sealed class Raw {
        data class Failed(val envelope: JSONObject) : Raw()
        data class Reply(val status: Int, val text: String, val setCookies: List<String>, val location: String) : Raw()
    }

    sealed class Call {
        data class Failed(val envelope: JSONObject) : Call()
        data class Reply(val status: Int, val text: String, val finalUrl: String) : Call()
    }

    private data class Hop(val url: String, val method: String, val body: String?)

    /** 追一跳之前的判据（EX-09 第 2/3 条）：这里决定"能不能带着凭据去下一个地址"。 */
    private class StudioGuard(
        private val boundary: StudioBoundary,
        private val jar: StudioJar?,
        private val form: Boolean,
        private val chainOrigin: String,
    ) {
        fun refuse(next: String, status: Int, body: String?): JSONObject? {
            if (jar == null && body == null) return null
            val refused = boundary.refuseFor(next, form)
            if (refused != null) return refused
            if (body != null && status in StudioTransport.PRESERVE_BODY && !boundary.bodyTargetAllowed(next, chainOrigin)) {
                return boundary.refusal("body", true)
            }
            return null
        }
    }

    private fun netFailure(error: String): JSONObject =
        StudioProtocol.failure(StudioCookie.redactSecrets(error), "model_unavailable")

    /** 底层请求：只做传输，不做业务判断；带凭据的请求在拨号之前过一次出访边界。 */
    fun rawRequest(urlText: String, method: String, body: String?, jar: StudioJar?): Raw {
        val url = try {
            URI(urlText)
        } catch (_: java.net.URISyntaxException) {
            return Raw.Failed(netFailure("登录服务地址不合法"))
        }
        if (url.scheme != "https" && url.scheme != "http") return Raw.Failed(netFailure("登录服务只支持 http/https"))
        preDialRefusal(urlText, body, jar)?.let { return Raw.Failed(it) }
        val connection = URL(urlText).openConnection() as HttpURLConnection
        return try {
            prepare(connection, method, body, jar, urlText)
            connection.connect()
            if (body != null) connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val text = readCapped(connection, status) ?: return Raw.Failed(netFailure("连不上 Step Studio 登录服务：响应过大"))
            val setCookies = connection.headerFields["Set-Cookie"] ?: connection.headerFields["set-cookie"] ?: emptyList()
            Raw.Reply(status, text, setCookies, connection.getHeaderField("Location") ?: "")
        } catch (_: SocketTimeoutException) {
            Raw.Failed(netFailure("连不上 Step Studio 登录服务：请求超时"))
        } catch (e: IOException) {
            Raw.Failed(netFailure("连不上 Step Studio 登录服务：${e.message}"))
        } finally {
            connection.disconnect()
        }
    }

    /** 拨号前守卫：带凭据（表单或 jar）的请求先过一遍出访边界，越界一帧不发。 */
    private fun preDialRefusal(urlText: String, body: String?, jar: StudioJar?): JSONObject? {
        if (body == null && (jar == null || jar.cookie.isEmpty())) return null
        return boundary.refuseFor(urlText, body != null)
    }

    private fun prepare(connection: HttpURLConnection, method: String, body: String?, jar: StudioJar?, urlText: String) {
        connection.instanceFollowRedirects = false
        connection.requestMethod = method
        connection.connectTimeout = env.timeoutMs
        connection.readTimeout = env.timeoutMs
        connection.setRequestProperty("Accept", StudioProtocol.ACCEPT)
        connection.setRequestProperty("Accept-Language", StudioProtocol.ACCEPT_LANGUAGE)
        connection.setRequestProperty("User-Agent", StudioProtocol.USER_AGENT)
        if (body != null) {
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", StudioProtocol.FORM_CONTENT_TYPE)
        }
        if (jar != null && jar.cookie.isNotEmpty() && boundary.cookieTargetAllowed(urlText)) {
            connection.setRequestProperty("Cookie", jar.cookie)
        }
    }

    /** 响应上限：超过 MAX_BODY 就地失败（与引擎同一条 512KB 口径）。 */
    private fun readCapped(connection: HttpURLConnection, status: Int): String? {
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream ?: return ""
        val buffer = java.io.ByteArrayOutputStream()
        stream.use { input ->
            val chunk = ByteArray(8192)
            while (true) {
                val n = input.read(chunk)
                if (n < 0) break
                buffer.write(chunk, 0, n)
                if (buffer.size() > StudioProtocol.MAX_BODY) return null
            }
        }
        return buffer.toString(Charsets.UTF_8.name())
    }

    /** 请求 + 重定向：每一跳都过一遍边界；越界就地失败。 */
    fun httpCall(urlText: String, method: String, body: String?, jar: StudioJar?, form: Boolean): Call {
        val guard = StudioGuard(boundary, jar, form, boundary.originOf(urlText))
        var state = Hop(urlText, method, body)
        repeat(StudioProtocol.MAX_REDIRECTS + 1) {
            val res = rawRequest(state.url, state.method, state.body, jar)
            if (res is Raw.Failed) return Call.Failed(res.envelope)
            res as Raw.Reply
            mergeJar(jar, res, state.url)
            if (res.status !in REDIRECT_STATUSES || res.location.isEmpty()) {
                return Call.Reply(res.status, res.text, state.url)
            }
            val next = resolveNext(res.location, state.url)
                ?: return Call.Failed(netFailure("登录服务的重定向地址不合法"))
            guard.refuse(next, res.status, state.body)?.let { return Call.Failed(it) }
            state = nextState(state, res, next)
        }
        return Call.Failed(netFailure("登录服务重定向次数过多"))
    }

    /** Set-Cookie 只按这一跳的目的地收：越界主机的响应没有资格写 jar。 */
    private fun mergeJar(jar: StudioJar?, res: Raw.Reply, current: String) {
        if (jar != null && res.setCookies.isNotEmpty() && boundary.cookieTargetAllowed(current)) {
            jar.cookie = StudioCookie.mergeSetCookie(jar.cookie, res.setCookies)
        }
    }

    private fun nextState(state: Hop, res: Raw.Reply, next: String): Hop =
        if (res.status in PRESERVE_BODY) state.copy(url = next) else Hop(next, "GET", null)

    private fun resolveNext(location: String, current: String): String? = try {
        URI(current).resolve(location).toString()
    } catch (_: java.net.URISyntaxException) {
        null
    }

    companion object {
        private val REDIRECT_STATUSES = setOf(301, 302, 303, 307, 308)
        internal val PRESERVE_BODY = setOf(307, 308)
    }
}
