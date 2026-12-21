package zcx.datainsight.platform.text

import com.stragent.core.dataset.TextContent

/**
 * 抽取式要点：一条原文句子 ＋ 它所在的段号 ＋ 可复算的打分理由。
 *
 * **性质说清**：这是"从原文里挑句子"，不是"模型理解了这段"。
 * [quote] 必须是该段的逐字子串（测试钉住），所以引文回指可机检；
 * [why] 只写打分用到的事实，不写"这段话说明了什么"。
 */
data class ExtractivePoint(
    val segmentIndex: Int,
    val quote: String,
    val score: Int,
    val why: String,
)

object ExtractivePoints {
    private const val MIN_LEN = 12
    private const val MAX_LEN = 120

    fun of(content: TextContent, limit: Int = 5): List<ExtractivePoint> {
        if (limit <= 0) return emptyList()
        val hot = TextStats.of(content).topTerms.map { it.term }.toSet()
        val candidates = ArrayList<ExtractivePoint>()
        for (segment in content.segments) {
            val sentences = TextStats.sentencesOf(segment.text)
            for ((position, sentence) in sentences.withIndex()) {
                candidates.add(scored(segment.index, position, sentence, hot))
            }
        }
        /* 排序必须确定性：分数降序 → 段号升序 → 引文升序。同分不靠 HashMap 迭代顺序决定。 */
        val order = compareByDescending<ExtractivePoint> { it.score }
            .thenBy { it.segmentIndex }
            .thenBy { it.quote }
        return candidates.sortedWith(order).take(limit)
    }

    private fun scored(index: Int, position: Int, sentence: String, hot: Set<String>): ExtractivePoint {
        val hits = TextStats.termsOf(sentence).count { it in hot }
        val head = if (position == 0) 2 else 0
        val lengthOk = sentence.length in MIN_LEN..MAX_LEN
        val fit = if (lengthOk) 1 else 0
        val score = hits * 3 + head + fit
        val why = buildString {
            append("命中高频词 $hits 个")
            if (head > 0) append("／段首句")
            append("／长度 ${sentence.length}")
            if (!lengthOk) append("（超出 $MIN_LEN..$MAX_LEN 的适中区间）")
        }
        return ExtractivePoint(index, sentence, score, why)
    }
}
