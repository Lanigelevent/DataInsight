package zcx.datainsight.platform.text

import com.stragent.core.dataset.TextContent

/** 结构树里的一行标题：级别、标题文字、它落在第几段（回指锚点）。 */
data class OutlineItem(val level: Int, val title: String, val segmentIndex: Int)

/** 词频条目。中文按**二元组**统计（无词典），拉丁按词；这是确定性计数，不是"关键词理解"。 */
data class TermCount(val term: String, val count: Int)

private val HEADING = Regex("^(#{1,6})\\s+(.+)$")
private val LATIN_WORD = Regex("[A-Za-z][A-Za-z0-9_]+")
private val CJK_RUN = Regex("[\\u4e00-\\u9fff]{2,}")

/**
 * 文本的确定性读数。每一项都能由原文复算，不含模型判断。
 * [duplicateSegments] 是重复段的段号（与前面某段逐字相同）——只报事实，不替用户删。
 */
data class TextStats(
    val chars: Int,
    val segmentCount: Int,
    val sentenceCount: Int,
    val outline: List<OutlineItem>,
    val topTerms: List<TermCount>,
    val duplicateSegments: List<Int>,
) {
    companion object {
        private const val SENTENCE_ENDS = "。！？；.!?;\n"

        fun of(content: TextContent, topN: Int = 12): TextStats {
            val outline = ArrayList<OutlineItem>()
            val counts = HashMap<String, Int>()
            val seen = HashSet<String>()
            val duplicates = ArrayList<Int>()
            var sentences = 0
            for (segment in content.segments) {
                sentences += sentencesOf(segment.text).size
                collectOutline(segment.text, segment.index, outline)
                for (term in termsOf(segment.text)) {
                    counts[term] = (counts[term] ?: 0) + 1
                }
                if (!seen.add(segment.text)) duplicates.add(segment.index)
            }
            val order = compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key }
            val top = counts.entries.sortedWith(order).take(maxOf(0, topN))
                .map { TermCount(it.key, it.value) }
            return TextStats(content.totalChars, content.segments.size, sentences, outline, top, duplicates)
        }

        /**
         * 句子切分：在句末标点处断，**保留原文逐字**（只去首尾空白）。
         * 小数点不算句末（`3.14` 不被切成两句）——这是启发式，不是语言学断句。
         */
        fun sentencesOf(text: String): List<String> {
            /* 标题行不是句子：它进结构树（outline），不进句数，也不该被抽成"要点"。
             * 只整行丢弃，留下的句子仍是原文逐字子串。 */
            val body = text.split('\n').filterNot { HEADING.matches(it.trim()) }.joinToString("\n")
            val out = ArrayList<String>()
            val buf = StringBuilder()
            for (i in body.indices) {
                val c = body[i]
                buf.append(c)
                if (c in SENTENCE_ENDS && !isDecimalPoint(body, i)) {
                    val piece = buf.toString().trim()
                    if (piece.isNotEmpty()) out.add(piece)
                    buf.setLength(0)
                }
            }
            val tail = buf.toString().trim()
            if (tail.isNotEmpty()) out.add(tail)
            return out
        }

        /** 词元：拉丁词（小写归一）＋中文二元组。公开它是为了让抽取式要点用同一把词表。 */
        fun termsOf(text: String): List<String> {
            val out = ArrayList<String>()
            for (m in LATIN_WORD.findAll(text)) out.add(m.value.lowercase())
            for (m in CJK_RUN.findAll(text)) {
                val run = m.value
                for (i in 0..run.length - 2) out.add(run.substring(i, i + 2))
            }
            return out
        }

        private fun isDecimalPoint(text: String, i: Int): Boolean {
            if (text[i] != '.') return false
            val before = i > 0 && text[i - 1].isDigit()
            val after = i + 1 < text.length && text[i + 1].isDigit()
            return before && after
        }

        private fun collectOutline(text: String, index: Int, out: MutableList<OutlineItem>) {
            for (line in text.split('\n')) {
                val m = HEADING.find(line.trim()) ?: continue
                out.add(OutlineItem(m.groupValues[1].length, m.groupValues[2].trim(), index))
            }
        }
    }
}
