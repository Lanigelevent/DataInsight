package zcx.datainsight.platform

/** 模型原始回包拆成“可展示正文”和“默认折叠的诊断材料”。 */
data class SanitizedReport(
    val body: String,
    val diagnostics: String,
    /** false = 原稿没有可交付的报告结构，调用方应回落确定性正文。 */
    val isValid: Boolean = true,
)

/**
 * 报告出口净化：思考、推理、解析步骤、提示词与调试段不进入正文，但原样保留到 diagnostics。
 * 只识别明确的段标题/标签，不按关键词删正文，避免把真实报告内容误当过程说明。
 */
object ReportResponseSanitizer {
    private val tagged = Regex(
        "<(thinking|reasoning|analysis|debug|prompt|parse|解析|思考过程|推理说明|提示词|调试信息)>[\\s\\S]*?</\\1>",
        RegexOption.IGNORE_CASE,
    )
    private val heading = Regex(
        "(?m)^(?:#{1,6}\\s*)?(思考过程|推理说明|分析过程|解析步骤|提示词|调试信息|内部推理)\\s*[:：]?\\s*$",
    )
    private val reportHeading = Regex(
        "(?m)^(?:#{1,6}\\s+\\S|\\*\\*[^*\\n]{2,48}\\*\\*\\s*$)",
    )
    private val reasoningPreamble = Regex(
        "(?i)(okay,? let'?s see|first,? i need|the user provided|let me|i need to|we need|" +
            "好的[，,]?用户让我|首先[，,]?用户|我需要|接下来[，,]?用户|另外[，,]?用户|需要注意|最后[，,]?确保|综上所述[，,]?我需要|先核对|再组织)",
    )
    private val embeddedReasoning = Regex(
        "(?i)(用户可能(?:在此处)?被截断|需要从.{0,80}(?:断点|之后继续)|根据(?:之前的对话|用户提供的原始数据)|" +
            "用户(?:可能没有完全输入|给出的当前报告)|当前报告的最后一段|直接接着最后一个字后写|" +
            "不需要重复已有的内容|不加.续|需要确保(?:新增内容|整个报告|所有数字)|需要检查是否有遗漏|" +
            "用户希望保持专业严谨|looking at the sample data|need to check if|potential issues could be|" +
            "another point is|all right\\.|the current report has|i should focus|wait,? no)"
    )
    private val followupReasoning = Regex(
        "(?i)(好的[，,]?用户(?:现在)?(?:提到|让我|希望|需要)|首先[，,]?我需要|用户提供了(?:数据)?摘要|" +
            "需要根据之前(?:的对话|回复|报告)|回顾之前(?:的对话|回复)|确保理解正确|" +
            "我需要(?:回顾|核对|检查|分析|整理|继续)|let me review|i need to review|the user provided a summary)"
    )

    private fun sanitizeEmbeddedReasoning(
        body: String,
        diagnostics: StringBuilder,
        requireReportShape: Boolean,
    ): SanitizedReport? {
        if (!embeddedReasoning.containsMatchIn(body)) return null
        diagnostics.append(body).append("\n\n")
        if (requireReportShape) {
            return SanitizedReport("", diagnostics.toString().trim(), isValid = false)
        }
        val cleaned = body.split(Regex("(?:\\n[ \\t]*){2,}"))
            .filterNot { embeddedReasoning.containsMatchIn(it) }
            .joinToString("\n\n")
            .trim()
        return SanitizedReport(cleaned, diagnostics.toString().trim())
    }

    /** 追问答复只留可交付回答；过程性续写稿整份退回诊断，由调用方回落事实账本。 */
    fun sanitizeFollowup(raw: String): SanitizedReport {
        val cleaned = sanitize(raw, requireReportShape = false)
        val diagnostics = listOf(raw, cleaned.diagnostics).filter { it.isNotBlank() }.distinct().joinToString("\n\n")
        if (cleaned.body.isBlank() || followupReasoning.containsMatchIn(cleaned.body)) {
            return SanitizedReport("", diagnostics, isValid = false)
        }
        return cleaned
    }

    fun sanitize(raw: String, requireReportShape: Boolean = false): SanitizedReport {
        val text = raw.replace("\r\n", "\n").replace('\r', '\n').trim()
        if (text.isBlank()) return SanitizedReport("", "", isValid = !requireReportShape)
        val diagnostics = StringBuilder()
        var body = tagged.replace(text) { match ->
            diagnostics.append(match.value).append("\n\n")
            ""
        }
        val lines = body.lines()
        val kept = ArrayList<String>()
        var dropping = false
        for (line in lines) {
            if (heading.containsMatchIn(line)) {
                dropping = true
                diagnostics.append(line).append('\n')
                continue
            }
            if (dropping) {
                diagnostics.append(line).append('\n')
            } else {
                kept.add(line)
            }
        }
        body = kept.joinToString("\n").trim()
        body = body.removePrefix("以下是报告正文：").removePrefix("报告正文：").trim()
        sanitizeEmbeddedReasoning(body, diagnostics, requireReportShape)?.let { return it }
        if (!requireReportShape) return SanitizedReport(body, diagnostics.toString().trim())
        if (body.isBlank()) return SanitizedReport("", diagnostics.toString().trim(), isValid = false)

        val firstHeading = reportHeading.find(body)
        if (firstHeading != null && firstHeading.range.first > 0) {
            val preamble = body.substring(0, firstHeading.range.first).trim()
            if (reasoningPreamble.containsMatchIn(preamble)) {
                diagnostics.append(preamble).append("\n\n")
                body = body.substring(firstHeading.range.first).trim()
            }
        } else if (firstHeading == null && reasoningPreamble.containsMatchIn(body)) {
            diagnostics.append(body)
            return SanitizedReport("", diagnostics.toString().trim(), isValid = false)
        }
        return SanitizedReport(body, diagnostics.toString().trim())
    }
}
