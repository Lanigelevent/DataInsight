package zcx.datainsight.platform.export

/**
 * 报告 / 数据 → XLSX（与 `report-export.js: xlsxOf` 同形，零第三方依赖）。
 *
 * 表结构照搬 JS 那份：报告侧一行一行落成「报告」表（原样保留 Markdown，不做富文本），
 * 数据侧「数据」表首行加粗并冻结；数字列只要是数字就写成 `<v>`，但**存的是原始字面量**
 * （`1,205.5` 原样进去，Excel 自己认），这一点与"先转成 double 再写"不同，别顺手改。
 * 标题不参与 Excel 内容（与 JS 一致），所以入参里没有它。
 */
internal object ReportXlsx {
    private data class Cell(val value: String, val style: Int = 0, val number: Boolean = false)

    private data class Sheet(
        val name: String,
        val rows: List<List<Cell>>,
        val widths: List<Int> = emptyList(),
        val freeze: Boolean = false,
    )

    fun of(markdown: String?, dataset: ExportDataset?): ByteArray {
        val used = mutableSetOf<String>()
        val sheets = listOfNotNull(reportSheet(markdown, used), dataSheet(dataset, used))
        check(sheets.isNotEmpty()) { "没有可导出的内容：报告与数据集至少要有一个" }
        val entries = mutableListOf(
            "[Content_Types].xml" to contentTypes(sheets.size).toByteArray(Charsets.UTF_8),
            "_rels/.rels" to RELS.toByteArray(Charsets.UTF_8),
            "xl/workbook.xml" to workbook(sheets).toByteArray(Charsets.UTF_8),
            "xl/_rels/workbook.xml.rels" to workbookRels(sheets.size).toByteArray(Charsets.UTF_8),
            "xl/styles.xml" to STYLES.toByteArray(Charsets.UTF_8),
        )
        sheets.forEachIndexed { i, sheet ->
            entries += "xl/worksheets/sheet${i + 1}.xml" to worksheet(sheet).toByteArray(Charsets.UTF_8)
        }
        return ZipWrite.of(entries)
    }

    private fun reportSheet(markdown: String?, used: MutableSet<String>): Sheet? {
        if (markdown.isNullOrEmpty()) return null
        val rows = MarkdownBlocks.normalize(markdown).split("\n").take(5000).map { line ->
            val value = if (line.length > 32000) line.substring(0, 32000) + "…" else line
            val style = when {
                Regex("^#[$MarkdownBlocks.JS_SPACE]").containsMatchIn(line) -> 2
                Regex("^##[$MarkdownBlocks.JS_SPACE]").containsMatchIn(line) -> 1
                else -> 0
            }
            listOf(Cell(value, style))
        }
        return Sheet(sheetName("报告", used), rows, widths = listOf(110))
    }

    private fun dataSheet(dataset: ExportDataset?, used: MutableSet<String>): Sheet? {
        if (dataset == null) return null
        val rows = mutableListOf(dataset.columns.map { Cell(it, style = 1) })
        for (row in dataset.rows) {
            rows += dataset.columns.indices.map { index ->
                val raw = row.getOrNull(index) ?: ""
                val type = dataset.columnTypes.getOrNull(index)
                if (type == "number" && TableText.numberValue(raw) != null) Cell(raw, number = true) else Cell(raw)
            }
        }
        val widths = dataset.columns.take(50).map { column -> (column.length * 2).coerceIn(10, 40) }
        return Sheet(sheetName("数据", used), rows, widths, freeze = true)
    }

    fun columnName(index: Int): String {
        var n = index + 1
        val name = StringBuilder()
        while (n > 0) {
            val rem = (n - 1) % 26
            name.insert(0, ('A' + rem))
            n = (n - 1) / 26
        }
        return name.toString()
    }

    fun sheetName(name: String?, used: MutableSet<String>): String {
        val base = (name ?: "表").replace(Regex("[\\[\\]:*?/\\\\]"), "_").take(31).ifEmpty { "表" }
        var candidate = base
        var n = 2
        while (used.contains(candidate)) {
            val suffix = "_$n"
            candidate = base.take(31 - suffix.length) + suffix
            n += 1
        }
        used += candidate
        return candidate
    }

