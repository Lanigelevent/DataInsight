package zcx.datainsight.platform.agent

import com.stragent.core.ai.ChatTurn
import org.json.JSONObject

/** 压缩结果：turns 是交给 agent 的历史；summarized 是被折进摘要的旧轮数（0 = 没压）。 */
data class CompressedHistory(val turns: List<ChatTurn>, val summarized: Int)

/**
 * 追问历史分级压缩（A7 / P2.4）：近 [RECENT_TURNS] 轮问答全文，更早的折成「已做/结论/待办」一段。
 *
 * 三条口径：
 *  1. **确定性**：不调模型；摘要只取首行与关键词行，同一份历史每次压出同一串字。
 *  2. **不伪造**：待办只从原文里含「待办/下一步/建议/需要/行动」的行取；没有就写「无」。
 *  3. **可回滚**：把 [recent] 调到大于历史轮数即等价全量；摘要上限是带判据的常量，不是随手数。
 */
object FollowupHistory {
    const val RECENT_TURNS = 6
    const val MAX_SUMMARY_CHARS = 2000
    private const val LINE_LIMIT = 120
    private const val KEY_LIMIT = 4
    private val TODO_WORDS = listOf("待办", "下一步", "建议", "需要", "行动")

    fun compress(
        turns: List<ChatTurn>,
        recent: Int = RECENT_TURNS,
        maxSummaryChars: Int = MAX_SUMMARY_CHARS,
    ): CompressedHistory {
        if (turns.isEmpty()) return CompressedHistory(emptyList(), 0)
        if (recent <= 0) return CompressedHistory(listOf(ChatTurn("system", summaryOf(turns, maxSummaryChars))), turns.size)
        val keep = recent * 2
        if (turns.size <= keep) return CompressedHistory(turns, 0)
        val older = turns.dropLast(keep)
        val recentTurns = turns.takeLast(keep)
        return CompressedHistory(listOf(ChatTurn("system", summaryOf(older, maxSummaryChars))) + recentTurns, older.size)
    }

    /** 会话文件的 messages → 可交给 agent 的历史；system 与空正文跳过。 */
    fun ofSessionMessages(session: JSONObject?): List<ChatTurn> {
        val messages = session?.optJSONArray("messages") ?: return emptyList()
        val out = ArrayList<ChatTurn>()
        for (i in 0 until messages.length()) {
            val message = messages.optJSONObject(i) ?: continue
            val role = message.optString("role", "")
            val content = message.optString("content", "")
            if ((role == "user" || role == "assistant") && content.isNotBlank()) out.add(ChatTurn(role, content))
        }
        return out
    }

    private fun summaryOf(turns: List<ChatTurn>, limit: Int): String {
        val done = turns.filter { it.role == "user" }.map { firstLine(it.content) }.distinct().take(6)
        val conclusions = turns.filter { it.role == "assistant" }.map { firstLine(it.content) }.distinct().take(6)
        val todo = turns.filter { it.role == "assistant" }.flatMap { keyLines(it.content) }.distinct().take(KEY_LIMIT)
        val text = buildString {
            append("更早的追问摘要（确定性压缩，不经模型）：\n")
            append("已做：").append(done.ifEmpty { listOf("无") }.joinToString("；")).append('\n')
            append("结论：").append(conclusions.ifEmpty { listOf("无") }.joinToString("；")).append('\n')
            append("待办：").append(todo.ifEmpty { listOf("无明确待办") }.joinToString("；"))
        }
        return text.take(limit)
    }

    private fun firstLine(text: String): String =
        text.lineSequence().map { it.trim() }.firstOrNull { it.isNotBlank() }.orEmpty().take(LINE_LIMIT)

    private fun keyLines(text: String): List<String> =
        text.lineSequence().map { it.trim() }.filter { line -> line.isNotBlank() && TODO_WORDS.any { it in line } }
            .map { it.take(LINE_LIMIT) }.toList()
}
