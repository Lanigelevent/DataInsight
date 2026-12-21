package zcx.datainsight.platform

/** 行内标记的种类。UI 只按它挑字形，不关心里面的字符串怎么来的。 */
enum class InlineKind {
    /** 普通文字。 */
    Text,

    /** `**粗体**`。 */
    Bold,

    /** `*斜体*`。 */
    Italic,

    /** `` `行内代码` ``。 */
    Code,

    /** `[标题](链接)`——渲染只留标题，链接目标不进展示文本。 */
    Link,
}

/** 一段行内文本及其种类。 */
data class InlineSpan(val kind: InlineKind, val text: String)

/**
 * 行内 Markdown 的唯一解析口径（D5-T-202）。
 *
 * 为什么要有它：批 G 之前，同一套正则住了三份——[ReportLines] 的 `inline()`、
 * platform 里那份 Compose 渲染、以及纯文本降级。三份各自演化，批 G 的渲染那份已经
 * 露出了一个真 bug：粗体里的行内代码被占位符提走之后**再也填不回去**，
 * `**结论：`run_x` 掉了**` 会把 `\u0000CODE0\u0000` 原样画到屏幕上。
 *
 * 现在只有这一份扫描器：输入一段原始行内文本，输出按种类切好的 [InlineSpan]。
 *   · [ReportLines] 要纯文本 ⇒ [plainText]；
 *   · UI 要富文本 ⇒ 在 `ui/MarkdownRichText.kt` 里把 span 逐个套样式。
 *
 * 三条口径：
 *   1. 下划线命名（`insight_get_column_profile`）不碰——这里只认 `*` 强调，不认 `_`；
 *   2. 代码先行：代码段里的 `**` / `*` 是字面字符；
 *   3. 认不出的写法原样当文字（宁可少画，不画错）。
 */
object InlineMarkdown {

    /** 解析成 span 列表。相邻的普通文字会合并成一段，空输入给空列表。 */
    fun parse(raw: String): List<InlineSpan> {
        val out = ArrayList<InlineSpan>()
        scan(raw, out, 0)
        return mergeText(out)
    }

    /** 纯文本：去掉所有标记、只留文字；连续空白并成一个空格并去首尾。 */
    fun plainText(raw: String): String {
        val joined = parse(raw).joinToString("") { it.text }
        return SpacerPattern.replace(joined, " ").trim()
    }

    /* ---------------------------------------------------------------- 扫描 */

    /** 单个标记命中：种类、标记内部的文字、命中之后的下一个位置。 */
    private class Hit(val kind: InlineKind, val inner: String, val end: Int)

    /** 嵌套层数上限：正常报告两三层就没了，超过就按字面文字处理，别让病态输入把栈打穿。 */
    private const val MaxDepth = 8

    private fun scan(text: String, out: MutableList<InlineSpan>, depth: Int) {
        var i = 0
        var plainStart = 0
        while (i < text.length) {
            val hit = hitAt(text, i)
            if (hit == null) {
                i++
            } else {
                if (i > plainStart) out.add(InlineSpan(InlineKind.Text, text.substring(plainStart, i)))
                appendHit(out, hit, depth)
                i = hit.end
                plainStart = i
            }
        }
        if (plainStart < text.length) out.add(InlineSpan(InlineKind.Text, text.substring(plainStart)))
    }

    private fun appendHit(out: MutableList<InlineSpan>, hit: Hit, depth: Int) {
        val nestedAllowed = (hit.kind == InlineKind.Bold || hit.kind == InlineKind.Italic) && depth < MaxDepth
        if (!nestedAllowed) {
            out.add(InlineSpan(hit.kind, hit.inner))
            return
        }
        // 粗/斜内部再扫一遍：里面的行内代码才不会变成一段字面占位符（批 G 的 bug）。
        val nested = ArrayList<InlineSpan>()
        scan(hit.inner, nested, depth + 1)
        for (span in nested) {
            out.add(if (span.kind == InlineKind.Text) InlineSpan(hit.kind, span.text) else span)
        }
    }

    /** 在当前下标尝试匹配一种标记；优先级：代码 → 粗体 → 斜体 → 链接。 */
    private fun hitAt(text: String, start: Int): Hit? {
        val c = text[start]
        return when (c) {
            '`' -> matchCode(text, start)
            '*' -> matchBold(text, start) ?: matchItalic(text, start)
            '[' -> matchLink(text, start)
            else -> null
        }
    }

    private fun matchCode(text: String, start: Int): Hit? {
        val close = text.indexOf('`', start + 1)
        if (close < 0) return null
        return Hit(InlineKind.Code, text.substring(start + 1, close), close + 1)
    }

    private fun matchBold(text: String, start: Int): Hit? {
        if (start + 2 > text.length || !text.startsWith("**", start)) return null
        val close = text.indexOf("**", start + 2)
        if (close < 0 || close == start + 2) return null // 空粗体（`****`）不当标记
        return Hit(InlineKind.Bold, text.substring(start + 2, close), close + 2)
    }

    private fun matchItalic(text: String, start: Int): Hit? {
        // 前一个字符是 `*` ⇒ 这是粗体标记的一部分，不是斜体开头。
        if (start > 0 && text[start - 1] == '*') return null
        if (start + 1 >= text.length) return null
        if (text[start + 1] == '*' || text[start + 1].isWhitespace()) return null
        var close = start + 1
        while (close < text.length && text[close] != '*') close++
        // 内部不能含 `*`（否则 `*a*b*` 会被吃成一段），闭合的 `*` 后面不能紧跟 `*`。
        if (close >= text.length || close == start + 1) return null
        if (close + 1 < text.length && text[close + 1] == '*') return null
        return Hit(InlineKind.Italic, text.substring(start + 1, close), close + 1)
    }

    private fun matchLink(text: String, start: Int): Hit? {
        val labelEnd = text.indexOf(']', start + 1)
        if (labelEnd <= start + 1) return null
        if (labelEnd + 1 >= text.length || text[labelEnd + 1] != '(') return null
        val urlEnd = text.indexOf(')', labelEnd + 2)
        if (urlEnd < 0) return null
        return Hit(InlineKind.Link, text.substring(start + 1, labelEnd), urlEnd + 1)
    }

    /* ---------------------------------------------------------------- 合并 */

    private fun mergeText(spans: List<InlineSpan>): List<InlineSpan> {
        val out = ArrayList<InlineSpan>(spans.size)
        for (span in spans) {
            val last = out.lastOrNull()
            if (span.kind == InlineKind.Text && span.text.isEmpty()) continue
            if (last != null && last.kind == InlineKind.Text && span.kind == InlineKind.Text) {
                out[out.size - 1] = InlineSpan(InlineKind.Text, last.text + span.text)
            } else {
                out.add(span)
            }
        }
        return out
    }

    private val SpacerPattern = Regex("""\s{2,}""")
}
