package zcx.datainsight.platform

/**
 * 报告正文解析后的一行。
 *
 * 为什么要解析：智能体交出的正文是 markdown（`##` 标题、`- ` 列表、`| … |` 表格、`**重点**`），
 * 而界面原来把整段原文塞进**一个** Text 节点——用户看到的是带着 `##` 和竖线的生文本，
 * 读不出层次；更要命的是那一个节点有几千字，屏下方的「查看提示词」与追问卡长期被它挤出
 * 可视区（真机第 ⑦–⑨ 轮的红灯根因，见 D5-T-075）。
 *
 * 这里只做**无损的类别判定**：把每行归成一个语义类别 + 去掉行内标记的文本。
 * 怎么画（字号、缩进、表格权重）是 UI 的事；判据住在这一层，JVM 单测直接钉。
 */
enum class ReportLineKind {
    /** `#`/`##` 标题，或整行加粗的小标题。 */
    Heading,

    /** `- ` / `* ` 无序列表项。 */
    Bullet,

    /** `1. ` 有序列表项（序号留在文本里，不重排）。 */
    Numbered,

    /** 表格的表头行（下一行是 `--- | ---` 分隔线时才算表头）。 */
    TableHead,

    /** 表格的数据行。 */
    TableRow,

    /** 独占一行的分隔线（`---`）。 */
    Divider,

    /** 代码块内的一行（` ``` ` 围栏之间）。文本原样保留，不去行内标记。 */
    CodeBlock,

    /** 引用块内的一行（`> ` 开头）。 */
    BlockQuote,

    /** 普通段落。 */
    Paragraph,
}

/** 一行：类别 + 去掉标记后的文本；表格行另带拆好的单元格。 */
data class ReportLine(
    val kind: ReportLineKind,
    val text: String,
    val cells: List<String> = emptyList(),
    /** 仅 [ReportLineKind.Heading] 有意义：`#` 的个数（整行加粗的小标题记 3）。 */
    val level: Int = 1,
    /** 仅 [ReportLineKind.CodeBlock] 有意义：代码块的语言标签（` ```kotlin ` → "kotlin"）。 */
    val codeLang: String = "",
    /**
     * 原始行文本（保留行内 Markdown 标记）。UI 富渲染用 [rawText]，纯文本降级 / 测试用 [text]。
     * 代码块行 rawText 与 text 相同（代码块内不做行内解析）。
     */
    val rawText: String = text,
)

/**
 * 把 markdown 正文拆成一行一行的语义。
 *
 * 三条硬口径：
 * - **不丢内容**：每个非空行都产出一条（表格分隔线是唯一被吸收掉的行，它的信息由表头承载）；
 * - **不改数据**：只去标记，不翻译、不改写、不截断——能力名 `insight_get_column_profile`
 *   里的下划线是名字的一部分，绝不能被"斜体标记"吃掉；
 * - **不猜语义**：认不出的写法就原样当段落交出去，界面照样读得通。
 */
object ReportLines {
    private val HeadingPattern = Regex("""^(#{1,6})\s+(.+)$""")

    /** 整行只有一对粗的（`**小标题**` / `**小标题：**`）——按小标题处理。 */
    private val BoldHeadingPattern = Regex("""^\s*\*\*([^*]+?)\*\*[:：]?\s*$""")
    private val BulletPattern = Regex("""^\s*[-*+]\s+(.+)$""")
    private val NumberedPattern = Regex("""^\s*(\d+)[.)]\s+(.+)$""")
    private val DividerPattern = Regex("""^\s*([-*_])\1{2,}\s*$""")
    private val BlockQuotePattern = Regex("""^>\s?(.*)$""")
    private val SeparatorCellPattern = Regex("""^:?-+:?$""")

    fun parse(markdown: String): List<ReportLine> {
        val out = ArrayList<ReportLine>()
        val lines = markdown.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        var index = 0
        while (index < lines.size) {
            /* 代码块围栏（` ``` `）：从当前行到下一个围栏之间的内容一律 CodeBlock，
             * 文本原样保留（不去行内标记——代码里的 * 和 _ 是语法，不是排版）。 */
            val fenceLang = codeFenceLang(lines[index])
            if (fenceLang != null) {
                index++
                while (index < lines.size && codeFenceLang(lines[index]) == null) {
                    out.add(ReportLine(ReportLineKind.CodeBlock, lines[index], codeLang = fenceLang))
                    index++
                }
                if (index < lines.size) index++ // 跳过闭合围栏
                continue
            }
            val table = tableCellsAt(lines, index)
            if (table != null) {
                appendTable(out, table)
                index += table.consumed
            } else {
                val trimmed = lines[index].trim()
                if (trimmed.isNotEmpty()) out.add(classify(trimmed))
                index++
            }
        }
        return out
    }

    /** 行首是 ` ``` ` 就返回语言标签（可为空串）；不是围栏返回 null。 */
    private fun codeFenceLang(line: String): String? {
        val trimmed = line.trim()
        if (!trimmed.startsWith("```")) return null
        return trimmed.removePrefix("```").trim()
    }

