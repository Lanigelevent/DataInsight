package zcx.datainsight.platform.export

/**
 * 报告 → DOCX（与 `report-export.js: docxOf` 同形，零第三方依赖）。
 *
 * 三条口径跟 JS 那份一致：标题按级别取字号、行内标记先"去标记"再进 XML（docx 里不做富文本，
 * 只留纯文本）、表格列宽按列数均分 9000 dxa。产出走 [ZipWrite]，条目名与顺序固定。
 */
internal object ReportDocx {
    fun of(markdown: String?, title: String?): ByteArray {
        val source = MarkdownBlocks.ensureTitle(markdown, title)
        val body = mutableListOf<String>()
        var ordered = 0
        val headingSizes = mapOf(1 to 34, 2 to 28, 3 to 24, 4 to 22, 5 to 21, 6 to 21)
        for (block in MarkdownBlocks.parse(source)) {
            if (block !is MdBlock.Ordered) ordered = 0
            when (block) {
                is MdBlock.Heading -> body += paragraph(
                    run(plainInline(block.text), size = headingSizes[block.level] ?: 21, bold = true),
                    before = 200, after = 120,
                )
                is MdBlock.Paragraph -> body += paragraph(run(plainInline(block.text), size = 21))
                is MdBlock.Bullet -> body += paragraph(
                    run("• ${plainInline(block.text)}", size = 21),
                    indent = 420, hanging = 210, before = 40, after = 40,
                )
                is MdBlock.Ordered -> {
                    ordered += 1
                    body += paragraph(
                        run("$ordered. ${plainInline(block.text)}", size = 21),
                        indent = 420, hanging = 210, before = 40, after = 40,
                    )
                }
                is MdBlock.Quote -> body += paragraph(
                    run(plainInline(block.text), size = 20, italic = true, color = "4E5969"),
                    indent = 420, before = 80, after = 80,
                )
                MdBlock.Hr -> body += paragraph(run("", size = 8), before = 0, after = 0)
                is MdBlock.Table -> {
                    body += table(
                        block.header.map { plainInline(it) },
                        block.rows.map { row -> block.header.indices.map { i -> plainInline(row.getOrNull(i) ?: "") } },
                    )
                    body += paragraph(run("", size = 10), before = 0, after = 0)
                }
            }
        }
        val documentXml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<w:body>
${body.joinToString("\n")}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1247" w:bottom="1440" w:left="1247"/></w:sectPr>
</w:body>
</w:document>"""
        val contentTypes = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"""
        val rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""
        return ZipWrite.of(
            listOf(
                "[Content_Types].xml" to contentTypes.toByteArray(Charsets.UTF_8),
                "_rels/.rels" to rels.toByteArray(Charsets.UTF_8),
                "word/document.xml" to documentXml.toByteArray(Charsets.UTF_8),
            ),
        )
    }

    fun escapeXml(text: String): String = text
        .replace(Regex("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]"), "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("\"", "&quot;")
        .replace("'", "&apos;")

    /** docx 不做富文本：把 `**` `__` 反引号与链接都退成纯文本。 */
    fun plainInline(text: String): String = text
        .replace(Regex("\\*\\*([^*]+)\\*\\*"), "$1")
        .replace(Regex("__([^_]+)__"), "$1")
        .replace(Regex("`([^`]+)`"), "$1")
        .replace(Regex("\\[([^\\]]+)\\]\\(([^)]+)\\)"), "$1（$2）")

    private fun run(
        text: String,
        size: Int = 21,
        bold: Boolean = false,
        italic: Boolean = false,
        color: String? = null,
    ): String {
        val font = "<w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:eastAsia=\"宋体\"/>"
        val rPr = "<w:rPr>$font${if (bold) "<w:b/>" else ""}${if (italic) "<w:i/>" else ""}" +
            (if (color != null) "<w:color w:val=\"$color\"/>" else "") +
            "<w:sz w:val=\"$size\"/><w:szCs w:val=\"$size\"/></w:rPr>"
        return text.split("\n").mapIndexed { index, piece ->
            (if (index > 0) "<w:r><w:br/></w:r>" else "") +
                "<w:r>$rPr<w:t xml:space=\"preserve\">${escapeXml(piece)}</w:t></w:r>"
        }.joinToString("")
    }

    private fun paragraph(
        runs: String,
        indent: Int? = null,
        hanging: Int? = null,
        before: Int = 80,
        after: Int = 80,
    ): String {
        val ind = if (indent != null) {
            "<w:ind w:left=\"$indent\"" + (if (hanging != null) " w:hanging=\"$hanging\"" else "") + "/>"
        } else {
            ""
        }
        return "<w:p><w:pPr>$ind<w:spacing w:before=\"$before\" w:after=\"$after\"/></w:pPr>$runs</w:p>"
    }

    private fun table(header: List<String>, rows: List<List<String>>): String {
        val columns = maxOf(header.size, rows.maxOfOrNull { it.size } ?: 0)
        val width = 9000 / maxOf(1, columns)
        val border = { side: String -> "<w:$side w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"BFC4CC\"/>" }
        val borders = "<w:tblBorders>" +
            listOf("top", "left", "bottom", "right", "insideH", "insideV").joinToString("") { border(it) } +
            "</w:tblBorders>"
        val grid = "<w:tblGrid>" + (0 until columns).joinToString("") { "<w:gridCol w:w=\"$width\"/>" } + "</w:tblGrid>"
        fun cell(text: String, bold: Boolean): String =
            "<w:tc><w:tcPr><w:tcW w:w=\"$width\" w:type=\"dxa\"/></w:tcPr>" +
                "<w:p><w:pPr><w:spacing w:before=\"20\" w:after=\"20\"/></w:pPr>${run(text, size = 18, bold = bold)}</w:p></w:tc>"
        val headerRow = "<w:tr>" + header.joinToString("") { cell(it, true) } + "</w:tr>"
        val bodyRows = rows.joinToString("") { row ->
            "<w:tr>" + (0 until columns).joinToString("") { i -> cell(row.getOrNull(i) ?: "", false) } + "</w:tr>"
        }
        return "<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/>$borders</w:tblPr>$grid$headerRow$bodyRows</w:tbl>"
    }
}
