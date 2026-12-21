package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RedactingLlmClientTest {

    private class FakeClient : LlmClient, CancellableLlmClient {
        var sent: List<Pair<String, String>>? = null
        var canceled = false
        private val reply = ChatResult("ok", 0, false)

        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
            sent = messages
            return reply
        }

        override fun streamChat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
            onToken: ((String) -> Unit)?,
        ): ChatResult {
            sent = messages
            return reply
        }

        override fun cancelActive() {
            canceled = true
        }
    }

    @Test
    fun `发出去的消息已脱敏，命中数交给调用方，取消仍委托内层`() {
        val inner = FakeClient()
        var summary: RedactionSummary? = null
        val client = RedactingLlmClient(inner) { summary = it }

        client.chat("m", listOf("user" to "电话 13812345678"), 0.0, 16)

        assertEquals("电话 [手机号]", inner.sent!!.single().second)
        assertEquals(1, summary!!.hits)
        assertEquals(1, client.lastSummary.hits)
        client.cancelActive()
        assertTrue(inner.canceled)
    }

    @Test
    fun `没有命中时调用方不收到空事件`() {
        val inner = FakeClient()
        var called = false
        val client = RedactingLlmClient(inner) { called = true }
        client.chat("m", listOf("user" to "普通文本 1200"), 0.0, 16)
        assertEquals("普通文本 1200", inner.sent!!.single().second)
        assertTrue(!called)
    }
}