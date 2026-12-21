package zcx.datainsight.platform.agent

/**
 * 出站 PII 脱敏（I1）：云通道的内容面，补在「同意面」之外。
 *
 * 与另外两份脱敏件各守一段，**不合并词表**：
 *  - 这里守**出站内容**（手机号 / 证件号 / 邮箱 / Luhn 校验通过的银行卡 / 带币种前缀的金额 / 自定义词）；
 *  - `DiagnosticsRedaction` 守**诊断包**（Cookie / 私钥块 / 赋值形态）；
 *  - `CredentialRedaction` 守**自证原因与错误串**。
 *
 * 三条口径：
 *  1. 只做确定性替换，不调模型；纯函数，可在 JVM 逐形态对账。
 *  2. 发出去的值仍是原文里的 id/数字，仅命中段替换为占位；报告抬头另报命中总数。
 *  3. 负对照先行：订单号/长编号不因长度被误杀——银行卡要求 Luhn 校验通过，金额要求币种前缀。
 */
data class RedactionSummary(
    val hits: Int,
    val counts: Map<String, Int>,
)

object EgressRedaction {

    private val PHONE = Regex("(?<![0-9])1[3-9][0-9]{9}(?![0-9])")
    private val ID = Regex("(?<![0-9Xx])[0-9]{17}[0-9Xx](?![0-9Xx])")
    private val EMAIL = Regex("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}")
    private val CARD = Regex("(?<![0-9])[0-9]{16,19}(?![0-9])")
    /* 只抹带币种前缀的金额：裸数字是数据面，把 1200 这类值也抹掉会让报告失去信息量。 */
    private val AMOUNT = Regex("(?<![0-9A-Za-z])[¥￥\\$]\\s?[0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?(?![0-9])")
    private const val CUSTOM = "[自定义词]"
    private val RESERVED = setOf("手机号", "身份证号", "邮箱", "银行卡", "金额", "自定义词")

    /** 单段文本 → 脱敏后文本 + 命中统计。 */
    fun redact(text: String, customTerms: List<String> = emptyList()): Pair<String, RedactionSummary> {
        var out = text
        val counts = linkedMapOf<String, Int>()

        fun apply(kind: String, re: Regex, label: String, keep: (String) -> Boolean = { true }) {
            var n = 0
            out = re.replace(out) { m ->
                if (!keep(m.value)) m.value else {
                    n++
                    label
                }
            }
            if (n > 0) counts[kind] = (counts[kind] ?: 0) + n
        }

        apply("手机号", PHONE, "[手机号]")
        apply("身份证号", ID, "[身份证号]")
        apply("邮箱", EMAIL, "[邮箱]")
        apply("银行卡", CARD, "[银行卡]") { luhn(it) }
        apply("金额", AMOUNT, "[金额]")
        for (term in customTerms.map { it.trim() }.filter { it.length >= 2 && it !in RESERVED }.distinct()) {
            var n = 0
            out = Regex(Regex.escape(term)).replace(out) {
                n++
                CUSTOM
            }
            if (n > 0) counts["自定义词"] = (counts["自定义词"] ?: 0) + n
        }
        return out to RedactionSummary(counts.values.sum(), counts)
    }

    /** 一次模型请求的全部消息：逐条脱敏，汇总命中数；角色不动。 */
    fun redactMessages(
        messages: List<Pair<String, String>>,
        customTerms: List<String> = emptyList(),
    ): Pair<List<Pair<String, String>>, RedactionSummary> {
        var hits = 0
        val counts = linkedMapOf<String, Int>()
        val out = messages.map { (role, content) ->
            val (redacted, summary) = redact(content, customTerms)
            hits += summary.hits
            for ((kind, n) in summary.counts) counts[kind] = (counts[kind] ?: 0) + n
            role to redacted
        }
        return out to RedactionSummary(hits, counts)
    }

    /** Luhn 校验：只把校验位成立的 16–19 位数字当银行卡；订单号/长编号不误杀。 */
    internal fun luhn(value: String): Boolean {
        if (value.length !in 16..19 || value.any { it !in '0'..'9' }) return false
        var sum = 0
        var double = false
        for (i in value.indices.reversed()) {
            var digit = value[i] - '0'
            if (double) {
                digit *= 2
                if (digit > 9) digit -= 9
            }
            sum += digit
            double = !double
        }
        return sum % 10 == 0
    }
}
