package zcx.datainsight.platform.studio

import java.net.URLEncoder
import org.json.JSONArray
import org.json.JSONObject

/**
 * 登录流程的共用件（批 CT-1-b）：验证双通路、失败信封归因、会话落盘、限流计数、表单编码。
 * 从 [StudioClient] 拆出来只为让两件事各自可读：动作件只写编排，这里只写"一句话该长什么样"。
 */
class StudioFlow(
    private val env: StudioEnv,
    private val store: StudioSessionStore,
    private val transport: StudioTransport,
    private val jar: StudioJar,
    private val now: () -> Long,
) {
    private var attemptCount = 0
    private var attemptFirstAt = 0L

    /**
     * 用一枚 cookie 现场验证两条通路：登录宿主 checkLogin（envelope code=200）与
     * Studio /api/projects（401/403 判不接受，2xx 判接受，其余未知）。
     * loginHost:false 的口径是**没拿到登录服务的承认**，不等于站点明确说不。
     */
    fun verifySession(cookie: String): JSONObject {
        val sessionJar = StudioJar(cookie)
        val check = transport.httpCall(
            env.loginHost + StudioProtocol.CHECK_PATH + "?lang=" + StudioProtocol.LANG, "GET", null, sessionJar, form = false,
        )
        val projects = transport.httpCall(env.apiBase + StudioProtocol.PROJECTS_PATH, "GET", null, sessionJar, form = false)
        val loginHostOk = check is StudioTransport.Call.Reply && StudioProtocol.envelopeOf(check.status, check.text).ok
        val studio: Any = when {
            projects !is StudioTransport.Call.Reply -> "unknown"
            projects.status == 401 || projects.status == 403 -> false
            projects.status in 200..299 -> true
            else -> "unknown"
        }
        return JSONObject().put("loginHost", loginHostOk).put("studio", studio)
    }

    fun replyEnvelope(res: StudioTransport.Call): StudioProtocol.Envelope? =
        if (res is StudioTransport.Call.Reply) StudioProtocol.envelopeOf(res.status, res.text) else null

    /** 失败归因：网络失败原样交回、HTTP 非 2xx、图形验证码、其余业务失败各一条。 */
    fun failureOf(res: StudioTransport.Call, envelope: StudioProtocol.Envelope?, action: String): JSONObject {
        if (res is StudioTransport.Call.Failed) return res.envelope
        val reply = res as StudioTransport.Call.Reply
        val judged = envelope ?: StudioProtocol.envelopeOf(reply.status, reply.text)
        if (!judged.httpOk) {
            return StudioProtocol.failure("${action}失败：登录服务返回 HTTP ${reply.status}", "model_unavailable")
        }
        if (StudioProtocol.needsCaptcha(judged.doc)) {
            return StudioProtocol.failure(
                "${action}需要图形验证码：应用内暂不支持人机校验，请在电脑浏览器登录 Step Studio 后复制 cookie，回到设置里用「粘贴登录态」",
                "needs_login",
            )
        }
        return StudioProtocol.failure("${action}失败：${StudioProtocol.messageOf(reply.status, judged.doc, jar.cookie)}", "invalid_params")
    }

    fun persistSession(cookie: String, source: String, studio: Any?): JSONObject {
        val verified = if (studio == true) true else if (studio == false) false else null
        return try {
            store.writeSession(cookie, source, verified)
            JSONObject().put("ok", true)
        } catch (e: StudioStoreException) {
            if (e.code == "no-session-path" || e.code == "bad-cookie") {
                StudioProtocol.failure("登录态保存不了：${e.message}", "capability_failed")
            } else {
                StudioProtocol.failure("登录态写盘失败：${e.message}", "capability_failed")
            }
        }
    }

    /** 站点清单：没有 id 的条目不是可选模型（跳过它，但不跳过整份清单）。 */
    fun collectModels(items: JSONArray?): JSONArray {
        val out = JSONArray()
        if (items == null) return out
        for (i in 0 until items.length()) {
            val entry = modelOf(items.optJSONObject(i)) ?: continue
            out.put(entry)
        }
        return out
    }

    private fun modelOf(item: JSONObject?): JSONObject? {
        val obj = item ?: return null
        val id = obj.opt("id") as? String ?: ""
        if (id.isEmpty()) return null
        val name = (obj.opt("name") as? String)?.ifEmpty { null } ?: id
        return JSONObject().put("id", id).put("name", name).put("isDefault", obj.opt("isDefault") == true)
    }

    fun noteAttempt() {
        val time = now()
        if (attemptFirstAt == 0L || time - attemptFirstAt > StudioProtocol.ATTEMPT_WINDOW_MS) {
            attemptCount = 0
            attemptFirstAt = time
        }
        attemptCount += 1
    }

    fun attemptsExhausted(): Boolean {
        val time = now()
        if (attemptFirstAt == 0L || time - attemptFirstAt > StudioProtocol.ATTEMPT_WINDOW_MS) return false
        return attemptCount >= StudioProtocol.MAX_LOGIN_ATTEMPTS
    }

    fun resetAttempts() {
        attemptCount = 0
        attemptFirstAt = 0L
    }

    fun formOf(vararg pairs: Pair<String, String>): String =
        pairs.joinToString("&") { (key, value) ->
            URLEncoder.encode(key, Charsets.UTF_8.name()) + "=" + URLEncoder.encode(value, Charsets.UTF_8.name())
        }
}
