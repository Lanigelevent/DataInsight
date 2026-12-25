package zcx.datainsight.platform.export

import java.math.BigDecimal

/** 导出的数据表（与 `stepx/lib/table-serialize.js` 和 `report-export.js` 的入参同形）。 */
data class ExportDataset(
    val columns: List<String>,
    val columnTypes: List<String> = emptyList(),
    val rows: List<List<String>>,
    val delimiter: String = ",",
)

/**
 * 数据表 → CSV / TSV / JSON 文本，以及那一层"数字怎么算数字"的口径。
 *
 * 批 CQ 的验收是**逐字节/逐格对账**，所以这里每个函数都对着 JS 那份写：
 * 转义条件、空单元格、"看起来像数字"的判定、JSON 的排版与数字字面量。
 * 跨运行时最容易分叉的三处单独标了出处：`numberValue`（JS `Number()`）、
 * `jsNumber`（ECMAScript 的数字转字符串算法）、`jsonString`（`JSON.stringify` 的转义集）。
 */
internal object TableText {
    fun csvCell(value: String?, delimiter: Char): String {
        val text = value ?: ""
        return if (needsQuote(text, delimiter)) {
            "\"" + text.replace("\"", "\"\"") + "\""
        } else {
            text
        }
    }

    private fun needsQuote(text: String, delimiter: Char): Boolean =
        text.indexOf(delimiter) >= 0 || text.contains('\n') || text.contains('\r') || text.contains('"')

    fun delimited(dataset: ExportDataset, delimiter: Char): String {
        val header = dataset.columns.joinToString(delimiter.toString()) { csvCell(it, delimiter) }
        val body = dataset.rows.joinToString("\n") { row -> row.joinToString(delimiter.toString()) { csvCell(it, delimiter) } }
        return if (body.isNotEmpty()) "$header\n$body" else header
    }

    private val FORMULA_PREFIXES = setOf('=', '+', '-', '@', '\t', '\r')

    /**
     * 写 CSV/TSV 文件时的公式注入中和（OWASP CSV Injection）：字符串单元格以 = + - @ Tab CR 开头时
     * 前置单引号，让 Excel/WPS 当文本；数值列里能解析成数字的值（含负数）保持原样不误伤。
     * JSON / 运行时候选数据（[delimited]）契约不变，避免破坏既有基线/往返语义。
     */
    fun delimitedForSpreadsheet(dataset: ExportDataset, delimiter: Char): String {
        val header = dataset.columns.joinToString(delimiter.toString()) { csvCell(spreadsheetSafe(it, null), delimiter) }
        val body = dataset.rows.joinToString("\n") { row ->
            row.mapIndexed { index, cell ->
                csvCell(spreadsheetSafe(cell, dataset.columnTypes.getOrNull(index)), delimiter)
            }.joinToString(delimiter.toString())
        }
        return if (body.isNotEmpty()) "$header\n$body" else header
    }

    private fun spreadsheetSafe(value: String?, columnType: String?): String {
        val text = value ?: ""
        if (text.isEmpty()) return text
        if (columnType == "number" && numberValue(text) != null) return text
        return if (text[0] in FORMULA_PREFIXES) "'$text" else text
    }

    /** JS `Number(text)` 能吃的形状：十进制（含 `.5` / `1.` / 指数）、0x / 0b / 0o、Infinity。 */
    fun numberValue(raw: String?): Double? {
        /* 顺序照 JS 原文：先 trim、再去结尾的 `%`、最后全局去空白。换顺序会让 "88% " 这种
         * 带尾空格的百分数从"88"变成 NaN（`%$` 在 trim 之前匹配不到）。 */
        val trimmed = MarkdownBlocks.jsTrim(raw ?: "")
        val percentless = if (trimmed.endsWith("%")) trimmed.dropLast(1) else trimmed
        val text = percentless.filter { it !in SPACE_SET }
        if (text.isEmpty()) return null
        val normalized = if (THOUSANDS.matches(text)) text.replace(",", "") else text
        val value = parseJsNumber(normalized)
        return if (value != null && value.isFinite()) value else null
    }

