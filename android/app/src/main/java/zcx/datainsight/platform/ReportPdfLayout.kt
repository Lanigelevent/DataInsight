package zcx.datainsight.platform

/**
 * 纯排版：报告 Markdown → 分页后的文字行（PDF 的中间层）。
 *
 * 为什么先转成"行"再画：分页、换行、块间距这些容易出错的规则住在纯 Kotlin 里，
 * JVM 单测能直接钉（注入一个按字宽估算的 measure 即可）；真正碰 `PdfDocument`
 * 的只剩"把行画到画布上"这一步（[ReportPdfWriter]）。
 *
 * 只认报告里真实出现的 Markdown：# / ## / ### 标题、- 列表、**加粗**、表格竖线、
 * 代码围栏与分隔线。认不出的按普通段落排——**不丢字**，也不假装能还原富文本。
 */
data class PdfRun(
    val text: String,
    val size: Float,
    val bold: Boolean,
    val indent: Float = 0f,
    val spaceBefore: Float = 0f,
)

data class PdfPage(val runs: List<PdfRun>)

/** 排版层的一个块：一段文字 + 字号/粗细/缩进/段前距。 */
private data class Block(
    val text: String,
    val size: Float,
    val bold: Boolean,
    val indent: Float,
    val spaceBefore: Float,
)

private const val BodySize = 10.5f
private const val LineFactor = 1.55f

object ReportPdfLayout {
    const val PageWidth = 595f
    const val PageHeight = 842f
    const val Margin = 44f

    /** 页脚占位：正文不许压到最后这一条。 */
    const val FooterReserve = 30f

    /** 上限：报告异常长时宁可截断并如实说明，也不让 PDF 排到系统内存报警。 */
    const val MaxPages = 200

    /** 可以在它**后面**断行的标点（中文习惯：标点不落在行首）。 */
    private const val BreakAfter = "，。；：、！？）》」』】,.;:!?)]}"

    /** 可以在它**前面**断行的开括号（不把开括号落在行尾）。 */
    private const val BreakBefore = "（《「『【([{"

    /**
     * @param measure 量一段文字在某字号 / 粗细下的宽度（由调用方注入系统字体度量）
     */
    fun paginate(
        markdown: String,
        measure: (text: String, size: Float, bold: Boolean) -> Float,
        pageWidth: Float = PageWidth,
        pageHeight: Float = PageHeight,
        margin: Float = Margin,
    ): List<PdfPage> {
        val usable = (pageWidth - margin * 2f).coerceAtLeast(60f)
        val maxBottom = pageHeight - margin - FooterReserve
        val blocks = MarkdownBlocks.parse(markdown)
        val pages = mutableListOf<PdfPage>()
        var current = mutableListOf<PdfRun>()
        var y = 0f

        fun flush() {
            if (current.isNotEmpty() || pages.isEmpty()) pages += PdfPage(current.toList())
            current = mutableListOf()
            y = 0f
        }

        for (block in blocks) {
            if (block.text.isBlank()) {
                // 空块只贡献段间距；页首不留空。
                if (current.isNotEmpty()) y += block.spaceBefore
                continue
            }
            val width = (usable - block.indent).coerceAtLeast(40f)
            val lines = wrap(block.text, block.size, block.bold, width, measure)
            for ((index, line) in lines.withIndex()) {
                val space = if (index == 0) block.spaceBefore else 0f
                val lineHeight = block.size * LineFactor
                if (current.isNotEmpty() && y + space + lineHeight > maxBottom) flush()
                val top = if (current.isEmpty()) 0f else space
                current += PdfRun(line, block.size, block.bold, block.indent, top)
                y += top + lineHeight
            }
        }
        flush()

        if (pages.size > MaxPages) {
            val kept = pages.take(MaxPages).toMutableList()
            val last = kept.last()
            val note = PdfRun(
                "（报告较长，PDF 只排了前 $MaxPages 页；完整内容请导出 Markdown 或 Word。）",
                9f,
                false,
                0f,
                8f,
            )
            // 去掉最后一行的位置，换成同尺寸的说明行，避免说明自己溢出页底。
            kept[kept.lastIndex] = PdfPage(last.runs.dropLast(1) + note)
            return kept
        }
        return pages
    }

    // ---------------------------------------------------------------- 换行

    private fun wrap(
        text: String,
        size: Float,
        bold: Boolean,
        width: Float,
        measure: (String, Float, Boolean) -> Float,
    ): List<String> {
        val out = mutableListOf<String>()
        var rest = text.trim()
        while (rest.isNotEmpty()) {
            if (measure(rest, size, bold) <= width) {
                out += rest
                break
            }
            val cut = safeCut(rest, maxFit(rest, size, bold, width, measure))
            val line = rest.substring(0, cut).trimEnd()
            if (line.isEmpty()) {
                // 极窄页 / 超宽单字：至少前进一个字符，绝不空转。
                out += rest.substring(0, 1)
                rest = rest.substring(1).trimStart(' ', '\t')
            } else {
                out += line
                rest = rest.substring(cut).trimStart(' ', '\t')
            }
        }
        return out.ifEmpty { listOf("") }
    }

    /** 在 [fitRaw] 内往回找最像断点的一处；找不到就硬断在 [fitRaw]。 */
    private fun safeCut(text: String, fitRaw: Int): Int {
        val fit = fitRaw.coerceAtLeast(1)
        if (fit >= text.length) return text.length
        val floor = (fit * 3 / 5).coerceAtLeast(1)
        for (k in fit downTo floor) {
            if (isBreakPoint(text[k - 1], text.getOrElse(k) { ' ' })) return k
        }
        return fit
    }

    private fun isBreakPoint(before: Char, after: Char): Boolean =
        before == ' ' || before == '\t' || before in BreakAfter || after in BreakBefore

