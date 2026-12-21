package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 推理模型：content=null + finish_reason=length 视为空且截断（客户端放大预算重试）。 */
class OpenAiWireReasoningTest {
    @Test
    fun `length 且 content 为 null 视为空且截断`() {
        val reply = OpenAiWire.reply(
            """{"choices":[{"message":{"content":null,"reasoning_content":"think"},"finish_reason":"length"}]}""",
        )
        assertEquals("", reply.text)
        assertTrue(reply.truncated)
    }

    @Test(expected = LlmTransportException::class)
    fun `content 缺失且非 length 仍判坏回执`() {
        OpenAiWire.reply("""{"choices":[{"message":{"content":null},"finish_reason":"stop"}]}""")
    }
}
