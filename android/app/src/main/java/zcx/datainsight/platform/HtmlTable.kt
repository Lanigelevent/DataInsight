package zcx.datainsight.platform

/**
 * 步 5.4-B（拍板 13 = A+B，2026-11-24）：网页 `<table>` → 列/行。
 *
 * 纪律：
 * - **白名单解析**：只认 `table/thead/tbody/tfoot/tr/td/th`；不执行、不保留任何脚本/样式/属性；
 * - **只取第一张顶层表**：嵌套表整段忽略（其中的单元格不混进父表）；
 * - 首行作表头（`<th>` 或 `<td>` 都一样）；单元格文本去标签、解基础实体、折叠空白；
 * - 解析不了（没有 `<table>` / 无行）⇒ null，调用方按"不是表格"处理，不产出空表。
 *
 * 纯 Kotlin、零依赖；不做 HTML 片段修复（半截标签按文本处理，宁可少认也不猜）。
 */
object HtmlTable {

    const val IMPORT_NOTE = "网页表格只取第一张顶层表；嵌套表已忽略，脚本与样式不参与导入。"

    data class Table(val columns: List<String>, val rows: List<List<String>>)

    private val CELL = Regex("<t[dh]\\b[^>]*>([\\s\\S]*?)</t[dh]\\s*>", RegexOption.IGNORE_CASE)
    private val ROW = Regex("<tr\\b[^>]*>([\\s\\S]*?)</tr\\s*>", RegexOption.IGNORE_CASE)
    private val TAG = Regex("<[^>]+>")
    private val ENTITY = Regex("&(#x?[0-9a-fA-F]+|[a-zA-Z]+);")

    private val SCRIPT = Regex("<(script|style)\\b[^>]*>[\\s\\S]*?</\\1\\s*>", RegexOption.IGNORE_CASE)

    fun parse(html: String): Table? {
        // 脚本/样式整段丢弃（连文本也不收）：白名单之外的内容不参与表格构建。
        val table = firstTopLevelTable(SCRIPT.replace(html, " ")) ?: return null
        val rows = ROW.findAll(table).map { m ->
            CELL.findAll(m.groupValues[1]).map { c -> textOf(c.groupValues[1]) }.toList()
        }.filter { it.isNotEmpty() }.toList()
        if (rows.isEmpty()) return null
        val columns = rows.first()
        if (columns.isEmpty()) return null
        return Table(columns, rows.drop(1).filter { it.size == columns.size })
    }

    /**
     * 找第一张顶层 `<table>` 的**内层**片段；遇到嵌套表时整段跳过（深度计数），
     * 不把子表内容拼进父表的扫描区间。
     */
    private fun firstTopLevelTable(html: String): String? {
        val open = Regex("<table\\b[^>]*>", RegexOption.IGNORE_CASE)
        val close = Regex("</table\\s*>", RegexOption.IGNORE_CASE)
        val o = open.find(html) ?: return null
        var idx = o.range.last + 1
        val sb = StringBuilder()
        var done = false
        var failed = false
        while (!done && !failed && idx < html.length) {
            val nextOpen = open.find(html, idx)
            val nextClose = close.find(html, idx)
            if (nextClose == null) {
                failed = true
            } else if (nextOpen != null && nextOpen.range.first < nextClose.range.first) {
                // 嵌套表：先把**前半段**收进 sb（表头、父单元格文字都在这里），再整段跳过嵌套表；
                // 漏掉前半段就会只剩"嵌套之后的那截"（第一跑真实红抓到）。
                sb.append(html, idx, nextOpen.range.first)
                val nestedEnd = matchingClose(html, nextOpen.range.last + 1, open, close)
                if (nestedEnd <= 0) failed = true else idx = nestedEnd
            } else {
                sb.append(html, idx, nextClose.range.first)
                done = true
            }
        }
        return if (sb.isEmpty()) null else sb.toString()
    }

    private fun matchingClose(text: String, from: Int, open: Regex, close: Regex): Int {
        var depth = 1
        var idx = from
        while (idx < text.length) {
            val no = open.find(text, idx)
            val nc = close.find(text, idx) ?: return -1
            if (no != null && no.range.first < nc.range.first) {
                depth += 1
                idx = no.range.last + 1
            } else {
                depth -= 1
                if (depth == 0) return nc.range.last + 1
                idx = nc.range.last + 1
            }
        }
        return -1
    }

    fun textOf(cellHtml: String): String =
        decodeEntities(TAG.replace(cellHtml, " ")).replace(Regex("\\s+"), " ").trim()

    private fun decodeEntities(s: String): String = ENTITY.replace(s) { m ->
        val v = m.groupValues[1]
        when {
            v.equals("amp", true) -> "&"
            v.equals("lt", true) -> "<"
            v.equals("gt", true) -> ">"
            v.equals("quot", true) -> "\""
            v.equals("apos", true) -> "'"
            v.equals("nbsp", true) -> " "
            v.startsWith("#x", true) -> v.substring(2).toIntOrNull(16)?.let { cp(it) } ?: m.value
            v.startsWith("#") -> v.substring(1).toIntOrNull()?.let { cp(it) } ?: m.value
            else -> m.value
        }
    }

    private fun cp(code: Int): String? =
        if (code in 1..0x10FFFF) String(Character.toChars(code)) else null
}