    private fun parseJsNumber(text: String): Double? = when {
        HEX.matches(text) -> text.substring(2).toLongOrNull(16)?.toDouble()
        BIN.matches(text) -> text.substring(2).toLongOrNull(2)?.toDouble()
        OCT.matches(text) -> text.substring(2).toLongOrNull(8)?.toDouble()
        text == "Infinity" || text == "+Infinity" -> Double.POSITIVE_INFINITY
        text == "-Infinity" -> Double.NEGATIVE_INFINITY
        DECIMAL.matches(text) -> text.toDoubleOrNull()
        else -> null
    }

    /** 对象数组 → 与 `JSON.stringify(rows, null, 2)` 同形（缩进 2、`": "`、保持列序、无尾逗号）。 */
    fun jsonRows(dataset: ExportDataset): String {
        if (dataset.rows.isEmpty()) return "[]"
        val items = dataset.rows.map { row ->
            val cells = dataset.columns.mapIndexed { index, column ->
                val cell = row.getOrNull(index) ?: ""
                val type = dataset.columnTypes.getOrNull(index)
                val number = if (type == "number") numberValue(cell) else null
                jsonString(column) + ": " + if (number != null) jsNumber(number) else jsonString(cell)
            }
            "  {\n" + cells.joinToString(",\n") { "    $it" } + "\n  }"
        }
        return "[\n" + items.joinToString(",\n") + "\n]"
    }

    /** `JSON.stringify` 的字符串转义集：引号、反斜杠、五个短转义、其余控制字符走 `\u00xx`。 */
    fun jsonString(text: String): String {
        val sb = StringBuilder("\"")
        for (c in text) {
            when (c) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\b' -> sb.append("\\b")
                '\t' -> sb.append("\\t")
                '\n' -> sb.append("\\n")
                '\u000C' -> sb.append("\\f")
                '\r' -> sb.append("\\r")
                else -> if (c < ' ') sb.append("\\u").append(c.code.toString(16).padStart(4, '0')) else sb.append(c)
            }
        }
        return sb.append('"').toString()
    }

    /**
     * ECMAScript 的 Number::toString（`JSON.stringify` 交出来的就是它）。
     *
     * 不能直接用 Kotlin 的 `Double.toString`：它把 `1.2E7` 写成 `1.2E7`（JS 是 `12000000`），
     * 把 `0.0001` 写成 `1.0E-4`（JS 是 `0.0001`）——阈值不同、指数写法也不同。
     * 按规范那条四分支算法实现，入口用的是"最短往返"的十进制（[BigDecimal.valueOf]）。
     */
    fun jsNumber(value: Double): String {
        if (value == 0.0) return "0"
        val negative = value < 0
        val shortest = BigDecimal.valueOf(if (negative) -value else value).stripTrailingZeros()
        val digits = shortest.unscaledValue().toString()
        val k = digits.length
        val n = k - shortest.scale()
        val body = when {
            k <= n && n <= 21 -> digits + "0".repeat(n - k)
            n in 1..21 -> digits.substring(0, n) + "." + digits.substring(n)
            n in -5..0 -> "0." + "0".repeat(-n) + digits
            else -> {
                val exp = n - 1
                val mantissa = if (k == 1) digits else digits.substring(0, 1) + "." + digits.substring(1)
                mantissa + "e" + (if (exp >= 0) "+" else "") + exp
            }
        }
        return if (negative) "-$body" else body
    }

    private val SPACE_SET: Set<Char> = buildSet {
        addAll(listOf('\t', '\n', '\u000B', '\u000C', '\r', ' '))
        add('\u00A0'); add('\u1680')
        for (c in 0x2000..0x200A) add(c.toChar())
        add('\u2028'); add('\u2029'); add('\u202F'); add('\u205F'); add('\u3000'); add('\uFEFF')
    }

    /* 与 JS 同名正则同义；`\s` 用 JS 那一套由 SPACE_SET 承担，这里只做形状判定。 */
    private val THOUSANDS = Regex("^-?\\d{1,3}(,\\d{3})+(\\.\\d+)?$")
    private val HEX = Regex("^0[xX][0-9a-fA-F]+$")
    private val BIN = Regex("^0[bB][01]+$")
    private val OCT = Regex("^0[oO][0-7]+$")
    private val DECIMAL = Regex("^[+-]?(\\d+\\.?\\d*|\\.\\d+)([eE][+-]?\\d+)?$")
}
