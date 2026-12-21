package zcx.datainsight.platform.longtext

/** 分块结果：块文本 + 原文起止（[start, end)），拼接回去必须逐字等于原文。 */
data class TextBlock(val index: Int, val start: Int, val end: Int, val text: String)

/**
 * S4-D：长文本分块（不设上限、自动分块；按字符切，**不丢字**）。
 * 优先在段落/换行处断开，切点只在字符边界；调用方校验 `blocks.joinToString("") == text`。
 */
object LongTextChunker {
    const val DEFAULT_BLOCK_CHARS = 4000

    /** 软断点字符集（换行与中英句末）；抽成常量是为了让下面那个判断只有一条条件。 */
    private const val BREAK_CHARS = "\n。！？;；"

    fun split(text: String, blockChars: Int = DEFAULT_BLOCK_CHARS): List<TextBlock> {
        require(blockChars > 0) { "块大小必须为正" }
        if (text.isEmpty()) return emptyList()
        val out = ArrayList<TextBlock>()
        var start = 0
        while (start < text.length) {
            val hardEnd = minOf(text.length, start + blockChars)
            val end = if (hardEnd == text.length) hardEnd else softBreak(text, start, hardEnd)
            out.add(TextBlock(out.size, start, end, text.substring(start, end)))
            start = end
        }
        return out
    }

    /** 在 [start, hardEnd) 内找最后一个换行/句末；找不到就硬切（不丢字优先）。 */
    private fun softBreak(text: String, start: Int, hardEnd: Int): Int {
        val floor = start + hardEnd.minus(start) / 2
        for (i in hardEnd - 1 downTo floor) {
            val c = text[i]
            if (c in BREAK_CHARS) return i + 1
        }
        return hardEnd
    }
}
