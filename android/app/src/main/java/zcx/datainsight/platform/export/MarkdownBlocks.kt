package zcx.datainsight.platform.export

/**
 * Markdown → 块的解析（报告导出的公共第一层）。
 *
 * 与 `stepx/lib/report-export.js` 的 `markdownToBlocks` **逐条同义**：批 CQ 的验收是"同一份输入
 * 产出同一份文件"，所以这里不是"写一个更好的 Markdown 解析器"，而是把那一份的判定顺序、
 * 正则、边界（嵌套列表与代码块不实现、认不出的行按段落原样带走）原样搬过来。
 *
 * 空白类不用 Kotlin 默认的 `\\s`：JS 的 `\\s` 含 `\u00a0`、`\u3000`、`\uFEFF`，而 Java 的只认
 * ASCII 那几个——中文报告里全角空格很常见，两套口径在这里分叉会让"看起来一样"的输入走出不同的块。
 */
internal sealed interface MdBlock {
    data class Heading(val level: Int, val text: String) : MdBlock
    data class Paragraph(val text: String) : MdBlock
    data class Bullet(val text: String) : MdBlock
    data class Ordered(val text: String) : MdBlock
    data class Quote(val text: String) : MdBlock
    data object Hr : MdBlock
    data class Table(val header: List<String>, val rows: List<List<String>>) : MdBlock
}

internal object MarkdownBlocks {
    /** JS 的 `\s`（ECMAScript WhiteSpace + LineTerminator）。 */
    const val JS_SPACE = "\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF"

    private val heading = Regex("^(#{1,6})[$JS_SPACE]+(.*)$")
    /* JS 原文结尾那一段是 `[\s\1]`：字符类里的 `\1` 是**八进制 U+0001**，不是反向引用，
     * 所以实际只多认了一个控制字符。这里按实义写成空白类，避免 Java 对 `\1` 的两种读法。 */
    private val hr = Regex("^[$JS_SPACE]*([-*_])[$JS_SPACE]*\\1[$JS_SPACE]*\\1[$JS_SPACE]*$")
    private val bullet = Regex("^[$JS_SPACE]*[-*+][$JS_SPACE]+")
    private val ordered = Regex("^[$JS_SPACE]*\\d+[.)][$JS_SPACE]+")
    private val quote = Regex("^[$JS_SPACE]*>[$JS_SPACE]?")
    private val tableStart = Regex("^[$JS_SPACE]*\\|")
    private val tableDivider = Regex("^[$JS_SPACE]*\\|?[$JS_SPACE]*:?-{3,}:?")
    private val blockStart = Regex(
        "^(#{1,6})[$JS_SPACE]+" +
            "|^[$JS_SPACE]*[-*+][$JS_SPACE]+" +
            "|^[$JS_SPACE]*\\d+[.)][$JS_SPACE]+" +
            "|^[$JS_SPACE]*>[$JS_SPACE]?" +
            "|^[$JS_SPACE]*([-*_])[$JS_SPACE]*\\2[$JS_SPACE]*\\2[$JS_SPACE]*$" +
            "|^[$JS_SPACE]*\\|",
    )

    fun parse(markdown: String?): List<MdBlock> =
        splitBlocks(normalize(markdown).split("\n"))

    fun normalize(markdown: String?): String = (markdown ?: "").replace(Regex("\r\n?"), "\n")

    /** JS 的 `String.prototype.trim()` 那一套（含全角空格与 BOM）。 */
    fun jsTrim(text: String): String = text.trim { it in JS_TRIM_SET }

    private val JS_TRIM_SET: Set<Char> = buildSet {
        addAll(listOf('\t', '\n', '\u000B', '\u000C', '\r', ' '))
        add('\u00A0'); add('\u1680')
        for (c in 0x2000..0x200A) add(c.toChar())
        add('\u2028'); add('\u2029'); add('\u202F'); add('\u205F'); add('\u3000'); add('\uFEFF')
    }

    private fun splitBlocks(lines: List<String>): List<MdBlock> {
        val blocks = mutableListOf<MdBlock>()
        var i = 0
        while (i < lines.size) {
            val step = nextBlock(lines, i)
            if (step == null) {
                i += 1
            } else {
                blocks += step.block
                i = step.next
            }
        }
        return blocks
    }

    /** 从第 [i] 行起认一个块；返回到下一块的位置。空白行返 null（调用方跳过）。 */
    private data class Step(val block: MdBlock, val next: Int)

    private fun nextBlock(lines: List<String>, i: Int): Step? {
        val line = lines[i]
        if (jsTrim(line).isEmpty()) return null
        heading.find(line)?.let { h -> return Step(MdBlock.Heading(h.groupValues[1].length, h.groupValues[2]), i + 1) }
        if (hr.matches(line)) return Step(MdBlock.Hr, i + 1)
        if (tableStart.containsMatchIn(line) && i + 1 < lines.size && tableDivider.containsMatchIn(lines[i + 1])) {
            return Step(readTable(lines, i), i + 2 + tableRowsOf(lines, i + 2))
        }
        if (bullet.containsMatchIn(line)) return Step(MdBlock.Bullet(line.replace(bullet, "")), i + 1)
        if (ordered.containsMatchIn(line)) return Step(MdBlock.Ordered(line.replace(ordered, "")), i + 1)
        if (quote.containsMatchIn(line)) return Step(MdBlock.Quote(line.replace(quote, "")), i + 1)
        val parts = mutableListOf(line)
        var j = i + 1
        while (j < lines.size && jsTrim(lines[j]).isNotEmpty() && !blockStart.containsMatchIn(lines[j])) {
            parts += lines[j]
            j += 1
        }
        return Step(MdBlock.Paragraph(parts.joinToString("\n")), j)
    }

    private fun tableRowsOf(lines: List<String>, from: Int): Int {
        var j = from
        while (j < lines.size && lines[j].contains("|") && jsTrim(lines[j]).isNotEmpty()) j += 1
        return j - from
    }

    private fun readTable(lines: List<String>, start: Int): MdBlock.Table {
        val header = splitPipeRow(lines[start])
        val rows = (start + 2 until start + 2 + tableRowsOf(lines, start + 2)).map { splitPipeRow(lines[it]) }
        return MdBlock.Table(header, rows)
    }

    /** `|a|b|` → ["a","b"]；`\|` 是正文里的竖线，不当分隔符。 */
    fun splitPipeRow(line: String): List<String> {
        var body = jsTrim(line)
        if (body.startsWith("|")) body = body.substring(1)
        if (body.endsWith("|")) body = body.dropLast(1)
        return body.split(Regex("(?<!\\\\)\\|")).map { cell ->
            jsTrim(cell.replace("\\|", "|"))
        }
    }

    /** 报告若没有一级标题而调用方给了标题，就补一行——不让导出的文件没名字。 */
    fun ensureTitle(markdown: String?, title: String?): String {
        val text = markdown ?: ""
        val first = text.split("\n").firstOrNull { jsTrim(it).isNotEmpty() } ?: ""
        return if (!title.isNullOrEmpty() && !first.startsWith("# ")) "# $title\n\n$text" else text
    }
}
