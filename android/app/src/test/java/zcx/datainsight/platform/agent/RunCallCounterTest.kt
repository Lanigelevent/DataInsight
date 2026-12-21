package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T-MODEL-HEADER-SCOPE-2：进程内调用计数（两本账里的"入口账"）。钉住：
 * ① chat/streamChat 各按调用次数累加；② 失败也算"发起过"；③ streamChat 默认实现不双计；
 * ④ reset 清零；⑤ 取消能力透传到内层（停止键不因包了一层而失效）。
 */
class RunCallCounterTest {

    private class SpyLlm(private val fail: Boolean = false) : LlmClient, CancellableLlmClient {
        var calls = 0
        var canceled = false

        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
            calls += 1
            if (fail) throw IllegalStateException("boom")
            return ChatResult("ok", 1)
        }

        override fun streamChat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
            onToken: ((String) -> Unit)?,
        ): ChatResult {
            calls += 1
            return ChatResult("ok", 1)
        }

        override fun cancelActive() {
            canceled = true
        }
    }

    /** 只实现 chat 的内层：用来验证 streamChat 默认实现不产生双计。 */
    private class ChatOnlyLlm : LlmClient {
        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult =
            ChatResult("ok", 1)
    }

    @Test
    fun `chat 与 streamChat 各按次数累加`() {
        RunCallCounter.reset()
        val spy = SpyLlm()
        val client = CountingLlmClient(spy)
        client.chat("m", emptyList(), 0.0, 8)
        client.chat("m", emptyList(), 0.0, 8)
        client.streamChat("m", emptyList(), 0.0, 8, null)
        assertEquals(3, RunCallCounter.count())
        assertEquals(3, spy.calls)
    }

    @Test
    fun `失败也算发起过`() {
        RunCallCounter.reset()
        val client = CountingLlmClient(SpyLlm(fail = true))
        try {
            client.chat("m", emptyList(), 0.0, 8)
        } catch (_: IllegalStateException) {
        }
        assertEquals(1, RunCallCounter.count())
    }

    @Test
    fun `streamChat 默认实现不双计`() {
        RunCallCounter.reset()
        CountingLlmClient(ChatOnlyLlm()).streamChat("m", emptyList(), 0.0, 8, null)
        assertEquals(1, RunCallCounter.count())
    }

    @Test
    fun `reset 清零且取消透传`() {
        RunCallCounter.reset()
        val spy = SpyLlm()
        val client = CountingLlmClient(spy)
        client.chat("m", emptyList(), 0.0, 8)
        client.cancelActive()
        assertTrue("取消必须透传到内层（停止键不因包一层而失效）", spy.canceled)
        RunCallCounter.reset()
        assertEquals(0, RunCallCounter.count())
    }
}
