package zcx.datainsight.platform.export

import zcx.datainsight.platform.DiagnosticsRedaction
import zcx.datainsight.platform.agent.EgressRedaction

/**
 * 导出/分享前的脱敏件（MA-3.2）：渲染层只接收这一种形状，不再接收裸 Markdown。
 *
 * 两把尺子各管一段、都不新造：
 *  - 凭据走 [DiagnosticsRedaction]（Cookie / Bearer / 赋值形态 / 私钥块 + 具体值）；
 *  - PII 走 [EgressRedaction]（手机号 / 身份证 / 邮箱 / Luhn 银行卡 / 带币种金额 / 自定义词）。
 *
 * 口径三条：
 *  1. 确定性替换，不调模型；同一段文本两次脱敏结果不变（占位串不会再次命中）。
 *  2. **不承诺匿名**：只检查已知形态；界面截图与数据表原文不在这把尺子里。
 *  3. 命中数进回执（用户看得见），但不把原文或命中的具体值写进回执。
 */
enum class SanitizedSource(val label: String) {
    REPORT("报告"),
    ARCHIVE("报告历史"),
    TEXT_RECORD("正文记录"),
    DATA_TABLE("数据表"),
}

data class SanitizationSummary(
    val credentialHits: Int,
    val piiHits: Int,
    val customTermHits: Int,
    /** 分类命中数（凭据 / 手机号 / 邮箱…），只含命中的类别。 */
    val counts: Map<String, Int>,
    val source: SanitizedSource,
) {
    val totalHits: Int get() = credentialHits + piiHits + customTermHits

    /** 「凭据 2 / 手机号 1」；没有命中就是空串。 */
    val detail: String
        get() = counts.entries.joinToString(" / ") { "${it.key} ${it.value}" }

    /** 回执与预览的主句：命中就报数，没命中不写成"通过"。 */
    val headline: String
        get() = if (totalHits == 0) {
            "未命中已知凭据或 PII 形态"
        } else {
            "已脱敏 $totalHits 处" + if (detail.isNotEmpty()) "（$detail）" else ""
        }

    val caveat: String get() = Caveat

    companion object {
        /** 这句是承诺边界：任何时候都不许把它改写成"已匿名"。 */
        const val Caveat = "只做确定性形态检查，不保证匿名；界面截图与数据表原文不在此列。"

        /** 数据表按原文导出时的提示（不冒充脱敏件）。 */
        const val RawDataNote = "数据表按原文导出（未做脱敏，不保证匿名）。"
    }
}

/**
 * 一份已完成脱敏、可交给渲染层的文档。
 *
 * 生产路径只经 [ReportSanitizer.sanitize] 生成；"绕过脱敏器直接拼 DTO" 由结构探针的
 * `sanitized-export` 变异抓红（类型本身挡不住同模块的构造调用，这道边界靠判据守）。
 */
data class SanitizedReportDocument(
    val title: String,
    val markdown: String,
    val summary: SanitizationSummary,
) {
    /** 片段预览（分享/导出回执用）：前 [PreviewChars] 个字符，截断就带省略号。 */
    val preview: String
        get() {
            val text = markdown.trim()
            if (text.isEmpty()) return ""
            return if (text.length <= PreviewChars) text else text.take(PreviewChars) + "…"
        }

    companion object {
        const val PreviewChars = 280
    }
}

/** 分享前预览的读数面：标题、脱敏读数、已脱敏片段。整份正文只在确认后才取。 */
data class SharePreviewState(
    val title: String,
    val summary: SanitizationSummary,
    val snippet: String,
)

/** 分享内容的预判：加密分享链接是"已经封装好的导引"，不再过预览。 */
object ShareTextPolicy {
    const val LinkPrefix = "datainsight://share"

    fun isPrebuiltLink(text: String): Boolean = text.trim().startsWith(LinkPrefix)
}

object ReportSanitizer {

    /**
     * 把标题与正文一起脱敏，交回 [SanitizedReportDocument]。
     *
     * [secrets] 是调用方从本机读出的具体值（模型 Key / Studio 会话 / 宿主令牌），只用于值替换；
     * 这一层不读盘、不联网。空正文合法（数据表导出没有报告正文）。
     */
    fun sanitize(
        title: String,
        markdown: String,
        secrets: List<String> = emptyList(),
        customTerms: List<String> = emptyList(),
        source: SanitizedSource,
    ): SanitizedReportDocument {
        val titlePass = sanitizeText(title, secrets, customTerms)
        val bodyPass = sanitizeText(markdown, secrets, customTerms)
        val counts = LinkedHashMap<String, Int>()
        val credentialHits = titlePass.credentialHits + bodyPass.credentialHits
        if (credentialHits > 0) counts["凭据"] = credentialHits
        for ((kind, n) in titlePass.counts) counts[kind] = (counts[kind] ?: 0) + n
        for ((kind, n) in bodyPass.counts) counts[kind] = (counts[kind] ?: 0) + n
        return SanitizedReportDocument(
            title = titlePass.text,
            markdown = bodyPass.text,
            summary = SanitizationSummary(
                credentialHits = credentialHits,
                piiHits = (titlePass.counts.values.sum() + bodyPass.counts.values.sum()) -
                    (titlePass.customHits + bodyPass.customHits),
                customTermHits = titlePass.customHits + bodyPass.customHits,
                counts = counts,
                source = source,
            ),
        )
    }

    /** 数据表导出的形状：只有名字要脱敏，正文本来就不进报告渲染层。 */
    fun dataTable(name: String, secrets: List<String> = emptyList()): SanitizedReportDocument =
        sanitize(name, "", secrets, source = SanitizedSource.DATA_TABLE)

    private data class TextPass(
        val text: String,
        val credentialHits: Int,
        /** PII 分类命中数（含「自定义词」这一项）；自定义词另有 [customHits] 单独计数。 */
        val counts: Map<String, Int>,
        val customHits: Int,
    )

    private fun sanitizeText(text: String, secrets: List<String>, customTerms: List<String>): TextPass {
        val (clean, credentials) = DiagnosticsRedaction.redactTextCounted(text, secrets)
        val (masked, pii) = EgressRedaction.redact(clean, customTerms)
        val counts = LinkedHashMap(pii.counts)
        val custom = counts["自定义词"] ?: 0
        return TextPass(masked, credentials, counts, custom)
    }
}