    private fun cell(ref: String, cell: Cell): String {
        val s = if (cell.style != 0) " s=\"${cell.style}\"" else ""
        return if (cell.number) {
            "<c r=\"$ref\"$s><v>${cell.value}</v></c>"
        } else {
            "<c r=\"$ref\"$s t=\"inlineStr\"><is><t xml:space=\"preserve\">${ReportDocx.escapeXml(cell.value)}</t></is></c>"
        }
    }

    private fun worksheet(sheet: Sheet): String {
        val cols = if (sheet.widths.isEmpty()) {
            ""
        } else {
            "<cols>" + sheet.widths.mapIndexed { i, w ->
                "<col min=\"${i + 1}\" max=\"${i + 1}\" width=\"$w\" customWidth=\"1\"/>"
            }.joinToString("") + "</cols>"
        }
        val view = if (sheet.freeze) {
            "<sheetViews><sheetView workbookViewId=\"0\"><pane ySplit=\"1\" topLeftCell=\"A2\" " +
                "activePane=\"bottomLeft\" state=\"frozen\"/></sheetView></sheetViews>"
        } else {
            "<sheetViews><sheetView workbookViewId=\"0\"/></sheetViews>"
        }
        val body = sheet.rows.mapIndexed { rowIndex, row ->
            "<row r=\"${rowIndex + 1}\">" + row.mapIndexed { colIndex, c ->
                cell("${columnName(colIndex)}${rowIndex + 1}", c)
            }.joinToString("") + "</row>"
        }.joinToString("")
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n" +
            "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">" +
            "$view$cols<sheetData>$body</sheetData></worksheet>"
    }

    private fun workbook(sheets: List<Sheet>): String {
        val items = sheets.mapIndexed { i, sheet ->
            "<sheet name=\"${ReportDocx.escapeXml(sheet.name)}\" sheetId=\"${i + 1}\" r:id=\"rId${i + 1}\"/>"
        }.joinToString("")
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n" +
            "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" " +
            "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">\n" +
            "<sheets>$items</sheets>\n</workbook>"
    }

    private fun workbookRels(count: Int): String {
        val sheetRels = (1..count).joinToString("\n") { i ->
            "<Relationship Id=\"rId$i\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/" +
                "relationships/worksheet\" Target=\"worksheets/sheet$i.xml\"/>"
        }
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n" +
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\n" +
            "$sheetRels\n<Relationship Id=\"rId${count + 1}\" " +
            "Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" " +
            "Target=\"styles.xml\"/>\n</Relationships>"
    }

    private fun contentTypes(count: Int): String {
        val overrides = (1..count).joinToString("") { i ->
            "<Override PartName=\"/xl/worksheets/sheet$i.xml\" " +
                "ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
        }
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n" +
            "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\n" +
            "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\n" +
            "<Default Extension=\"xml\" ContentType=\"application/xml\"/>\n" +
            "<Override PartName=\"/xl/workbook.xml\" " +
            "ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>\n" +
            "<Override PartName=\"/xl/styles.xml\" " +
            "ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>\n" +
            "$overrides\n</Types>"
    }

    private const val RELS = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n" +
        "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\n" +
        "<Relationship Id=\"rId1\" " +
        "Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" " +
        "Target=\"xl/workbook.xml\"/>\n</Relationships>"

    private const val STYLES = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n" +
        "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">\n" +
        "<fonts count=\"3\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font>" +
        "<font><b/><sz val=\"11\"/><name val=\"Calibri\"/></font>" +
        "<font><b/><sz val=\"14\"/><name val=\"Calibri\"/></font></fonts>\n" +
        "<fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill>" +
        "<fill><patternFill patternType=\"gray125\"/></fill></fills>\n" +
        "<borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>\n" +
        "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>\n" +
        "<cellXfs count=\"3\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>" +
        "<xf numFmtId=\"0\" fontId=\"1\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyFont=\"1\"/>" +
        "<xf numFmtId=\"0\" fontId=\"2\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyFont=\"1\"/></cellXfs>\n" +
        "<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>\n" +
        "</styleSheet>"
}
