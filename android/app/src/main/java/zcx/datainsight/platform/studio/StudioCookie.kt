package zcx.datainsight.platform.studio

/** cookie 规整的纯函数（批 CT-1-b，逐字取自引擎 model-studio.js / studio-login.js）。 */
object StudioCookie {
    const val COOKIE_MAX = 8192
    private val SET_COOKIE_LINE = Regex("^([^=;\\s]+)=([^;]*)")
    private val SESSION_ASSIGN = Regex("(DSESSIONID|_uticket|_ckk)\\s*[=:]\\s*[^;,\\s\"']+", RegexOption.IGNORE_CASE)

    /** 规整 cookie 头：空/含换行/超长一律视为没有（拒绝头部注入）。 */
    fun normalizeCookie(raw: String?): String {
        val text = (raw ?: "").trim()
        return if (text.isEmpty() || Regex("[\\r\\n]").containsMatchIn(text) || text.length > COOKIE_MAX) "" else text
    }

    private fun cookiePairs(cookieHeader: String): List<Pair<String, String>> =
        cookieHeader.split(';').mapNotNull { part ->
            val text = part.trim()
            val eq = text.indexOf('=')
            if (eq >= 0) text.substring(0, eq) to text.substring(eq + 1) else null
        }

    /** 站点会轮换会话 cookie：Set-Cookie 里出现过的名字按新值覆盖旧值，其余保持原样。 */
    fun mergeSetCookie(cookieHeader: String, setCookieLines: List<String>): String {
        val jar = LinkedHashMap<String, String>()
        for (part in cookieHeader.split(';')) {
            val text = part.trim()
            val eq = text.indexOf('=')
            if (eq >= 0) jar[text.substring(0, eq)] = text
        }
        for (line in setCookieLines) {
            val matched = SET_COOKIE_LINE.find(line) ?: continue
            jar[matched.groupValues[1]] = "${matched.groupValues[1]}=${matched.groupValues[2]}"
        }
        return jar.values.joinToString("; ")
    }

    /** 把 cookie 的值与会话 cookie 的赋值形态从任意文本里抹掉（错误串唯一出口）。 */
    fun redactSecrets(text: String, cookieHeader: String = ""): String {
        var out = text
        for ((_, value) in cookiePairs(cookieHeader)) {
            if (value.length >= 4) out = out.replace(value, "***")
        }
        return SESSION_ASSIGN.replace(out) { "${it.groupValues[1]}=***" }
    }
}
