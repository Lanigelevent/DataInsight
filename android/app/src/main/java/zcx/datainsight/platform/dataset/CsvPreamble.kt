package zcx.datainsight.platform.dataset

/**
 * CSV/TSV 前导元数据行识别（P3-ISSUE-1：World Bank WDI 等文件在真正表头前有 2–3 行窄列说明）。
 *
 * 只在极保守形状下跳过：仅 csv/tsv；前面每行都是 ≤3 列的窄说明行；遇到 ≥5 列且至少为前导最宽行
 * 两倍的候选表头，且后续行保持同量级宽度。普通 CSV（含 ragged/引号/单列）原样返回。
 */
internal object CsvPreamble {
    data class Prepared(val text: String, val skippedLines: Int)

    private val DELIMITERS = charArrayOf(',', '\t', ';', '|')
    private const val SAMPLE_LIMIT = 20
    private const val SCAN_LIMIT = 12
    private const val NARROW_MAX = 3
    private const val WIDE_MIN = 5

    fun strip(ext: String, body: String): Prepared {
        if (ext != "csv" && ext != "tsv") return Prepared(body, 0)
        val lines = rawLines(body)
        val nonBlank = lines.filter { it.text.isNotBlank() }
        if (nonBlank.size < 2) return Prepared(body, 0)
        val delimiter = pickDelimiter(nonBlank.take(SAMPLE_LIMIT))
        val counts = nonBlank.take(SCAN_LIMIT).map { countFields(it.text, delimiter) }
        val limit = minOf(counts.size, SCAN_LIMIT)
        for (i in 1 until limit) {
            val preambleMax = counts.subList(0, i).max()
            if (preambleMax > NARROW_MAX) return Prepared(body, 0)
            if (counts[i] < WIDE_MIN) continue
            if (counts[i] < preambleMax * 2) return Prepared(body, 0)
            val following = counts.drop(i + 1).take(3)
            if (following.isEmpty()) return Prepared(body, 0)
            if (following.any { it < WIDE_MIN || it < counts[i] - 1 }) return Prepared(body, 0)
            return Prepared(body.substring(nonBlank[i].start), i)
        }
        return Prepared(body, 0)
    }

    private fun pickDelimiter(lines: List<Line>): Char = DELIMITERS.maxByOrNull { delimiter ->
        lines.maxOf { countFields(it.text, delimiter) }
    } ?: ','

    private fun countFields(line: String, delimiter: Char): Int {
        var fields = 1
        var inQuotes = false
        var i = 0
        while (i < line.length) {
            val ch = line[i]
            when {
                inQuotes && ch == '"' -> {
                    if (i + 1 < line.length && line[i + 1] == '"') i += 1 else inQuotes = false
                }
                inQuotes -> Unit
                ch == '"' -> inQuotes = true
                ch == delimiter -> fields += 1
            }
            i += 1
        }
        return fields
    }

    private data class Line(val text: String, val start: Int)

    private fun rawLines(body: String): List<Line> {
        val lines = mutableListOf<Line>()
        var start = 0
        var i = 0
        while (i < body.length) {
            val ch = body[i]
            if (ch == '\n' || ch == '\r') {
                lines.add(Line(body.substring(start, i), start))
                if (ch == '\r' && i + 1 < body.length && body[i + 1] == '\n') i += 1
                start = i + 1
            }
            i += 1
        }
        lines.add(Line(body.substring(start), start))
        return lines
    }
}
