package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** I-2（2026-12-29）：除本机外通道（含 AMOO）都过同源脱敏层——同意预览 == 实际发送。 */
class EgressContentRedactionTest {
    @Test
    fun `本机不包，其余三条通道都要包`() {
        assertFalse(EgressPolicy.needsContentRedaction(Channel.LOCAL))
        assertTrue(EgressPolicy.needsContentRedaction(Channel.OPENAI))
        assertTrue(EgressPolicy.needsContentRedaction(Channel.STUDIO))
        assertTrue(EgressPolicy.needsContentRedaction(Channel.AMOO))
    }

    @Test
    fun `AMOO 外层脱敏后写出去的内容与同意预览同源`() {
        var sent = ""
        val inner = object : LlmClient {
            override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
                sent = messages.last().second
                return ChatResult("ok", 0, false)
            }

            override fun streamChat(
                model: String,
                messages: List<Pair<String, String>>,
                temperature: Double,
                maxTokens: Int,
                onToken: ((String) -> Unit)?,
            ): ChatResult = chat(model, messages, temperature, maxTokens)
        }
        val previewText = "联系人 13812345678 邮箱 a@b.com 卡号 4111111111111111"
        val client = RedactingLlmClient(inner)
        client.chat("amoo", listOf("user" to previewText), 0.0, 16)
        val masked = EgressRedaction.redact(previewText).first
        assertEquals(masked, sent)
        assertFalse(sent.contains("13812345678"))
    }
}
