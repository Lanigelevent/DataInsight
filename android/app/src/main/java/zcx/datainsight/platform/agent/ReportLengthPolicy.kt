package zcx.datainsight.platform.agent

/** 报告类型的硬篇幅兜底：模型不遵守时按句/行边界收短，不把超长输出冒充符合设置。 */
object ReportLengthPolicy {
    data class Result(val text: String, val truncated: Boolean)

    fun enforce(typeId: String, text: String): Result {
        val limit = when (typeId) {
            "executive" -> 400
            "bulletin" -> 300
            else -> return Result(text, false)
        }
        if (text.length <= limit) return Result(text, false)
        val cut = smartCut(text, limit)
        return Result(text.substring(0, cut).trimEnd() + "…", true)
    }

    private fun smartCut(text: String, limit: Int): Int {
        val window = text.take(limit)
        val line = window.lastIndexOf('\n')
        val sentence = listOf('。', '；', '！', '？', '.', '!', '?').maxOf { window.lastIndexOf(it) }
        val boundary = maxOf(line, sentence)
        if (boundary >= limit * 2 / 5) return boundary + 1
        val word = window.lastIndexOf(' ')
        val comma = window.lastIndexOf('，')
        val safe = maxOf(word, comma)
        return if (safe >= limit / 2) safe else limit
    }
}
