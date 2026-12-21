package zcx.datainsight.platform.dataset

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** 本机解析的一份文本表：格式标签、列名、表体与真实告警。 */
data class TextTable(
    val format: String,
    val columns: List<String>,
    val rows: List<List<String>>,
    val notes: List<String> = emptyList(),
)

/**
 * JSON / HTML / Markdown 三种文本格式的本机解析（批 CT-0b）。
 *
 * 为什么不直接用上游那份 `core/csv/TableText.kt`：静态对过两边实现、再拿引擎冻结的基准逐格比，
 * 差异是实打实会改变用户那张表的——包装字段名单（引擎认六个并记一条 note，core 只认四个且不记）、
 * 布尔值文本（引擎的对象数组给 `TRUE`/`FALSE`）、顶层简单值数组（引擎按单列「值」导入并记 note，
 * core 直接拒）、HTML 是否要求 `<table>` 与 colspan/rowspan 展开（core 全不处理）、
 * Markdown 分隔行的 `-{3,}` 判定与转义竖线（core 认 `-{2,}` 且不处理 `\|`）。
 * 排期原话是"对不上就如实说未接，不许悄悄换口径"，所以这里按**引擎**的语义重写一份，
 * 由 `app/src/test/resources/import-baseline/baseline.json` 逐格钉住。
 *
 * 三档的收口都在 [LocalTextSupport.finalizeTable]，与引擎用同一个 `finalize` 收口是同一件事。
 * CSV / TSV 不在这里：那一族复用上游 core 的 `Csv.parseDelimited`（引擎 `csv.ts` 的移植件），
 * 结果同样再过一遍 finalize，见 [LocalTableImport]。
 */
object LocalTextTables {

    private val WRAP_KEYS = listOf("rows", "data", "records", "items", "list", "result")
    private const val NO_TABLE = "JSON 里没找到表格：需要对象数组、二维数组，或 {rows|data|records|items:[...]} 形式"
    private const val ROWSPAN_NOTE = "表格含纵向合并单元格（rowspan），已按左上角值展开，合并区域内的后续行可能错位"
    private val CELL = Regex("<(th|td)\\b([^>]*)>([\\s\\S]*?)</\\1>", RegexOption.IGNORE_CASE)
    private val COLSPAN = Regex("colspan\\s*=\\s*[\"']?(\\d+)", RegexOption.IGNORE_CASE)
    private val ROWSPAN = Regex("rowspan\\s*=\\s*[\"']?(\\d+)", RegexOption.IGNORE_CASE)
    private val MD_SEPARATOR = Regex("^\\s*\\|?\\s*:?-{3,}:?\\s*(\\|\\s*:?-{3,}:?\\s*)+\\|?\\s*$")

    /** JSON：二维数组 / 对象数组 / 简单值数组，允许一层 `{rows|data|records|items|list|result:[…]}` 包裹。 */
    fun json(text: String, hint: String? = null): TextTable {
        val notes = mutableListOf<String>()
        if (hint != null) notes.add(hint)
        val source = LocalTextSupport.stripBom(text.trim())
        val doc = rootArray(source, notes)
        val items = (0 until doc.first.length()).map { doc.first.opt(it) }
        val slices = LocalJsonSource.itemSlices(doc.second)
        // 扫描与解析必须数到同一批条目：不一致时宁可当场说清，也不给一张列序不明的表
        check(slices.size == items.size) { "JSON 源码扫描与解析结果条目数不一致（扫描 ${slices.size}／解析 ${items.size}），没有导入" }
        return when {
            items.all { it is JSONArray } -> fromArrays(doc.first, notes)
            items.all { it is JSONObject } -> fromObjects(items, slices, notes)
            else -> fromValues(items, notes)
        }
    }

    /** 解析 + 拆包裹 + 两条拒答；同时带出那份数组在**源码里**的切片（列序要从那儿取）。 */
    private fun rootArray(text: String, notes: MutableList<String>): Pair<JSONArray, String> {
        val parsed = runCatching { JSONTokener(text).nextValue() }
        val cause = parsed.exceptionOrNull()
        require(cause == null) { "JSON 解析失败：${cause?.message.orEmpty()}。请确认文件是完整、合法的 JSON" }
        val root = parsed.getOrThrow()
        val pair = when (root) {
            is JSONArray -> root to text
            is JSONObject -> {
                val hit = wrapped(root, notes)
                require(hit != null) { NO_TABLE }
                hit.first to (LocalJsonSource.memberSlice(text, hit.second) ?: text)
            }
            else -> null
        }
        require(pair != null) { NO_TABLE }
        require(pair.first.length() > 0) { "JSON 数组是空的，没有可分析的数据行" }
        return pair
    }

    /** 引擎那六个字段按顺序试、命中第一个就记 note，并把它命中的字段名带出去（取源码切片要用）。 */
    private fun wrapped(root: JSONObject, notes: MutableList<String>): Pair<JSONArray, String>? {
        for (key in WRAP_KEYS) {
            val inner = root.opt(key)
            if (inner is JSONArray) {
                notes.add("从包裹字段 $key 里取数组")
                return inner to key
            }
        }
        return null
    }

    /** 二维数组：第一行当表头；格子文本化走 finalize 的 `String()` 语义（不是 JSON.stringify）。 */
    private fun fromArrays(array: JSONArray, notes: MutableList<String>): TextTable {
        val header = LocalTextSupport.cellTexts(array.opt(0) as JSONArray, LocalTextSupport::stringOf)
        val body = (1 until array.length()).map { i ->
            LocalTextSupport.cellTexts(array.opt(i) as JSONArray, LocalTextSupport::stringOf)
        }
        return LocalTextSupport.finalizeTable("json", header, body, notes, body.size)
    }

