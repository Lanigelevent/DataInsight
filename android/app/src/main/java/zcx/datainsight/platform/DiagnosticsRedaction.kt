package zcx.datainsight.platform

/**
 * 诊断包的脱敏权威（批 CT-1-e）：引擎 `stepx/lib/diagnostics.js` 的 `redactText` / `looksLikeCredential`
 * 逐字搬进本机。
 *
 * 为什么必须搬：这张「导出诊断包」的卡是用户唯一的自助取证通道，而**先脱敏再落盘**是它的安全前提
 * （M3-C-029 / D3-D-056）。引擎退役后若没有本机脱敏，要么砍掉这张卡（用户失去取证能力），
 * 要么把未脱敏的材料写出去（凭据进包）——两条都不接受，所以搬。
 *
 * 🔴 与另外两份脱敏件各守一段，不合并：
 *  - 这一件守**诊断包**：具体值替换 + 六道形态替换（含整行 Cookie / 私钥块）；
 *  - `CredentialRedaction` 守**自证原因与错误串**（四步，截 220 字）；
 *  - `studio/StudioCookie.redactSecrets` 守 Studio 登录态那一份。
 * 三份的形状不同是有意的：诊断包要抹整行 Cookie 与私钥块，错误串不需要也不该那么 aggressive。
 *
 * 对账凭据：`app/src/test/resources/diagnostics-baseline/baseline.json` 由
 * `android/diagnostics-baseline-build.mjs` **跑引擎现算**生成，`DiagnosticsParityTest` 逐案例比。
 */
object DiagnosticsRedaction {

    /** 与引擎同一枚占位串。 */
    const val REDACTED = "***"

    /**
     * 永远不当凭据、也永远不拿去全局替换的值（引擎 `NON_SECRET_VALUES` 逐字同形）。
     *
     * 为什么需要这张表：cookie 里除了会话票据还混着**标志位**（真机实测的登录态里就有 `_islogin=true`）。
     * 按「分段取值 ≥4 字符就算凭据」的旧规则，`true` 会被收进凭据集，而值替换是**无锚点子串替换**——
     * 于是整包里每一个 `true` 都变成 `***`：131 行审计日志有 123 行不再是合法 JSON，
     * `ok` / `enabled` / `ready` / `writable` 这些恰恰是排障要看的字段全被抹平（2026-10-27 真机诊断包实证）。
     */
    private val NON_SECRET_VALUES = Regex(
        "^(?:true|false|null|undefined|nan|none|no|yes|on|off|ok|default|auto|dev|test|prod|local|studio|sms|paste|" +
            "session|cookie|token|secret|password|anonymous|guest|[a-z]{2}[-_][a-z]{2,4}|\\d+|[a-z]{1,4})$",
        RegexOption.IGNORE_CASE,
    )

    /** 这个值像不像凭据——不像就别拿它去替换整包文本（宁可少抹一个通用词，不可打坏一份证据）。 */
    fun looksLikeCredential(value: String?): Boolean {
        val text = (value ?: "").trim()
        return text.length >= 4 && !NON_SECRET_VALUES.matches(text)
    }

    /* 六道形态替换，顺序与引擎逐字一致（顺序是刻意的：整行 Cookie 要在赋值形态之前抹）。 */
    private val SESSION_ASSIGN =
        Regex("(DSESSIONID|_uticket|_ckk)\\s*[=:]\\s*[^;,\\s\"']+", RegexOption.IGNORE_CASE)

