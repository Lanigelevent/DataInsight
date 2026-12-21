package zcx.datainsight.platform.agent

import com.stragent.core.ai.ChatTurn
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FollowupHistoryTest {

    private fun history(pairs: Int): List<ChatTurn> = (1..pairs).flatMap { i ->
        listOf(
            ChatTurn("user", "问题$i\n请保留这一行"),
            ChatTurn("assistant", "结论$i\n建议：下一步 $i"),
        )
    }

    @Test
    fun `近两轮全文，更早的折成已做结论待办`() {
        val turns = history(8)
        val compressed = FollowupHistory.compress(turns, recent = 2)
        assertEquals(12, compressed.summarized)
        assertEquals(1 + 4, compressed.turns.size)
        val summary = compressed.turns.first()
        assertEquals("system", summary.role)
        assertTrue(summary.content.contains("已做："))
        assertTrue(summary.content.contains("结论："))
        assertTrue(summary.content.contains("待办："))
        assertTrue(summary.content.contains("问题1"))
        assertEquals(turns.takeLast(4), compressed.turns.drop(1))
    }

    @Test
    fun `短历史不压也不动顺序`() {
        val turns = history(2)
        val compressed = FollowupHistory.compress(turns, recent = 6)
        assertEquals(0, compressed.summarized)
        assertEquals(turns, compressed.turns)
    }

    @Test
    fun `会话消息读回只收 user 与 assistant 的非空正文`() {
        val messages = JSONArray()
            .put(JSONObject().put("role", "user").put("content", "q"))
            .put(JSONObject().put("role", "assistant").put("content", "a"))
            .put(JSONObject().put("role", "system").put("content", "s"))
            .put(JSONObject().put("role", "user").put("content", "  "))
        val session = JSONObject().put("messages", messages)
        assertEquals(listOf(ChatTurn("user", "q"), ChatTurn("assistant", "a")), FollowupHistory.ofSessionMessages(session))
    }
}