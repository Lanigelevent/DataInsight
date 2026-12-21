package zcx.datainsight.platform

/**
 * 行 / 列文本编码：报告历史与列角色记忆共用的本地落盘格式。
 *
 * 为什么不用 JSON：两条存储都只在**本机**读写，字段数固定；一个有转义规则的
 * 行列格式足够，还能让判据直接钉「换行/制表符/反斜杠不串行」——不引入第三方的
 * JSON 解析器，也不把 `org.json` 拖进 JVM 单测（它在本机单测里不是可靠依赖）。
 *
 * 格式：字段用 `\t` 分隔、记录用 `\n` 分隔；字段内的 `\`、换行、制表符、回车先转义。
 * 纯 Kotlin，不碰 Android 类，JVM 单测能直接读。
 */
object TextCodec {
    /** 多行记录 → 一行文本（末尾不带换行）。 */
    fun encodeRows(rows: List<List<String>>): String =
        rows.joinToString("\n") { row -> row.joinToString("\t") { escape(it) } }

    /** 一行文本 → 多行记录；空行跳过（最后一行有没有换行都不影响）。 */
    fun decodeRows(text: String): List<List<String>> {
        if (text.isBlank()) return emptyList()
        return text.split("\n")
            .filter { it.isNotEmpty() }
            .map { line -> line.split("\t").map { unescape(it) } }
    }

    internal fun escape(value: String): String = buildString {
        for (c in value) {
            when (c) {
                '\\' -> append("\\\\")
                '\n' -> append("\\n")
                '\t' -> append("\\t")
                '\r' -> append("\\r")
                else -> append(c)
            }
        }
    }

    internal fun unescape(value: String): String {
        val out = StringBuilder()
        var i = 0
        while (i < value.length) {
            val c = value[i]
            if (c == '\\' && i + 1 < value.length) {
                when (value[i + 1]) {
                    'n' -> out.append('\n')
                    't' -> out.append('\t')
                    'r' -> out.append('\r')
                    '\\' -> out.append('\\')
                    else -> out.append(value[i + 1])
                }
                i += 2
            } else {
                out.append(c)
                i += 1
            }
        }
        return out.toString()
    }
}
