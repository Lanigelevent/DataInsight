package zcx.datainsight.platform.studio

import org.json.JSONObject
import org.json.JSONTokener

/**
 * Step Studio 站点协议的常量与纯函数（批 CT-1-b：协议从引擎 `stepx/lib/studio-login.js` 搬进本机）。
 *
 * 纪律：这里的每一个常量、路径、表单字段与拒绝文案都**逐字取自引擎源**，
 * ci-probe 的 `studio-protocol-drift` 拿着一份尺子逐条对读——本文件里不许发明
 * 引擎没有的措辞或取值（两处各写一套正是这次搬迁要消灭的形状）。
 * 本件零 I/O、零 Android 依赖：JVM 单测直接求值。cookie 规整件在 StudioCookie.kt（同一把漂移尺扫两份）。
 */
object StudioProtocol {
    const val DEFAULT_LOGIN_HOST = "https://login-studio.stepx.com"
    const val DEFAULT_API_BASE = "https://studio.stepx.com"
    const val SEND_PATH = "/uc/system/sendNoLoginVcode"
    const val LOGIN_PATH = "/sso/new/vCodeUnionLogin"
    const val CHECK_PATH = "/login/new/login.html"
    const val MODELS_PATH = "/api/chat-models"
    const val PROJECTS_PATH = "/api/projects"
    const val ACCOUNT_BELONG = "stepos"
    const val VCODE_TYPE = "21"
    const val VALIDATE_CODE_TYPE = "phone_code_validate"
    const val LANG = "zh_CN"
    const val GEETEST_VERSION = "4"
    const val DEFAULT_SEND_COOLDOWN_MS = 60_000L
    const val DEFAULT_TIMEOUT_MS = 15_000
    const val MAX_REDIRECTS = 4
    const val MAX_BODY = 512 * 1024
    const val MAX_LOGIN_ATTEMPTS = 6
    const val ATTEMPT_WINDOW_MS = 10 * 60 * 1000L
    const val DEFAULT_MODEL = "auto"
    const val USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    const val ACCEPT = "application/json, text/plain, */*"
    const val ACCEPT_LANGUAGE = "zh-CN,zh;q=0.9"
    const val FORM_CONTENT_TYPE = "application/x-www-form-urlencoded"

    val MODEL_PATTERN = Regex("^[A-Za-z0-9][A-Za-z0-9 ._\\-\\[\\]]{0,63}$")
    val DEVICE_ID_PATTERN = Regex("^[0-9a-f]{8,64}$", RegexOption.IGNORE_CASE)
    val CODE_PATTERN = Regex("^\\d{4,6}$")
    val MAINLAND_PATTERN = Regex("^1[3-9]\\d{9}$")
    val FS_REASON = Regex("^[A-Z][A-Z0-9_-]{0,23}$")
    private val CAPTCHA_REDIRECT = Regex("captcha|geetest|ct4|verify", RegexOption.IGNORE_CASE)

    /** 站点目录拿不到时的兜底（id 与名称来自引擎 2026-10 的实测目录，不是猜的）。 */
    val FALLBACK_MODELS: List<Triple<String, String, Boolean>> = listOf(
        Triple("auto", "Auto", true),
        Triple("step-5-preview", "Step 5 Preview", false),
        Triple("deepseek-flash[1m]", "DeepSeek V4.1 Flash", false),
    )

    /* EX-09 三种越界拒绝的文案（唯一出处，逐字取自引擎）：措辞住在协议件里，
     * 传输件只负责选哪一种（studio-protocol-drift 拿这把尺子逐字对读）。 */
    const val REFUSAL_PLAIN =
        "Step Studio 的登录地址是明文 HTTP：手机号与登录态不会发往非本机地址。请检查登录主机配置（只允许 https，或 127.0.0.1/localhost 的调试地址）"
    const val REFUSAL_BODY =
        "Step Studio 登录服务把这张表单重定向到了另一个主机：手机号与验证码只回同源，应用不会跟着发。请重试；若持续如此，请在电脑浏览器登录 studio.stepx.com 后用「粘贴登录态」"
    const val REFUSAL_CROSS =
        "Step Studio 登录服务把请求重定向到了未配置的地址：为守住凭据，应用不跟随该跳转。请重试；若持续如此，请在电脑浏览器登录 studio.stepx.com 后用「粘贴登录态」"

    /** 失败原因的机器码登记表（与引擎 error-code.js 同一份值域；表外值一律归 capability_failed）。 */
    private val KNOWN_CODES = setOf(
        "not_yet", "unknown_method", "invalid_params", "timeout",
        "unauthorized", "needs_login", "model_unavailable", "capability_failed",
    )

    fun trimUrl(text: String): String = text.trim().replace(Regex("/+$"), "")

    /** 账号规整（与网页端 V(account, cycode) 逐字等价）：已含冒号原样；裸大陆 11 位补 00<区号>:。 */
    fun normalizeAccount(phone: String?, cycode: String?): String {
        val text = (phone ?: "").trim()
        if (text.isEmpty()) return ""
        if (text.contains(':')) return text
        val digits = (cycode ?: "86").replace(Regex("^\\+"), "").trim().ifEmpty { "86" }
        return if (Regex("^\\d+$").matches(text) && MAINLAND_PATTERN.matches(text)) "00$digits:$text" else text
    }

    /** 手机号打码（只给文案用；不含完整号码）。 */
    fun maskAccount(account: String): String {
        val tail = account.takeLast(4)
        return if (tail.isNotEmpty()) "…$tail" else ""
    }

    /** 失败信封（唯一一份形状）：error 恒在，code 必须在登记表内。 */
    fun failure(error: String, code: String): JSONObject {
        val text = error.trim()
        val chosen = if (code in KNOWN_CODES) code else "capability_failed"
        return JSONObject()
            .put("ok", false)
            .put("error", text.ifEmpty { "未给出失败原因（实现漏了可读中文）" })
            .put("code", chosen)
    }

    fun ok(result: JSONObject): JSONObject = JSONObject().put("ok", true).put("result", result)

    /** 业务信封判定：HTTP 2xx **且** code === "200" 才算成功（HTTP 200 也可能是业务失败）。 */
    fun envelopeOf(status: Int, text: String): Envelope {
        val doc = try {
            JSONTokener(text).nextValue() as? JSONObject
        } catch (_: org.json.JSONException) {
            null
        }
        val codeValue = doc?.opt("code")
        val code = if (codeValue != null && codeValue != JSONObject.NULL) codeValue.toString() else ""
        val httpOk = status in 200..299
        return Envelope(doc, code, httpOk, httpOk && code == "200")
    }

    data class Envelope(val doc: JSONObject?, val code: String, val httpOk: Boolean, val ok: Boolean)

    /** 站点要求图形验证码时的唯一口径：不假装能过，交回用户换一条路。 */
    fun needsCaptcha(doc: JSONObject?): Boolean {
        if (doc == null) return false
        if (doc.opt("needCaptcha") == true || doc.opt("need_captcha") == true) return true
        return CAPTCHA_REDIRECT.containsMatchIn(doc.opt("redirect")?.toString() ?: "")
    }

    /** 服务端 message 优先；没有就如实说 HTTP 状态。出来的串必须过脱敏。 */
    fun messageOf(status: Int, doc: JSONObject?, jarCookie: String): String {
        val raw = doc?.opt("message")?.toString()?.ifEmpty { null }
            ?: doc?.opt("msg")?.toString()?.ifEmpty { null }
        val text = raw ?: "登录服务返回 HTTP $status"
        return StudioCookie.redactSecrets(text, jarCookie)
    }
}
