package zcx.datainsight.platform.dataset

import org.json.JSONArray
import org.json.JSONObject

/**
 * 引擎 `table-formats.js` 那几个共用口径的本机出处（批 CT-0b）。
 *
 * 拆在这一层而不是留在各格式解析里，是因为这几件事**每种文本格式都要做一遍**：补宽列、列数上限、
 * 列名去重、丢全空行、空表头/空数据都拒、行上限告警。引擎用 `finalize` 一个函数收口，
 * 这里照同一个形状收口——两处各写一遍就是"哪一档忘了调 finalize"那种缺陷。
 *
 * 单元格文本化在这里分两套，因为引擎本身就是两套：对象数组走 `JSON.stringify` 式的
 * [cellOf]（布尔给 `TRUE`/`FALSE`），二维数组与简单值数组走 finalize 的 `String()` 式
 * [stringOf]（布尔给小写、嵌套对象给 `[object Object]`）。照抄不是为了好看——
 * 同一个文件在换面前后必须给出同一张表。
 *
 * 对不对由 `LocalImportParityTest` 拿引擎冻结的基准逐格判，不由这里的注释自说。
 */
internal object LocalTextSupport {

    /** 引擎 finalize 的列数上限。 */
    const val MAX_COLUMNS = 512

    /** BOM 撤掉：留着它第一列的列名会带一个不可见字符。 */
    fun stripBom(text: String): String =
        if (text.isNotEmpty() && text[0].code == 0xFEFF) text.substring(1) else text

    /**
     * 与引擎 finalize 同序：补宽到最宽行 → 列数上限 → 列名去重 → 逐格文本化 → 丢全空行
     * → 空表头/空数据都拒 → 行上限告警。
     *
     * `totalRows` 取的是**截断与丢空行之前**的行数（引擎就是这么传的），所以 `totalRows > 表体行数`
     * 这一条本身就带出了上游解析器已经截过的那一刀。
     */
    fun finalizeTable(
        format: String,
        header: List<String>,
        body: List<List<String>>,
        notes: MutableList<String>,
        totalRows: Int,
    ): TextTable {
        var columns = header.map { it.trim() }
        val widest = body.maxOfOrNull { it.size }?.coerceAtLeast(columns.size) ?: columns.size
        if (widest > columns.size) columns = columns + ((columns.size + 1)..widest).map { "列$it" }
        if (columns.size > MAX_COLUMNS) {
            notes.add("列数 ${columns.size} 超过上限 $MAX_COLUMNS，只保留前 $MAX_COLUMNS 列")
            columns = columns.take(MAX_COLUMNS)
        }
        columns = normalizeColumns(columns)
        require(columns.isNotEmpty()) { "表格没有表头：第一行是空的，无法确定列名" }
        val rows = body.map { row -> columns.indices.map { index -> row.getOrNull(index)?.trim().orEmpty() } }
            .filter { row -> row.any { it.isNotEmpty() } }
        require(rows.isNotEmpty()) { "表格没有数据行：只有表头或内容为空，无法分析" }
        val notes2 = notes + ImportRowCap.noteOf(rows, totalRows, alreadyTruncated = false)
        return TextTable(format, columns, rows, notes2.toList())
    }

    /** 空列名补成"列N"，重名按引擎 normalizeColumns 的次序加后缀。 */
    fun normalizeColumns(header: List<String>): List<String> {
        val used = mutableSetOf<String>()
        return header.mapIndexed { index, name ->
            val base = name.ifBlank { "列${index + 1}" }
            if (base !in used) {
                used.add(base)
                base
            } else {
                var suffix = 2
                while ("${base}_$suffix" in used) suffix += 1
                val unique = "${base}_$suffix"
                used.add(unique)
                unique
            }
        }
    }

    /** 一行 JSON 数组 → 单元格文本（`transform` 决定用哪一套文本化口径）。 */
    fun cellTexts(row: JSONArray, transform: (Any?) -> String): List<String> = (0 until row.length()).map { transform(row.opt(it)) }

    /**
     * finalize 的 `String()` 语义（二维数组、简单值数组走这套）：
     * 布尔小写、嵌套数组用逗号接、嵌套对象给 `[object Object]`。
     * 那句 `[object Object]` 是 JS 的 `String({})`，不是我们写错——换面前后必须给同一串。
     */
    fun stringOf(value: Any?): String = when (value) {
        null, JSONObject.NULL -> ""
        is String -> value
        is Boolean -> value.toString()
        is JSONArray -> (0 until value.length()).joinToString(",") { stringOf(value.opt(it)) }
        is JSONObject -> "[object Object]"
        is Number -> numberText(value)
        else -> value.toString()
    }

    /** 对象数组那一套：缺失与 null 给空串，布尔给 `TRUE`/`FALSE`，嵌套值给 JSON 文本。 */
    fun cellOf(value: Any?): String = when (value) {
        null, JSONObject.NULL -> ""
        is String -> value
        is Boolean -> if (value) "TRUE" else "FALSE"
        is Number -> numberText(value)
        else -> value.toString()
    }

    /** 数字 → 文本：所有上游数字类型走同一个排版函数（形式规则住在 `NumberTextForm`）。 */
    private fun numberText(value: Number): String = NumberTextForm.jsNumberText(value.toDouble())

    /**
     * XML / HTML 实体解码：引擎 decodeXml 的那六枚，逐枚同序，`&amp;` 最后。
     *
     * 引擎**不**解 `&nbsp;`（它只把真实的 U+00A0 折叠成空格），所以这里也不解——
     * 网页表格里的 `&nbsp;` 会原样留在单元格里。多解一枚看起来更像"修好了"，
     * 但那是同一份文件在换面前后得到两种单元格（`nbsp.html` 那份基准钉的就是这一格）。
     */
    fun decodeXml(text: String): String = text
        .replace(Regex("&#x([0-9a-fA-F]+);")) { m -> m.groupValues[1].toInt(16).let { String(Character.toChars(it)) } }
        .replace(Regex("&#(\\d+);")) { m -> m.groupValues[1].toInt().let { String(Character.toChars(it)) } }
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")

    /** 去标签：换行类标签留一个换行，其余整段剥掉。 */
    fun stripTags(html: String): String = html
        .replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
        .replace(Regex("</(?:p|div|li|tr)>", RegexOption.IGNORE_CASE), "\n")
        .replace(Regex("<[^>]+>"), "")

    /** 折叠水平空白（含不换行空格），保留换行——单元格里的多行内容要留下来。 */
    fun normalizeSpace(text: String): String = text
        .replace(Regex("\\r\\n?"), "\n")
        .replace(Regex("[ \\t\\u00A0]+"), " ")
        .replace(Regex(" *\\n *"), "\n")
        .trim()
}
