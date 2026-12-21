package zcx.datainsight.platform.text

import com.stragent.core.ai.TextNumberAnchor
import com.stragent.core.ai.TextPoint
import com.stragent.core.dataset.TextContent

/**
 * T2：引文与数字的**机检回指**。上游 `summarizeText` 的 quote-first 纪律要求每条要点带
 * 原文短引用与段号；这里在原文段落上逐字复核，**命不中就如实标 [CiteState.UNCHECKED]**，
 * 不许冒充"已核"——与报告链 `verifyReport` 的"没有可核对的数 ⇒ SKIPPED"同一纪律（C-040）。
 *
 * 严格程度：逐字匹配（只容忍引文首尾空白差异）。模型改写、全半角差异、跨段拼接都会落
 * UNCHECKED——这是刻意的：回指的价值就在于"能不能指回原文"，近似匹配会把这个问题的答案
 * 从"能/不能"变成"多像"。
 */
enum class CiteState(val key: String, val words: String) {
    VERIFIED("verified", "已核：引文在原文中逐字命中"),
    UNCHECKED("unchecked", "未核：引文未能在原文中逐字命中"),
}

data class CheckedPoint(
    val text: String,
    val quote: String,
    val segmentIndex: Int,
    val state: CiteState,
    val why: String,
)

data class CheckedNumber(
    val number: String,
    val anchor: String,
    val state: CiteState,
    val why: String,
)

object TextCiteCheck {

    /** 每条要点逐字回指：引文必须出现在**指定段**的原文里（段号须落在材料范围内）。 */
    fun points(content: TextContent, points: List<TextPoint>): List<CheckedPoint> =
        points.map { p ->
            val quote = p.quote.trim()
            val segment = content.segments.firstOrNull { it.index == p.segmentIndex }
            when {
                quote.isEmpty() -> CheckedPoint(
                    p.text, p.quote, p.segmentIndex, CiteState.UNCHECKED, "引文为空，无从回指",
                )
                segment == null -> CheckedPoint(
                    p.text, p.quote, p.segmentIndex, CiteState.UNCHECKED,
                    "段 ${p.segmentIndex} 不在原文范围（共 ${content.segments.size} 段）",
                )
                segment.text.contains(quote) -> CheckedPoint(
                    p.text, p.quote, p.segmentIndex, CiteState.VERIFIED, "段 ${p.segmentIndex} 逐字命中",
                )
                else -> CheckedPoint(
                    p.text, p.quote, p.segmentIndex, CiteState.UNCHECKED, "段 ${p.segmentIndex} 内未逐字命中",
                )
            }
        }

    /** 数字白名单逐条回指：数字串须出现在 anchor 覆盖的段区间原文里。 */
    fun numbers(content: TextContent, numbers: List<TextNumberAnchor>): List<CheckedNumber> =
        numbers.map { n ->
            val range = anchoredRange(n.anchor)
            when {
                range == null -> CheckedNumber(
                    n.number, n.anchor, CiteState.UNCHECKED, "锚点「${n.anchor}」读不出段号",
                )
                else -> {
                    val (first, last) = range
                    val inRange = content.segments.filter { it.index in first..last }
                    when {
                        inRange.isEmpty() -> CheckedNumber(
                            n.number, n.anchor, CiteState.UNCHECKED, "锚点段区间 $first-$last 不在原文范围",
                        )
                        inRange.any { it.text.contains(n.number) } -> CheckedNumber(
                            n.number, n.anchor, CiteState.VERIFIED, "段 $first-$last 内命中",
                        )
                        else -> CheckedNumber(
                            n.number, n.anchor, CiteState.UNCHECKED, "段 $first-$last 内未命中",
                        )
                    }
                }
            }
        }

    /** 「段 N」或「段 N-M」→ (N, M)；解析不出返回 null。 */
    private fun anchoredRange(anchor: String): Pair<Int, Int>? {
        val nums = Regex("""\d+""").findAll(anchor).mapNotNull { it.value.toIntOrNull() }.toList()
        return when {
            nums.size >= 2 -> nums[0] to nums[1]
            nums.size == 1 -> nums[0] to nums[0]
            else -> null
        }
    }
}
