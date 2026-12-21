package zcx.datainsight.platform

/**
 * 凭据脱敏（批 CT-1-e）：错误串与自证原因出这一层之前的唯一洗法。
 *
 * 为什么要在本机再有一份：引擎那份 `stepx/lib/real-model.js` 的 `redactCredential` 是
 * `/model-verify` 回执里「模型名与原因」的洗法，界面上的自证卡要显示这些字符串 ⇒ 拔了引擎
 * 这一路就没人洗了。批 CT-1-e 先给进程内那一路补上本机供给方，引擎那侧到 CT-1-f 统一退役。
 *
 * 🔴 **三处脱敏各守一段形状，不许合并**（C-001 的反面用法）：
 *  - 这一件守「自家 Key + 会话 cookie 形态 + `Bearer` / `sk-` 两种 Key 形状」，与引擎逐字同形；
 *  - `platform/studio/StudioCookie.kt` 的 `redactSecrets` 守 Studio 登录态那一份；
 *  - `platform/EngineSecretMask.kt` 守引擎 stdout，占位符是 `‹已脱敏›`、形状表完全不同，且它是退役件。
 * 把三份并成一份 = 造出一个「看起来什么都能洗」的第四个形状，谁都验不动谁。
 */
object CredentialRedaction {

    /** 与引擎同一枚占位串（界面上的自证原因、金标对账都按这个字面比）。 */
    const val REDACTED = "***"

    /**
     * 会话 cookie 的值要多长才当凭据（引擎 `redactSecrets` 里那个 4）。
     * 短于此的（`true` / `ab`）不能拿去整串替换——真机实测那份登录态里就有 `_islogin=true`，
     * 换上去就把整包的 `true` 一起抹平，恰恰是排障要看的字段（引擎侧 2026-10-27 实证）。
     */
    const val SECRET_MIN_LEN = 4

    /** 与引擎 `text()` 同形：null/缺省折成空串，再 trim。 */
    private fun text(value: String?): String = value?.trim() ?: ""

    /**
     * `(DSESSIONID|_uticket|_ckk) = 值` 这类会话赋值形态：只换值，保留名字——
     * 排障时要看得见「是哪一类票据在场」，整串抹掉就把线索一起擦了。
     */
    private val SESSION_COOKIE =
        Regex("(DSESSIONID|_uticket|_ckk)\\s*[=:]\\s*[^;,\\s\"']+", RegexOption.IGNORE_CASE)

    /** `Bearer <key>` 形状：至少 4 位才当凭据，短词（`Bearer none`）不许被误伤成已脱敏。 */
    private val BEARER = Regex("Bearer\\s+[A-Za-z0-9._~+/=-]{4,}", RegexOption.IGNORE_CASE)

    /** `sk-<key>` 形状（OpenAI 兼容那族的 Key 前缀）。 */
    private val SK_KEY = Regex("\\bsk-[A-Za-z0-9._~-]{4,}")

    /**
     * 无条件脱敏：顺序是刻意的——先按**值**整串替换我们自己的 Key（哪怕它短于 4 位、哪怕它出现在
     * 服务商回显的 body 里），再交给会话 cookie 的洗法，最后兜住两种常见 Key 形状。
     *
     * `key` 为空时只做后三步（与引擎 `redactCredential(raw, '')` 同形——`safeReason` 就是这么调的）。
     */
    fun redact(input: String?, key: String = ""): String {
        val secret = text(key)
        var out = input ?: ""
        if (secret.isNotEmpty()) {
            out = out.replace(secret, REDACTED)
            // 引擎这一步把自家 Key 当成一枚 cookie 值再走一遍（长度阈值一致 ⇒ 同一条替换，幂等）。
            if (secret.length >= SECRET_MIN_LEN) out = out.replace(secret, REDACTED)
        }
        out = SESSION_COOKIE.replace(out) { m -> "${m.groupValues[1]}=$REDACTED" }
        out = BEARER.replace(out, "Bearer $REDACTED")
        return SK_KEY.replace(out, "sk-$REDACTED")
    }

    /**
     * 出模块前唯一的洗法（引擎 `safeReason` 的同形件）：先 trim、再截 220 字、最后脱敏。
     *
     * 截断在脱敏**之前**：一条塞了几千字的 Key 的回执，先切短再洗，
     * 洗不出来的部分也就不可能进界面——顺序反过来就是"截掉的尾巴里还藏着凭据"。
     */
    fun safeReason(value: String?): String {
        val raw = text(value).take(220)
        return if (raw.isNotEmpty()) redact(raw) else ""
    }
}