    /**
     * 对象数组：列序取**源码里第一次出现**的顺序（引擎 `Object.keys` 的口径），缺失键给空串；
     * 布尔给 `TRUE`/`FALSE`，嵌套值给 JSON 文本。
     */
    private fun fromObjects(items: List<Any?>, slices: List<String>, notes: MutableList<String>): TextTable {
        val keys = mutableListOf<String>()
        for (slice in slices) {
            LocalJsonSource.objectKeys(slice).forEach { key -> if (key !in keys) keys.add(key) }
        }
        val rows = items.map { item -> keys.map { key -> LocalTextSupport.cellOf((item as? JSONObject)?.opt(key)) } }
        return LocalTextSupport.finalizeTable("json", keys, rows, notes, rows.size)
    }

    /** 顶层是简单值数组：引擎按单列「值」导入并记一条 note，而不是报错。 */
    private fun fromValues(items: List<Any?>, notes: MutableList<String>): TextTable {
        notes.add("JSON 顶层是简单值数组，已按单列「值」导入")
        val rows = items.map { item -> listOf(LocalTextSupport.stringOf(item)) }
        return LocalTextSupport.finalizeTable("json", listOf("值"), rows, notes, rows.size)
    }

    /** HTML：取第一个 `<table>`；colspan 展开成同值的几格，rowspan 只如实告警（引擎每次命中都记一条）。 */
    fun html(text: String, hint: String? = null): TextTable {
        val notes = mutableListOf<String>()
        if (hint != null) notes.add(hint)
        val table = Regex("<table\\b[^>]*>([\\s\\S]*?)</table>", RegexOption.IGNORE_CASE).find(text)
        require(table != null) { "这个网页里没有 <table> 表格；如果数据在脚本里，请另存为 CSV / JSON 后再导入" }
        val rows = mutableListOf<List<String>>()
        for (tr in Regex("<tr\\b[^>]*>([\\s\\S]*?)</tr>", RegexOption.IGNORE_CASE).findAll(table.groupValues[1])) {
            val row = htmlRow(tr.groupValues[1], notes)
            if (row.isNotEmpty()) rows.add(row)
        }
        require(rows.isNotEmpty()) { "网页里的 <table> 没有任何行" }
        return LocalTextSupport.finalizeTable("html", rows.first(), rows.drop(1), notes, rows.size - 1)
    }

    private fun htmlRow(inner: String, notes: MutableList<String>): List<String> {
        val row = mutableListOf<String>()
        for (cell in CELL.findAll(inner)) {
            val attrs = cell.groupValues[2]
            val span = (COLSPAN.find(attrs)?.groupValues?.get(1)?.toIntOrNull() ?: 1)
                .coerceIn(1, LocalTextSupport.MAX_COLUMNS)
            val value = LocalTextSupport.normalizeSpace(
                LocalTextSupport.decodeXml(LocalTextSupport.stripTags(cell.groupValues[3])),
            )
            repeat(span) { row.add(value) }
            if ((ROWSPAN.find(attrs)?.groupValues?.get(1)?.toIntOrNull() ?: 1) > 1) notes.add(ROWSPAN_NOTE)
        }
        return row
    }

    /** Markdown：先找分隔行（三段以上横线），表头是它上一行；单元格支持 `\|` 转义并剥掉粗体/代码/链接。 */
    fun markdown(text: String): TextTable {
        val lines = LocalTextSupport.stripBom(text).replace(Regex("\\r\\n?"), "\n").split("\n")
        var at = -1
        for (i in 1 until lines.size) {
            if (lines[i].contains('|') && MD_SEPARATOR.matches(lines[i])) {
                at = i
                break
            }
        }
        require(at >= 1) { "Markdown 里没有管道表（| 列 | 列 | 加一行 |---|---|）" }
        val header = splitMarkdownRow(lines[at - 1])
        val rows = mutableListOf<List<String>>()
        var i = at + 1
        while (i < lines.size && lines[i].contains('|')) {
            if (lines[i].isBlank()) break
            rows.add(splitMarkdownRow(lines[i]))
            i += 1
        }
        require(rows.isNotEmpty()) { "Markdown 表格只有表头，没有数据行" }
        return LocalTextSupport.finalizeTable("markdown", header, rows, mutableListOf(), rows.size)
    }

    private fun splitMarkdownRow(line: String): List<String> {
        var body = line.trim()
        if (body.startsWith("|")) body = body.substring(1)
        if (body.endsWith("|")) body = body.substring(0, body.length - 1)
        val cells = mutableListOf<String>()
        val current = StringBuilder()
        var index = 0
        while (index < body.length) {
            val ch = body[index]
            when {
                ch == '\\' && index + 1 < body.length && body[index + 1] == '|' -> {
                    current.append('|')
                    index += 1
                }
                ch == '|' -> {
                    cells.add(current.toString())
                    current.setLength(0)
                }
                else -> current.append(ch)
            }
            index += 1
        }
        cells.add(current.toString())
        return cells.map { cell ->
            cell.trim()
                .replace(Regex("\\*\\*([^*]+)\\*\\*"), "$1")
                .replace(Regex("__([^_]+)__"), "$1")
                .replace(Regex("`([^`]+)`"), "$1")
                .replace(Regex("\\[([^\\]]+)\\]\\([^)]*\\)"), "$1")
        }
    }
}
