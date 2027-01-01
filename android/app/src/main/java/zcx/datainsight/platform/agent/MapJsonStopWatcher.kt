package zcx.datainsight.platform.agent

/**
 * 本地要点 map 的 JSON 提前收口器。
 *
 * 真机 2026-12-28：guanlang 样本的 map 块在模型写出首个完整 JSON 后继续输出
 * `<|endoftext|>`、说明与整段重写，直到撞 16K token 上限（单块 24m17s）。
 * 这里只做纯文本结构判定：找到首个同时含 `points`/`keyNumbers` 的完整 JSON 对象
 * 即视为有效答复，交给客户端取消后续生成并返回该对象；普通回答不启用。
 */
internal class MapJsonStopWatcher(private val maxChars: Int = DEFAULT_MAX_CHARS) {
    private val text = StringBuilder()
    private var complete: String? = null
    private var capped = false

    /** 完整 JSON 对象（有闭合对象时）或字符上限截到的原始片段。 */
    val output: String?
        get() = complete ?: if (capped) text.toString() else null

    /** null = 未停；json = 完整对象闭合；char_cap = 超出字符上限提前收口。 */
    val stopReason: String?
        get() = when {
            complete != null -> "json"
            capped -> "char_cap"
            else -> null
        }

    /** true = 调用方应取消后续生成；随后用 [output] 作为答复。 */
    fun feed(chunk: String): Boolean {
        if (complete != null || capped) return true
        text.append(chunk)
        val found = firstCompleteMapJson(text)
        if (found != null) {
            complete = found
            return true
        }
        if (text.length >= maxChars) {
            capped = true
            return true
        }
        return false
    }

    private fun firstCompleteMapJson(raw: CharSequence): String? {
        var searchFrom = 0
        while (true) {
            val start = raw.indexOf('{', searchFrom)
            if (start < 0) return null
            val end = matchingBrace(raw, start) ?: return null
            val candidate = raw.substring(start, end + 1)
            if (isMapJson(candidate)) return candidate
            searchFrom = end + 1
        }
    }

    private fun matchingBrace(raw: CharSequence, start: Int): Int? {
        var depth = 0
        var inString = false
        var escaped = false
        for (i in start until raw.length) {
            val c = raw[i]
            if (inString) {
                if (escaped) {
                    escaped = false
                } else if (c == '\\') {
                    escaped = true
                } else if (c == '"') {
                    inString = false
                }
                continue
            }
            when (c) {
                '"' -> inString = true
                '{' -> depth++
                '}' -> {
                    depth--
                    if (depth == 0) return i
                }
            }
        }
        return null
    }

    private fun isMapJson(candidate: String): Boolean =
        candidate.contains("\"points\"") && candidate.contains("\"keyNumbers\"")

    companion object {
        /** 正常 map 输出约 0.7K–2.5K 字符；6K 只拦无闭合/病态重写，不碰正常输出。 */
        const val DEFAULT_MAX_CHARS = 6000
        /** 本地简略精简 map 提示的标记（与 core 精简 system 一致）。 */
        const val COMPACT_MARKER = "最多 4 条要点"
        /** 精简 map 正常输出约 0.5–0.8K 字符；1.2K 兜底既不放纵重写也不截正常 JSON。 */
        const val COMPACT_MAX_CHARS = 1200
    }
}
