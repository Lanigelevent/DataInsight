package zcx.datainsight.platform.text

/**
 * T2：一次模型总结的**宿主报告形状**——上游 `TextSummary`（模型产出）＋ 本仓机检
 * （[TextCiteCheck]）的并集。界面、导出、归档都读这一份；不出现"屏上一套、导出另一套"。
 *
 * 性质句 [NATURE_LINE] 只在这里定义一份：正文是模型生成、可能出错；回指三态是机检结果，
 * 不是模型自评。任何一个界面把它改写成"已核"都必须先过这里。
 */
data class TextSummaryReport(
    val kind: TextReportKind,
    val datasetId: String,
    val datasetName: String,
    /** 由谁生成说法（如「本机模型（本地推理）」「Studio 通道」）：与实际通道同源，不写内部 slug。 */
    val channelLabel: String,
    val model: String,
    val summary: String,
    /** 模型回包中的过程与调试内容；默认折叠，不进入摘要正文。 */
    val diagnostics: String = "",
    val points: List<CheckedPoint>,
    val numbers: List<CheckedNumber>,
    /** 上游如实报的失败块（0 起始块号）；非空 ⇒ 总结未覆盖那些材料。 */
    val failedChunks: List<Int>,
    val route: String,
    val chunkCount: Int,
    val durationMs: Long,
    val totalTokens: Int,
    val generatedAt: Long,
) {
    val verifiedPoints: List<CheckedPoint> get() = points.filter { it.state == CiteState.VERIFIED }
    val uncheckedPoints: List<CheckedPoint> get() = points.filter { it.state == CiteState.UNCHECKED }
    val verifiedNumbers: List<CheckedNumber> get() = numbers.filter { it.state == CiteState.VERIFIED }
    val uncheckedNumbers: List<CheckedNumber> get() = numbers.filter { it.state == CiteState.UNCHECKED }

    /** 一句话口径：标题副行与导出文首共用。 */
    fun caption(): String = "模型总结（${kind.label}）· $channelLabel · $model" +
        if (failedChunks.isEmpty()) "" else " · ${failedChunks.size} 块失败"

    fun markdown(): String {
        val lines = mutableListOf<String>()
        lines += "# $datasetName · ${kind.label}"
        lines += ""
        lines += "> $NATURE_LINE"
        lines += ""
        lines += "## 摘要（模型生成）"
        lines += ""
        lines += summary
        appendPoints(lines)
        appendNumbers(lines)
        appendCoverage(lines)
        return lines.joinToString("\n")
    }

    private fun appendPoints(lines: MutableList<String>) {
        if (points.isEmpty()) return
        lines += ""
        lines += "## 要点回指（${points.size} 条 · 已核 ${verifiedPoints.size} · 未核 ${uncheckedPoints.size}）"
        for (p in points) {
            val stateTag = if (p.state == CiteState.VERIFIED) "已核" else "未核（${p.why}）"
            lines += "- 段 ${p.segmentIndex} · $stateTag：${p.text}"
            if (p.quote.isNotBlank()) lines += "  - 引文：${p.quote}"
        }
    }

    private fun appendNumbers(lines: MutableList<String>) {
        if (numbers.isEmpty()) return
        lines += ""
        lines += "## 数字回指（${numbers.size} 个 · 已核 ${verifiedNumbers.size} · 未核 ${uncheckedNumbers.size}）"
        for (n in numbers) {
            val stateTag = if (n.state == CiteState.VERIFIED) "已核" else "未核（${n.why}）"
            lines += "- ${n.number} · 锚点 ${n.anchor} · $stateTag"
        }
    }

    private fun appendCoverage(lines: MutableList<String>) {
        lines += ""
        lines += "## 覆盖说明"
        lines += ""
        lines += "- 路由：$route · 分块 $chunkCount 块"
        if (failedChunks.isNotEmpty()) {
            lines += "- 失败块：${failedChunks.joinToString("、") { "第 ${it + 1} 块" }}（总结未覆盖这些材料，可重试：缓存会跳过已完成块）"
        }
        lines += "- 用时 ${String.format(java.util.Locale.US, "%.1f", durationMs / 1000.0)}s · 模型调用 token 合计 $totalTokens"
    }

    companion object {
        /**
         * 性质句（单源）：正文由模型生成、可能出错；三态是机检不是模型自评。
         * 界面横幅、导出文首、归档都要念这一句或它的前缀——不许把"未核"藏进正文。
         */
        const val NATURE_LINE = "模型总结：正文由模型生成，可能出错；要点与数字已逐条回指原文段号，标注「未核」的引文未在原文中逐字命中，请对照原文核对。"
    }
}