    /** 表格块落成节点：表头一行、数据各一行；分隔线被表头吸收，不占节点。 */
    private fun appendTable(out: MutableList<ReportLine>, table: TableBlock) {
        val header = table.header
        if (header != null) out.add(ReportLine(ReportLineKind.TableHead, header.joinToString(" · "), header))
        for (row in table.rows) out.add(ReportLine(ReportLineKind.TableRow, row.joinToString(" · "), row))
    }

    /** 正文的"行数"口径（UI 折叠预览用的就是这个数，不是字数）。 */
    fun lineCount(markdown: String): Int = parse(markdown).size

    // -------------------------------------------------------------- 单行分类

    private fun classify(trimmed: String): ReportLine {
        if (DividerPattern.matches(trimmed)) return ReportLine(ReportLineKind.Divider, "")
        BlockQuotePattern.find(trimmed)?.let { match ->
            val raw = match.groupValues[1]
            val text = inline(raw)
            if (text.isNotEmpty()) return ReportLine(ReportLineKind.BlockQuote, text, rawText = raw)
        }
        HeadingPattern.find(trimmed)?.let { match ->
            val hashes = match.groupValues[1]
            val raw = match.groupValues[2]
            val text = inline(raw)
            if (text.isNotEmpty()) return ReportLine(ReportLineKind.Heading, text, level = hashes.length, rawText = raw)
        }
        BoldHeadingPattern.find(trimmed)?.let { match ->
            val raw = match.groupValues[1]
            val text = inline(raw).trimEnd(':', '：')
            if (text.isNotEmpty()) return ReportLine(ReportLineKind.Heading, text, level = 3, rawText = raw)
        }
        BulletPattern.find(trimmed)?.let { match ->
            val raw = match.groupValues[1]
            val text = inline(raw)
            if (text.isNotEmpty()) return ReportLine(ReportLineKind.Bullet, text, rawText = raw)
        }
        NumberedPattern.find(trimmed)?.let { match ->
            val raw = match.groupValues[2]
            return ReportLine(ReportLineKind.Numbered, "${match.groupValues[1]}. ${inline(raw)}", rawText = "${match.groupValues[1]}. $raw")
        }
        return ReportLine(ReportLineKind.Paragraph, inline(trimmed), rawText = trimmed)
    }

    // -------------------------------------------------------------- 表格

    private class TableBlock(val header: List<String>?, val rows: List<List<String>>, val consumed: Int)

    /**
     * 从 [start] 起是不是一个表格块（`| a | b |` 开头、可选 `|---|---|` 分隔线、若干数据行）。
     *
     * 不是表格就返回 null（比如正文里孤零零一句带竖线的话）。判定要求首尾都有竖线——
     * 模型写表格时这一条几乎总成立，代价是漏认不闭合的写法，那种按段落原样显示，不编数据。
     */
    private fun tableCellsAt(lines: List<String>, start: Int): TableBlock? {
        val first = pipeRow(lines[start]) ?: return null
        var cursor = start + 1
        var header: List<String>? = null
        val rows = ArrayList<List<String>>()
        if (cursor < lines.size && isSeparatorRow(lines[cursor])) {
            header = first
            cursor++
        } else {
            rows.add(first)
        }
        while (cursor < lines.size) {
            val row = pipeRow(lines[cursor]) ?: break
            rows.add(row)
            cursor++
        }
        if (header == null && rows.isEmpty()) return null
        return TableBlock(header, rows, cursor - start)
    }

    private fun pipeRow(line: String): List<String>? {
        val trimmed = line.trim()
        if (!trimmed.startsWith("|") || !trimmed.endsWith("|") || trimmed.length < 3) return null
        if (isSeparatorRow(trimmed)) return null
        val cells = trimmed.removePrefix("|").removeSuffix("|").split('|').map { inline(it) }
        return if (cells.size >= 2 && cells.any { it.isNotEmpty() }) cells else null
    }

    private fun isSeparatorRow(line: String): Boolean {
        val trimmed = line.trim()
        if (!trimmed.startsWith("|")) return false
        val cells = trimmed.trimEnd('|').split('|')
        if (cells.size < 2) return false
        return cells.all { it.isBlank() || SeparatorCellPattern.matches(it.trim()) }
    }

    // -------------------------------------------------------------- 行内标记

    /**
     * 去行内标记：粗体、斜体、行内代码、链接留标题；**下划线命名的能力名一律不碰**。
     *
     * 口径不再住在这里（D5-T-202）：行内标记只有 [InlineMarkdown] 一份解析器，
     * 这里只取它的纯文本。批 G 之前三份正则各自演化，渲染那份连「粗体里的行内代码」
     * 都会把占位符漏到屏幕上——单一权威就是为了让这种分叉不可能再出现。
     */
    private fun inline(text: String): String = InlineMarkdown.plainText(text)
}
