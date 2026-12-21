package zcx.datainsight.platform.export

import org.json.JSONArray

/**
 * 从引擎取回"可导出的数据集"，交给本机导出器。
 *
 * 数据**仍以引擎为唯一来源**（与进程内分析那条路同一口径）：这里只做两件事——
 * 把 `insight_export_table` 交回的 CSV 文本拆回行、把 `insight_list_rows` 交回的
 * `columnList`（列名 + 推断类型）原样当列定义。类型**不从值里重猜**：引擎在导入时推断一次，
 * 两边都认那一份，否则 `007` 这类值在两条路上会得到不同的类型。
 *
 * CSV 的拼写规则与 `TableText.csvCell` 是同一对（写→读互逆），所以"取回来的行"与导出时
 * 写出去的单元格逐字一致；两者的互逆由 `ExportParityTest` 的往返用例钉住。
 */
internal object DatasetFetch {
    fun from(csv: String?, columnList: JSONArray?): ExportDataset? {
        if (csv == null || columnList == null || columnList.length() == 0) return null
        val columns = mutableListOf<String>()
        val types = mutableListOf<String>()
        for (i in 0 until columnList.length()) {
            val column = columnList.optJSONObject(i) ?: return null
            columns += column.optString("name", "")
            types += column.optString("type", "text")
        }
        val rows = CsvText.parse(csv, ',')
        if (rows.isEmpty()) return null
        return ExportDataset(columns = columns, columnTypes = types, rows = rows.drop(1))
    }
}

/** RFC4180 那一档的读：引号里的分隔符与换行都属于单元格，`""` 是一个引号。 */
internal object CsvText {
    fun parse(text: String, delimiter: Char): List<List<String>> {
        val rows = mutableListOf<List<String>>()
        var row = mutableListOf<String>()
        val cell = StringBuilder()
        var inQuotes = false
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (inQuotes) {
                if (c == '"' && i + 1 < text.length && text[i + 1] == '"') {
                    cell.append('"')
                    i += 2
                } else if (c == '"') {
                    inQuotes = false
                    i += 1
                } else {
                    cell.append(c)
                    i += 1
                }
            } else if (c == '"') {
                inQuotes = true
                i += 1
            } else if (c == delimiter) {
                row += cell.toString()
                cell.setLength(0)
                i += 1
            } else if (c == '\n') {
                row += cell.toString()
                cell.setLength(0)
                rows += row
                row = mutableListOf()
                i += 1
            } else if (c == '\r') {
                i += 1
            } else {
                cell.append(c)
                i += 1
            }
        }
        if (cell.isNotEmpty() || row.isNotEmpty()) {
            row += cell.toString()
            rows += row
        }
        return rows
    }
}