    /** Cookie / Set-Cookie 是整行凭据：只抹第一段值等于把后半截留在包里。 */
    private val COOKIE_LINE =
        Regex("^\\s*(set-cookie|cookie)\\s*:\\s*.*$", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE))

    private val BEARER = Regex("\\bBearer\\s+[^\\s\"',;]+", RegexOption.IGNORE_CASE)

    private val SIGNED_HEADERS =
        Regex("\\b(x-sig|x-nonce|authorization)\\b\\s*[\"']?\\s*[:=]\\s*[\"']?[^\\s\"',;}]+", RegexOption.IGNORE_CASE)

    private val KEYED_VALUE = Regex(
        "([\"']?(?:cookie|cookies|set-cookie|authorization|token|password|passwd|secret|api[_-]?key|STEPX_HOST_TOKEN_VALUE)" +
            "[\"']?\\s*[:=]\\s*[\"']?)[^\\s\"',;}]+",
        RegexOption.IGNORE_CASE,
    )

    private val PRIVATE_KEY_BLOCK =
        Regex("(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\\s\\S]+?(-----END [A-Z ]*PRIVATE KEY-----)")

    /**
     * 从一段文本里抹掉凭据：先替换**具体值**（会话/令牌文件里读出来的），再抹常见的赋值形态。
     * 顺序是刻意的——值替换不依赖字段名，形态替换兜住「值换了、字段还在」的日志行；
     * 两层叠加，漏一层的代价可控。
     *
     * `secrets` 里短于 4 字符或属于通用词的值不算凭据（避免把整包的 `true` 抹平）。
     */
    fun redactText(text: String?, secrets: List<String> = emptyList()): String =
        redactTextCounted(text, secrets).first

    /**
     * 同 [redactText]，但把**替换了多少处**一起交回（MA-3.2 导出回执要这一读数）。
     *
     * 计数口径就是替换本身：值替换按非重叠出现次数累计，六道形态各按正则替换次数累计；
     * 顺序与 [redactText] 逐字一致——两件共用这一段，不另留一份"能计数的第二实现"。
     */
    fun redactTextCounted(text: String?, secrets: List<String> = emptyList()): Pair<String, Int> {
        var out = text ?: ""
        var hits = 0
        // 去重保插入序、再按长度**稳定**降序（引擎是 Set + 稳定 sort）：等长值的相对顺序也是读数的一部分，
        // 换成字母序会让 collectSecrets 的金标对不上（虽然替换结果通常一样，但"通常"不是判据）。
        val values = dedupLongestFirst(secrets)
        for (value in values) {
            val n = out.split(value).size - 1
            if (n > 0) {
                out = out.replace(value, REDACTED)
                hits += n
            }
        }
        out = counted(out, SESSION_ASSIGN) { "${it.groupValues[1]}=$REDACTED" }.let { hits += it.second; it.first }
        out = counted(out, COOKIE_LINE) { "${it.groupValues[1]}: $REDACTED" }.let { hits += it.second; it.first }
        out = counted(out, BEARER) { "Bearer $REDACTED" }.let { hits += it.second; it.first }
        out = counted(out, SIGNED_HEADERS) { "${it.groupValues[1]}=$REDACTED" }.let { hits += it.second; it.first }
        out = counted(out, KEYED_VALUE) { "${it.groupValues[1]}$REDACTED" }.let { hits += it.second; it.first }
        out = counted(out, PRIVATE_KEY_BLOCK) { "${it.groupValues[1]}$REDACTED${it.groupValues[2]}" }
            .let { hits += it.second; it.first }
        return out to hits
    }

    private fun counted(text: String, re: Regex, replace: (MatchResult) -> String): Pair<String, Int> {
        var n = 0
        val out = re.replace(text) { match ->
            val replacement = replace(match)
            // 已经是占位串的形态不再计数：重复脱敏同一份文本时，字节与命中数都应幂等。
            if (replacement != match.value) n += 1
            replacement
        }
        return out to n
    }

    /**
     * 收集「要抹掉的具体值」：判定只有一份（[looksLikeCredential]），
     * cookie 分段与整串走同一条尺子——否则这里收进一个 `true`，写出去时就被替换成一整包的 `***`。
     *
     * 本机来源由调用方交进来（Key / Studio cookie / 宿主令牌文件内容），这一层不读盘、不联网。
     */
    fun collectSecrets(candidates: List<String?>): List<String> = dedupLongestFirst(candidates)

    /** 去重（保插入序）→ 只留像凭据的 → 按长度稳定降序。引擎 `[...new Set(...)].sort((a,b)=>b.length-a.length)` 的同形件。 */
    private fun dedupLongestFirst(candidates: List<String?>): List<String> {
        val seen = LinkedHashSet<String>()
        for (candidate in candidates) {
            val value = (candidate ?: "").trim()
            if (looksLikeCredential(value)) seen.add(value)
        }
        return seen.sortedByDescending { it.length }
    }

    /** cookie 整串 + 逐段值都要收（引擎 `collectSecrets` 的同形拆法）。 */
    fun cookieSecrets(cookie: String?): List<String> {
        val whole = (cookie ?: "").trim()
        if (whole.isEmpty()) return emptyList()
        val out = ArrayList<String>()
        out.add(whole)
        for (part in whole.split(';')) {
            val eq = part.indexOf('=')
            if (eq > 0) out.add(part.substring(eq + 1))
        }
        return out
    }
}
