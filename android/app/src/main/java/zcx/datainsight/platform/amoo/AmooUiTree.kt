package zcx.datainsight.platform.amoo

/**
 * AMOO 控件树规则（D3-D-063 ⑤ 的纯层）：输入框、发送按钮、答案正文。
 *
 * 移植自 Plutrol `platform/AmooUiTree.kt`（其 HEAD `4dbdfec5` 的实测笔记见
 * `records/archive-2026-12-03-doc-restructure/02-architecture/amoo-channel-notes.md` §2），
 * 只把本仓自己的往返标记换成 `DATINSIGHT:`。这一层不碰界面、不读时钟，JVM 逐条可测。
 *
 * 判定一律拆成小谓词：一条判定里塞四个条件以后，谁也说不清是哪一条把它否掉的。
 */

/** 输入框占位文案（厂商随版本变；认集合不认单串）。 */
private val PLACEHOLDERS = setOf("发消息或按住说话", "给 Amoo 发送消息")

/** 欢迎页文案。 */
private val WELCOMES = setOf("Amoo，你的全能伙伴", "有什么可以帮你的？")

/** 思考中标识。 */
private const val THINKING = "思考中"

/** 本仓每轮写入的关联标记前缀（半角写法；判脏时按折回半角后的文本认）。 */
const val AmooMarkerTag = "DATINSIGHT:"

/** 标记的形状：`DATINSIGHT:` 紧跟半角或全角冒号（大小写都算）。 */
private val markerShape = Regex("DATINSIGHT[:：]", RegexOption.IGNORE_CASE)

/** 控件树节点。 */
data class AmooUiNode(
    val text: String,
    val desc: String,
    val click: Boolean,
    val edit: Boolean,
    /** 包围盒 [左, 上, 右, 下]。 */
    val b: IntArray,
) {
    val area: Int get() = maxOf(0, b[2] - b[0]) * maxOf(0, b[3] - b[1])
    val cx: Int get() = (b[0] + b[2]) / 2
    val cy: Int get() = (b[1] + b[3]) / 2
}

object AmooUiTree {
    /** 答案正文要连续稳定这么久，才算落地。 */
    const val SETTLE_MS = 2000L

    fun findEdit(nodes: List<AmooUiNode>): AmooUiNode? = nodes.firstOrNull { it.edit }

    fun inputIsEmpty(edit: AmooUiNode): Boolean {
        val t = edit.text.trim()
        if (t.isEmpty()) return true
        return PLACEHOLDERS.any { t == it }
    }

    fun findPromptNode(nodes: List<AmooUiNode>, marker: String): AmooUiNode? =
        nodes.firstOrNull { !it.edit && it.text.contains(marker) }

    /** 发送按钮：输入框附近、可点击、无文字、面积远小于输入框、位置靠右或靠下。 */
    fun pickSendButton(nodes: List<AmooUiNode>, edit: AmooUiNode): AmooUiNode? =
        nodes.filter { isSendCandidate(it, edit) }
            .sortedWith(compareByDescending<AmooUiNode> { it.b[2] }.thenBy { it.b[1] })
            .firstOrNull()

    /** 提取答案：取用户消息之后、输入框之前的文本。 */
    fun extractAnswerText(nodes: List<AmooUiNode>, marker: String): String {
        /* 读不到本轮标记就交空（失败关闭）：输入框上方可能还有提示词与旧回答，
         * 拿它们冒充答案比"这一帧没读到"更糟。调用方在收集前会先等标记上屏。 */
        val prompt = findPromptNode(nodes, marker) ?: return ""
        val edit = findEdit(nodes)
        val lower = prompt.b[3]
        val upper = edit?.b?.get(1) ?: Int.MAX_VALUE
        val picked = nodes
            .filter { isAnswerNode(it, prompt, marker, lower, upper) }
            .map { it.b[1] to it.text.trim() }
            .sortedBy { it.first }
        val dedup = ArrayList<String>()
        for ((_, text) in picked) {
            if (dedup.lastOrNull() != text) dedup.add(text)
        }
        return dedup.joinToString("\n").trim()
    }

