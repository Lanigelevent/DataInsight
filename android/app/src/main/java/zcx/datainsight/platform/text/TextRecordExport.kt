package zcx.datainsight.platform.text

/**
 * T1c：正文记录 → 可带走的 Markdown。**预览 / 复制 / 分享 / 导出共用这一份**。
 *
 * 与报告导出同一条纪律（`ReportExport.markdown`）：结构固定、缺数据整段不出现、
 * 不留空标题；页面上的"确定性分析（未接模型）"那句话随文一起带走——
 * 离开应用之后，读者也得知道这些要点是从原文里挑的句子，不是模型的理解。
 */
object TextRecordExport {

    fun markdown(view: TextRecordView): String {
        val lines = mutableListOf<String>()
        lines += "# ${view.name}"
        lines += ""
        lines += "> 确定性分析（未接模型）：要点是从原文里挑出的句子，不是模型对内容的理解。"
        lines += ""
        appendStats(lines, view)
        appendPoints(lines, view.points)
        appendOutline(lines, view.stats.outline)
        appendTerms(lines, view.stats.topTerms)
        lines += ""
        lines += "## 原文"
        lines += ""
        lines += view.prose
        return lines.joinToString("\n")
    }

    private fun appendStats(lines: MutableList<String>, view: TextRecordView) {
        val stats = view.stats
        lines += "- 字数：${stats.chars}（原文，按字符数）"
        lines += "- 段数：${stats.segmentCount}（空行分段）"
        lines += "- 句子数：${stats.sentenceCount}"
        if (stats.duplicateSegments.isNotEmpty()) {
            lines += "- 重复段：${stats.duplicateSegments.size} 段（段号 ${stats.duplicateSegments.joinToString("、")}；只报事实，不替用户删）"
        }
    }

    private fun appendPoints(lines: MutableList<String>, points: List<ExtractivePoint>) {
        if (points.isEmpty()) return
        lines += ""
        lines += "## 抽取式要点"
        for (point in points) {
            lines += "- 段 ${point.segmentIndex}：${point.quote}"
            lines += "  - 依据：${point.why}"
        }
    }

    private fun appendOutline(lines: MutableList<String>, outline: List<OutlineItem>) {
        if (outline.isEmpty()) return
        lines += ""
        lines += "## 结构树"
        for (item in outline) {
            lines += "- ${"#".repeat(item.level.coerceIn(1, 6))} ${item.title}（段 ${item.segmentIndex}）"
        }
    }

    private fun appendTerms(lines: MutableList<String>, terms: List<TermCount>) {
        if (terms.isEmpty()) return
        lines += ""
        lines += "## 高频词（计数，不是关键词理解）"
        lines += ""
        lines += terms.joinToString("、") { "${it.term}：${it.count} 次" } + "（中文按二元组计数）"
    }
}
