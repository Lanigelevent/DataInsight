package zcx.datainsight.platform.text

import com.stragent.core.dataset.TextContent
import com.stragent.core.dataset.TextSegment

/**
 * T1（文本第二链）：正文 → 段落。纪律照上游 T-096，不自造第二套：
 * 段号从 1 起、每段上限 2000 字符、超长在句末边界切；段落是摘要/追问/综述的唯一材料来源。
 *
 * 这里只做**分段**，不做语义判断——不猜"这段讲的是什么"。
 * 不变式：每一段的 text 都是（换行归一后的）原文的**逐字子串**，只去掉首尾空白；
 * 这条不变式是"引文逐字可回指"能机检的前提，测试逐段钉住。
 */
object ProseSegments {
    const val MAX_SEGMENT_CHARS = 2000

    private val PARAGRAPH_BREAK = Regex("\\n[ \\t]*\\n")
    private const val SENTENCE_ENDS = "。！？；.!?;\n"

    fun of(raw: String): List<TextSegment> {
        val text = normalize(raw)
        val out = ArrayList<TextSegment>()
        for (block in PARAGRAPH_BREAK.split(text)) {
            val paragraph = block.trim()
            if (paragraph.isEmpty()) continue
            for (piece in cut(paragraph)) {
                out.add(TextSegment(out.size + 1, piece, TextSegment.Kind.PARAGRAPH))
            }
        }
        return out
    }

    fun content(raw: String): TextContent = TextContent(of(raw))

    /** 换行归一（CRLF/CR → LF）：分段与回指都在同一份归一文本上算。 */
    fun normalize(raw: String): String = raw.replace("\r\n", "\n").replace('\r', '\n')

    /** 超长段按句末切；找不到句末就硬切——不丢字优先，每片仍是原文逐字子串。 */
    private fun cut(paragraph: String): List<String> {
        if (paragraph.length <= MAX_SEGMENT_CHARS) return listOf(paragraph)
        val out = ArrayList<String>()
        var start = 0
        while (start < paragraph.length) {
            var end = minOf(paragraph.length, start + MAX_SEGMENT_CHARS)
            if (end < paragraph.length) {
                val soft = lastSentenceEnd(paragraph, start, end)
                if (soft > start) end = soft
            }
            out.add(paragraph.substring(start, end).trim())
            start = end
        }
        return out.filter { it.isNotEmpty() }
    }

    private fun lastSentenceEnd(text: String, start: Int, end: Int): Int {
        for (i in end - 1 downTo start + 1) {
            if (text[i] in SENTENCE_ENDS) return i + 1
        }
        return -1
    }
}
