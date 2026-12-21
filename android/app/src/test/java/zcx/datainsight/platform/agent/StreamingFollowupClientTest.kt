package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 追问流式装饰器的形状测试（批 CT-1-f 前置）。
 *
 * 钉四件事：增量按序交给 sink 且拼接与返回值逐字对得上、**不吞上游回调**、
 * 不支持流式的实现退化成"整段一个 token"（诚实降级，不是假装逐字）、取消与其余成员原样委托。
 */
class StreamingFollowupClientTest {

    /** 真流式的假客户端：按 token 吐字，返回值是拼接后的全文。 */
    private class FakeStreaming(private val tokens: List<String>) : LlmClient, CancellableLlmClient {
        var cancelled = 0
        var chatCalls = 0
        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
            chatCalls += 1
            return ChatResult(tokens.joinToString(""), tokens.size, false)
        }

        override fun streamChat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
            onToken: ((String) -> Unit)?,
        ): ChatResult {
            if (onToken == null) return chat(model, messages, temperature, maxTokens)
            for (t in tokens) onToken(t)
            return ChatResult(tokens.joinToString(""), tokens.size, false)
        }

        override fun cancelActive() {
            cancelled += 1
        }
    }

    /** 只实现 chat 的假客户端：走上游默认 streamChat（整段一次性回调）。 */
    private class FakePlain(private val text: String) : LlmClient {
        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult =
            ChatResult(text, 1, false)
    }

    private val messages = listOf("user" to "ping")

    @Test
    fun `增量按序交给 sink 且拼接与返回值逐字相等`() {
        val fake = FakeStreaming(listOf("门店", "销售", "环比", "上升"))
        val got = ArrayList<String>()
        val client = StreamingFollowupClient(fake) { got.add(it) }
        val result = client.streamChat("m", messages, 0.7, 256, null)
        assertEquals(listOf("门店", "销售", "环比", "上升"), got)
        assertEquals("拼接必须与权威返回值逐字对得上", result.text, got.joinToString(""))
        assertEquals(0, fake.chatCalls)
    }

    @Test
    fun `不吞上游传来的回调`() {
        val fake = FakeStreaming(listOf("a", "b"))
        val upstream = ArrayList<String>()
        val mine = ArrayList<String>()
        val client = StreamingFollowupClient(fake) { mine.add(it) }
        client.streamChat("m", messages, 0.7, 256) { upstream.add(it) }
        assertEquals("上游那个消费方也要拿到增量", listOf("a", "b"), upstream)
        assertEquals(listOf("a", "b"), mine)
    }

    @Test
    fun `不支持流式的实现退化成整段一个 token`() {
        val got = ArrayList<String>()
        val client = StreamingFollowupClient(FakePlain("整段回答")) { got.add(it) }
        val result = client.streamChat("m", messages, 0.7, 256, null)
        assertEquals("诚实降级：一次亮完，不是假装逐字", listOf("整段回答"), got)
        assertEquals("整段回答", result.text)
    }

    @Test
    fun `其余成员与取消原样委托`() {
        val fake = FakeStreaming(listOf("x"))
        val client = StreamingFollowupClient(fake) { }
        assertEquals("x", client.chat("m", messages, 0.7, 256).text)
        assertEquals(1, fake.chatCalls)
        assertFalse("能力探测不许被装饰器改写", client.supportsNativeTools("m"))
        client.cancelActive()
        assertEquals("停止那一键要能掐到真客户端", 1, fake.cancelled)
    }

    @Test
    fun `被包的不是可取消客户端时停止不炸`() {
        val client = StreamingFollowupClient(FakePlain("x")) { }
        client.cancelActive()
        assertTrue("没有可取消能力就什么都不做，不抛", true)
    }
}
