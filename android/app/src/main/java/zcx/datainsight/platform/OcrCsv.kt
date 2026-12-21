package zcx.datainsight.platform

/**
 * 把预览里那张表写成 CSV 交给引擎（`insight_import_table` 吃 `csv` 字段，契约 §3 不变）。
 *
 * 为什么要单独一层而不是 `joinToString(",")`：单元格里出现逗号、引号、换行是**常态**
 * （地址、备注、多行说明），不转义会把一格劈成两格——那是"错数据比不给更糟"（D3-D-053）
 * 最便宜的犯法方式。规则只有一条：含 `"` / `,` / 换行 / 首尾空白的字段整体加引号，
 * 里面的 `"` 翻倍。
 *
 * 零 Android 依赖，能在 JVM 里逐条正反两试（D3-D-045）。
 */
object OcrCsv {
    /** 一行都不许静默丢：行数与列数由调用方保证，这里只负责"怎么写"。 */
    fun render(header: List<String>, rows: List<List<String>>): String {
        val out = StringBuilder()
        appendRow(out, header)
        for (row in rows) appendRow(out, row)
        return out.toString()
    }

    private fun appendRow(out: StringBuilder, cells: List<String>) {
        out.append(cells.joinToString(",") { field(it) })
        out.append('\n')
    }

    /** 单个字段的转义。空串写出来就是两个分隔符之间什么都没有（那是"这格是空的"）。 */
    private fun field(value: String): String {
        val needsQuotes = value.isEmpty().not() &&
            (value.contains('"') || value.contains(',') || value.contains('\n') || value.contains('\r') ||
                value.first().isWhitespace() || value.last().isWhitespace())
        return if (needsQuotes) "\"" + value.replace("\"", "\"\"") + "\"" else value
    }

    /**
     * 预览里还有多少格没被用户碰过（= 仍是"未确认"）。
     *
     * 确认导入时界面要把这个数**报出来**再落盘：未确认的格按现在读到的内容进表是允许的
     * （用户已经看过并点了确认），悄悄进表才不允许（D3-D-056 第 6 条）。
     */
    fun unconfirmedLeft(uncertain: List<List<Boolean>>, cells: List<List<String>>): Int {
        var left = 0
        for (r in uncertain.indices) {
            for (c in uncertain[r].indices) {
                if (uncertain[r][c] && cells.getOrNull(r)?.getOrNull(c) != null) left += 1
            }
        }
        return left
    }
}
