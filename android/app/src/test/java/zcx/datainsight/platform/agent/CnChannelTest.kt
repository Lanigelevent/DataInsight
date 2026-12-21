package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import zcx.datainsight.platform.studio.StudioChatException
import zcx.datainsight.platform.studio.StudioChatPort
import zcx.datainsight.platform.studio.StudioTurnResult

class EgressPolicyTest {
    @Test
    fun `同意关闭且带样本且上游不能抑制则不发`() {
        assertFalse(EgressPolicy.maySend(consentGranted = false, briefHasSampleRows = true, upstreamCanSuppressSamples = false))
    }

    @Test
    fun `同意开着则发`() {
        assertTrue(EgressPolicy.maySend(true, true, false))
    }

    @Test
    fun `brief不带样本则发`() {
        assertTrue(EgressPolicy.maySend(false, false, false))
    }

    @Test
    fun `上游能抑制样本则发`() {
        assertTrue(EgressPolicy.maySend(false, true, true))
    }
}

class StudioLlmClientTest {
    private class FakeChat(
        private val result: StudioTurnResult,
        private val onTurn: ((String) -> Unit)? = null,
    ) : StudioChatPort {
        var model = ""
        var text = ""
        var cancelled = 0
        override fun chatTurn(model: String, text: String, onText: ((String) -> Unit)?): StudioTurnResult {
            this.model = model
            this.text = text
            onTurn?.invoke(text)
            return result
        }
        override fun cancelActive() { cancelled += 1 }
    }

    @Test(expected = LlmTransportException::class)
    fun `登录态失效不调用不悄悄换通道`() {
        val chat = FakeChat(StudioTurnResult("", "", 0, false, false, null, "t"))
        val c = StudioLlmClient(ModelEndpoint("https://studio.stepx.com", "auto", ""), chat, { false })
        c.chat("m", listOf("user" to "hi"), 0.0, 16)
    }

    @Test
    fun `登录态有效走 Studio 回合拿到全文与用量`() {
        val chat = FakeChat(StudioTurnResult("你好", "", 7, true, false, "s", "t"))
        val c = StudioLlmClient(ModelEndpoint("https://studio.stepx.com", "auto", ""), chat, { true })
        val r = c.chat("m", listOf("system" to "be brief", "user" to "hi"), 0.0, 16)
        assertEquals("你好", r.text)
        assertEquals(7, r.totalTokens)
        assertEquals("m", r.model)
        assertEquals("be brief", chat.text.substringAfter("[system]\n").substringBefore("\n\n"))
        assertTrue(chat.text.contains("[user]\nhi"))
    }

    @Test
    fun `流式增量逐片交给 onToken`() {
        val chat = object : StudioChatPort {
            override fun chatTurn(model: String, text: String, onText: ((String) -> Unit)?): StudioTurnResult {
                onText?.invoke("你")
                onText?.invoke("好")
                return StudioTurnResult("你好", "", 7, true, false, null, "t")
            }
            override fun cancelActive() {}
        }
        val tokens = mutableListOf<String>()
        val c = StudioLlmClient(ModelEndpoint("https://studio.stepx.com", "auto", ""), chat, { true })
        val r = c.streamChat("m", listOf("user" to "hi"), 0.0, 16) { tokens += it }
        assertEquals(listOf("你", "好"), tokens)
        assertEquals("你好", r.text)
    }

    @Test
    fun `Studio 回合失败映射成传输异常且不带凭据`() {
        val chat = object : StudioChatPort {
            override fun chatTurn(model: String, text: String, onText: ((String) -> Unit)?): StudioTurnResult =
                throw StudioChatException("Step Studio 登录已过期（HTTP 401），请重新登录")
            override fun cancelActive() {}
        }
        val c = StudioLlmClient(ModelEndpoint("https://studio.stepx.com", "auto", ""), chat, { true })
        try {
            c.chat("m", listOf("user" to "hi"), 0.0, 16)
            fail("应当抛传输异常")
        } catch (e: LlmTransportException) {
            assertTrue(e.message.orEmpty().contains("HTTP 401"))
        }
    }

    @Test
    fun `成功与失败回合都落用量账`() {
        val seen = mutableListOf<Triple<Boolean, Int?, String?>>()
        val collect: (String, Int?, Boolean, String?, Long, Long) -> Unit = { _, tokens, ok, code, _, _ ->
            seen += Triple(ok, tokens, code)
        }
        val okChat = FakeChat(StudioTurnResult("你好", "", 7, true, false, "s", "t"))
        StudioLlmClient(ModelEndpoint("https://studio.stepx.com", "auto", ""), okChat, { true }, collect)
            .chat("m", listOf("user" to "hi"), 0.0, 16)
        val failChat = object : StudioChatPort {
            override fun chatTurn(model: String, text: String, onText: ((String) -> Unit)?): StudioTurnResult =
                throw StudioChatException("Step Studio 登录已过期（HTTP 401）")
            override fun cancelActive() {}
        }
        try {
            StudioLlmClient(ModelEndpoint("https://studio.stepx.com", "auto", ""), failChat, { true }, collect)
                .chat("m", listOf("user" to "hi"), 0.0, 16)
            fail("应当抛传输异常")
        } catch (_: LlmTransportException) {
        }
        assertEquals(
            listOf(Triple(true, 7, null), Triple(false, null, "model_unavailable")),
            seen,
        )
    }

    @Test
    fun `停止透传给 Studio 端口`() {
        val chat = FakeChat(StudioTurnResult("", "", 0, false, false, null, "t"))
        val c = StudioLlmClient(ModelEndpoint("https://studio.stepx.com", "auto", ""), chat, { true })
        c.cancelActive()
        assertEquals(1, chat.cancelled)
    }
}