    /** 去掉标记残留。 */
    fun stripAnswer(text: String, marker: String): String {
        var s = text.trim()
        val idx = s.indexOf(marker)
        if (idx >= 0) {
            val tail = s.substring(idx + marker.length).trim()
            s = tail.ifEmpty { s.substring(0, idx).trim() }
        }
        return s.trim()
    }

    /** 记录正文从什么时候起不再变；时间由调用方给，这一层不读时钟。 */
    fun trackStability(scraped: String, last: String, stableSince: Long, now: Long): Long {
        if (scraped.isEmpty() || scraped != last) return 0L
        if (stableSince != 0L) return stableSince
        return now
    }

    fun isSettled(scraped: String, stableSince: Long, now: Long): Boolean {
        if (scraped.isEmpty() || stableSince == 0L) return false
        return now - stableSince >= SETTLE_MS
    }

    /**
     * 拆弹：把出站正文里「长得像控制标记」的片段改成全角写法（长度不变）。
     * 用户可以把上一轮的回答整段粘回来，正文里带着旧标记；不拆弹会让气泡判定认错消息。
     */
    fun defuse(text: String): String =
        markerShape.replace(text) { hit -> hit.value.map { toWideChar(it) }.joinToString("") }

    /** 这段文本里有没有标记前缀——半角与全角同认。 */
    fun hasMarkerTag(text: String): Boolean = foldToHalfWidth(text).contains(AmooMarkerTag)
}

private fun toWideChar(ch: Char): Char = when {
    ch in 'a'..'z' -> (ch - 'a' + '\uFF41'.code).toChar()
    ch in 'A'..'Z' -> (ch - 'A' + '\uFF21'.code).toChar()
    ch == ':' -> '\uFF1A'
    else -> ch
}

private fun foldToHalfWidth(text: String): String {
    if (text.isEmpty()) return text
    val sb = StringBuilder(text.length)
    for (ch in text) {
        sb.append(
            when (ch) {
                in '\uFF21'..'\uFF3A' -> (ch - '\uFF21' + 'A'.code).toChar()
                in '\uFF41'..'\uFF5A' -> (ch - '\uFF41' + 'a'.code).toChar()
                '\uFF1A' -> ':'
                else -> ch
            }
        )
    }
    return sb.toString()
}

private fun isSendCandidate(n: AmooUiNode, edit: AmooUiNode): Boolean {
    if (!n.click || n.edit) return false
    if (n.text.isNotEmpty() || n.desc.isNotEmpty()) return false
    if (wrapsEditor(n, edit)) return false
    if (n.area > maxOf(24_000, edit.area * 8 / 10)) return false
    val e = edit.b
    return n.b[3] >= e[1] - 10 && n.b[1] <= e[3] + 300 && n.b[2] >= e[0] + 40
}

/** 节点包住了输入框 ⇒ 它是容器，不是发送键。 */
private fun wrapsEditor(n: AmooUiNode, edit: AmooUiNode): Boolean {
    val e = edit.b
    return n.b[0] <= e[0] && n.b[1] <= e[1] && n.b[2] >= e[2] && n.b[3] >= e[3]
}

private fun isAnswerNode(n: AmooUiNode, prompt: AmooUiNode?, marker: String, lower: Int, upper: Int): Boolean {
    if (n.text.isEmpty() || n.edit) return false
    if (n === prompt) return false
    val text = n.text.trim()
    if (text.isEmpty()) return false
    if (PLACEHOLDERS.any { text == it }) return false
    if (WELCOMES.any { text == it }) return false
    if (text.contains(THINKING)) return false
    if (text.contains(marker)) return false
    return n.b[1] >= lower - 2 && n.b[3] <= upper + 2
}