    /** 二分找"整段塞得下"的最长前缀；返回 0 表示一个字符都放不下。 */
    private fun maxFit(
        text: String,
        size: Float,
        bold: Boolean,
        width: Float,
        measure: (String, Float, Boolean) -> Float,
    ): Int {
        var low = 0
        var high = text.length
        while (low < high) {
            val mid = (low + high + 1) / 2
            if (measure(text.substring(0, mid), size, bold) <= width) low = mid else high = mid - 1
        }
        return low
    }
}

/**
 * Markdown → 块序列（标题 / 列表 / 引用 / 表格 / 代码围栏 / 分隔线 / 普通段落）。
 * 独立成对象是为了把"认行"与"排版分页"分开：两边都能单独读懂，也压住单文件的函数数量。
 */
private object MarkdownBlocks {
    fun parse(markdown: String): List<Block> {
        val blocks = mutableListOf<Block>()
        val paragraph = mutableListOf<String>()
        var inCode = false
        val lines = markdown.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        for (raw in lines) {
            val trimmed = raw.trim()
            when {
                inCode -> {
                    if (trimmed.startsWith("```")) {
                        inCode = false
                    } else if (trimmed.isNotEmpty()) {
                        blocks += Block(trimmed, 9f, false, 10f, 1.5f)
                    }
                }
                trimmed.startsWith("```") -> {
                    flushParagraph(paragraph, blocks)
                    inCode = true
                }
                trimmed.isEmpty() -> flushParagraph(paragraph, blocks)
                else -> {
                    val block = blockOf(trimmed)
                    if (block == null) {
                        paragraph += trimmed
                    } else {
                        flushParagraph(paragraph, blocks)
                        blocks += block
                    }
                }
            }
        }
        flushParagraph(paragraph, blocks)
        return blocks
    }

    private fun flushParagraph(paragraph: MutableList<String>, blocks: MutableList<Block>) {
        if (paragraph.isEmpty()) return
        val text = inline(joinParagraph(paragraph))
        paragraph.clear()
        if (text.isNotBlank()) blocks += Block(text, BodySize, false, 0f, 7f)
    }

    /** 单行 → 独立块；认不出的返回 null（由调用方并进普通段落）。 */
    private fun blockOf(line: String): Block? = when {
        line == "---" || line == "***" || line == "___" -> Block("", 6f, false, 0f, 5f)
        line.startsWith("#### ") -> Block(inline(line.removePrefix("#### ").trim()), 11.5f, true, 0f, 7f)
        line.startsWith("### ") -> Block(inline(line.removePrefix("### ").trim()), 12.5f, true, 0f, 8f)
        line.startsWith("## ") -> Block(inline(line.removePrefix("## ").trim()), 14.5f, true, 0f, 11f)
        line.startsWith("# ") -> Block(inline(line.removePrefix("# ").trim()), 19f, true, 0f, 3f)
        isBullet(line) -> Block("• " + inline(line.substring(2).trim()), BodySize, false, 14f, 3f)
        isOrdered(line) -> Block(inline(line), BodySize, false, 14f, 3f)
        line.startsWith(">") -> Block(inline(line.trimStart('>', ' ')), BodySize, false, 12f, 6f)
        /* 表格分隔行只占位不输出（空块不贡献段间距）；数据行摊平成一行文字。 */
        line.startsWith("|") -> if (isTableSeparator(line)) {
            Block("", 9f, false, 8f, 0f)
        } else {
            Block(inline(tableText(line)), 9f, false, 8f, 2f)
        }
        else -> null
    }

    private fun isBullet(line: String): Boolean =
        (line.startsWith("- ") || line.startsWith("* ") || line.startsWith("+ ")) && line.length > 2

    private fun isOrdered(line: String): Boolean =
        Regex("^\\d{1,3}[.)]\\s+").containsMatchIn(line)

    private fun isTableSeparator(line: String): Boolean {
        val cells = line.trim().removePrefix("|").removeSuffix("|").split('|')
        return cells.isNotEmpty() && cells.all { Regex("^:?-{3,}:?$").matches(it.trim()) }
    }

    /** 表格行按「竖线 → 双空格」摊平；PDF 里不做分栏对齐，但每个单元格的字都在。 */
    private fun tableText(line: String): String =
        line.trim().removePrefix("|").removeSuffix("|")
            .split('|')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .joinToString("   ")

    /** 段落内软换行：中文直接接上，西文补一个空格（不制造中英混排的假空格）。 */
    private fun joinParagraph(lines: List<String>): String {
        val out = StringBuilder()
        for (line in lines) {
            val piece = line.trim()
            if (piece.isEmpty()) continue
            if (out.isNotEmpty()) {
                val left = out.last()
                val right = piece.first()
                if (left.code < 0x2E80 && right.code < 0x2E80) out.append(' ')
            }
            out.append(piece)
        }
        return out.toString()
    }

    // ---------------------------------------------------------------- 行内标记

    private fun inline(raw: String): String {
        var text = raw
        text = Regex("!\\[([^\\]]*)]\\(([^)]*)\\)").replace(text) { it.groupValues[1] }
        text = Regex("\\[([^\\]]+)]\\(([^)]+)\\)").replace(text) { it.groupValues[1] }
        text = text.replace("**", "").replace("__", "")
        text = Regex("`([^`]*)`").replace(text) { it.groupValues[1] }
        text = Regex("(?<![\\w*])\\*([^*\\n]+)\\*(?!\\w)").replace(text) { it.groupValues[1] }
        text = Regex("(?<![\\w_])_([^_\\n]+)_(?!\\w)").replace(text) { it.groupValues[1] }
        text = Regex("<[^>]{1,60}>").replace(text, "")
        return text
    }
}
