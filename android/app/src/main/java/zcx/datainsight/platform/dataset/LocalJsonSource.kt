package zcx.datainsight.platform.dataset

/**
 * JSON 源码顺序（批 CT-0b）。
 *
 * 引擎的列序就是"键在文件里第一次出现的顺序"——JS 的 `Object.keys` 保持源码序，而 `org.json` 的
 * `JSONObject` 背后是 HashMap，`keys()` 的顺序与文件无关。直接用它的后果不是报错，是**同一份
 * .json 在换面前后得到两张列序不同的表**（冻结基准的 data.json / bools.json / json-in.txt 逐格抓到）。
 *
 * 所以这里自己扫一遍源码，范围克制在三件事：数组条目切片、对象自有键的顺序、某个键的值切片。
 * 不做校验器——合法性仍由 org.json 判，解析失败那句错也照旧。
 */
internal object LocalJsonSource {

    private const val WS = " \t\r\n"
    private const val STOP = ",}]\""
    private val ESCAPES = mapOf('n' to '\n', 't' to '\t', 'r' to '\r', 'b' to '\b', 'f' to Char(12))

    /** 顶层数组切片里的各条目原文（顺序与源码一致）；不是数组切片就给已收到的那部分。 */
    fun itemSlices(arraySlice: String): List<String> {
        val out = mutableListOf<String>()
        var at = memberStart(arraySlice, '[') ?: return out
        while (true) {
            at = skipWs(arraySlice, at)
            if (at >= arraySlice.length || arraySlice[at] == ']') return out
            val end = scanValue(arraySlice, at)
            if (end < 0) return out
            out.add(arraySlice.substring(at, end))
            at = skipWs(arraySlice, end)
            if (at >= arraySlice.length || arraySlice[at] != ',') return out
            at += 1
        }
    }

    /** `{...}` 切片里**自有**键的源码顺序（嵌套对象里的键不算）；重复键按 JS 保留第一次的位置。 */
    fun objectKeys(objectSlice: String): List<String> {
        val out = mutableListOf<String>()
        var at = memberStart(objectSlice, '{') ?: return out
        while (true) {
            at = skipWs(objectSlice, at)
            if (at >= objectSlice.length || objectSlice[at] != '"') return out.distinct()
            val keyEnd = scanString(objectSlice, at)
            if (keyEnd < 0) return out.distinct()
            out.add(unescape(objectSlice.substring(at + 1, keyEnd - 1)))
            val valueEnd = valueAfter(objectSlice, keyEnd) ?: return out.distinct()
            at = skipWs(objectSlice, valueEnd)
            if (at >= objectSlice.length || objectSlice[at] != ',') return out.distinct()
            at += 1
        }
    }

    /** 包裹对象里那个键的值切片（`{records:[…]}` 靠它拿到真正那份数组）；找不到给 null。 */
    fun memberSlice(objectSlice: String, key: String): String? {
        var at = memberStart(objectSlice, '{') ?: return null
        while (true) {
            at = skipWs(objectSlice, at)
            if (at >= objectSlice.length || objectSlice[at] != '"') return null
            val keyEnd = scanString(objectSlice, at)
            if (keyEnd < 0) return null
            val name = unescape(objectSlice.substring(at + 1, keyEnd - 1))
            val colon = skipWs(objectSlice, keyEnd)
            if (colon >= objectSlice.length || objectSlice[colon] != ':') return null
            val valueEnd = scanValue(objectSlice, colon + 1)
            if (valueEnd < 0) return null
            if (name == key) return objectSlice.substring(colon + 1, valueEnd)
            at = skipWs(objectSlice, valueEnd)
            if (at >= objectSlice.length || objectSlice[at] != ',') return null
            at += 1
        }
    }

    private fun memberStart(text: String, opener: Char): Int? {
        val at = skipWs(text, 0)
        if (at >= text.length || text[at] != opener) return null
        return at + 1
    }

    private fun skipWs(text: String, from: Int): Int {
        var i = from
        while (i < text.length && text[i] in WS) i += 1
        return i
    }

    /** 扫过一个字符串字面量，返回闭引号之后的下标；没收尾给 -1。 */
    private fun scanString(text: String, atQuote: Int): Int {
        var i = atQuote + 1
        while (i < text.length) {
            val c = text[i]
            when {
                c == '\\' -> i += 2
                c == '"' -> return i + 1
                else -> i += 1
            }
        }
        return -1
    }

    /** 键之后的冒号与值，返回值结束后的下标。 */
    private fun valueAfter(text: String, afterKey: Int): Int? {
        val colon = skipWs(text, afterKey)
        if (colon >= text.length || text[colon] != ':') return null
        val end = scanValue(text, colon + 1)
        return if (end < 0) null else end
    }

    /** 扫过一个完整 JSON 值（容器递归、标量扫到分隔符），返回结束后的下标；非法给 -1。 */
    private fun scanValue(text: String, from: Int): Int {
        val start = skipWs(text, from)
        if (start >= text.length) return -1
        return when (text[start]) {
            '{' -> scanContainer(text, start, '}')
            '[' -> scanContainer(text, start, ']')
            '"' -> scanString(text, start)
            else -> {
                var i = start
                while (i < text.length && text[i] !in STOP && text[i] !in WS) i += 1
                if (i == start) -1 else i
            }
        }
    }

    /** 数组与对象共用一条走法：条目之间是 `,`，对象条目内部多一个 `:`。 */
    private fun scanContainer(text: String, open: Int, close: Char): Int {
        var i = open + 1
        while (true) {
            i = skipWs(text, i)
            if (i >= text.length) return -1
            if (text[i] == close) return i + 1
            var end = scanValue(text, i)
            if (end < 0) return -1
            i = skipWs(text, end)
            if (i >= text.length) return -1
            if (text[i] == close) return i + 1
            if (text[i] == ':') {
                end = scanValue(text, i + 1)
                if (end < 0) return -1
                i = skipWs(text, end)
                if (i >= text.length) return -1
                if (text[i] == close) return i + 1
            }
            if (text[i] != ',') return -1
            i = skipWs(text, i + 1)
        }
    }

    /** 键名反转义：`\uXXXX` 按码点解，其余按 JSON 的转义表；引擎拿到的键已经是解过的那一份。 */
    private fun unescape(raw: String): String {
        if (!raw.contains('\\')) return raw
        val out = StringBuilder(raw.length)
        var i = 0
        while (i < raw.length) {
            val c = raw[i]
            if (c != '\\' || i + 1 >= raw.length) {
                out.append(c)
                i += 1
                continue
            }
            val next = raw[i + 1]
            if (next == 'u' && i + 5 < raw.length) {
                val point = raw.substring(i + 2, i + 6).toIntOrNull(16)
                if (point != null) out.append(String(Character.toChars(point)))
                i += 6
            } else {
                out.append(ESCAPES[next] ?: next)
                i += 2
            }
        }
        return out.toString()
    }
}
