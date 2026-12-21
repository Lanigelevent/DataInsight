package zcx.datainsight.platform.agent

import com.stragent.core.ai.GenerationCancelled
import kotlin.io.path.createTempDirectory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 5.2 本机客户端：提示词切片口径、首 token/产出 token 进用量回调、失败也落账。
 *
 * 生成本体由假引擎顶替；真机 TTFT/tok/s 读数归设备轮。
 */
class LocalLlmClientTest {
    private data class Usage(
        val model: String,
        val tokens: Int?,
        val ok: Boolean,
        val code: String?,
        val ttft: Long?,
    )

    private class FakeEngine : LocalLlmEngine {
        var lastPrompt = ""
        var lastMax = 0
        var fail = false
        var cancelled = false
        var response = "本机答复"
        var readings = longArrayOf(120, 80, 40, 3)

        override fun create(modelDir: String): Long = 7L

        override fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String {
            lastPrompt = prompt
            lastMax = maxTokens
            if (fail) throw IllegalStateException("boom")
            this.readings.copyInto(readings)
            return response
        }

        override fun wasCancelled(handle: Long): Boolean = cancelled

        override fun destroy(handle: Long) = Unit
    }

    private val dir = createTempDirectory("client").toFile()
    private val engine = FakeEngine()
    private val usage = mutableListOf<Usage>()
    private val client = LocalLlmClient(
        modelDir = dir,
        runtime = ResidentLocalLlm(engine),
        onUsage = { model, tokens, ok, code, _, _, ttft -> usage += Usage(model, tokens, ok, code, ttft) },
    )

    @Test
    fun `提示词超长截到 8000 字符`() {
        client.chat("m", listOf("user" to "x".repeat(9000)), 0.0, 64)
        assertTrue(
            "提示词超长必须按预算截断：${engine.lastPrompt.length}",
            engine.lastPrompt.length <= LocalLlmClient.MAX_PROMPT_CHARS,
        )
        assertTrue(
            "截断不能把提示词削到保不住内容：${engine.lastPrompt.length}",
            engine.lastPrompt.length > LocalLlmClient.MAX_PROMPT_CHARS - 64,
        )
    }

    @Test
    fun `用量回调带首 token 与产出 token`() {
        val result = client.chat("m", listOf("user" to "统计一下"), 0.0, 64)
        assertEquals("本机答复", result.text)
        assertEquals(3, result.totalTokens)
        assertFalse(result.truncated)
        assertEquals("qwen3-1.7b", result.model)
        assertEquals(1, usage.size)
        assertEquals(3, usage[0].tokens)
        assertTrue(usage[0].ok)
        assertNull(usage[0].code)
        assertEquals("首 token 读数没进用量回调（dev 口径下等于没测）", 120L, usage[0].ttft)
    }

    @Test
    fun `产出顶到新词上限如实说截断`() {
        engine.readings = longArrayOf(150, 90, 60, LocalLlmClient.MAX_NEW_TOKENS.toLong())
        val result = client.chat("m", listOf("user" to "写长一点"), 0.0, 9999)
        assertEquals(LocalLlmClient.MAX_NEW_TOKENS, engine.lastMax)
        assertTrue(result.truncated)
        assertEquals(LocalLlmClient.MAX_NEW_TOKENS, result.totalTokens)
    }

    @Test
    fun `生成失败落失败账且抛出运输异常`() {
        engine.fail = true
        assertThrows(LlmTransportException::class.java) { client.chat("m", listOf("user" to "x"), 0.0, 8) }
        assertEquals(1, usage.size)
        assertFalse(usage[0].ok)
        assertEquals("local_error", usage[0].code)
        assertNull("失败时 token 数留空，不折成 0", usage[0].tokens)
        assertNull("失败时首 token 留空，不折成 0", usage[0].ttft)
    }

    @Test
    fun `本机取消交回取消异常并落取消账 不冒充成功`() {
        engine.cancelled = true
        assertThrows(GenerationCancelled::class.java) { client.chat("m", listOf("user" to "x"), 0.0, 8) }
        assertEquals(1, usage.size)
        assertFalse(usage[0].ok)
        assertEquals("local_cancelled", usage[0].code)
    }

    @Test
    fun `长提示词保留用户任务 不被整段截掉`() {
        client.chat("m", listOf("system" to "S".repeat(9000), "user" to "任务与数据"), 0.0, 16)
        assertTrue(
            "提示词超预算时必须仍保留最新 user 任务（旧写法整段截断会把 user 整条切掉）",
            engine.lastPrompt.contains("任务与数据"),
        )
        assertTrue(engine.lastPrompt.length <= LocalLlmClient.MAX_PROMPT_CHARS)
    }

    @Test
    fun `新词上限按夹取区间传给引擎`() {
        client.chat("m", listOf("user" to "x"), 0.0, 0)
        assertEquals(1, engine.lastMax)
        client.chat("m", listOf("user" to "x"), 0.0, 32)
        assertEquals(32, engine.lastMax)
    }

    /** 会真的逐段回调的引擎；整段仍是最终返回值。 */
    private class StreamingEngine : LocalLlmEngine {
        val chunks = listOf("第一段", "第二段", "第三段")

        override fun create(modelDir: String): Long = 7L

        override fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String =
            throw AssertionError("流式调用不该退回整段 generate")

        override fun generateStream(
            handle: Long,
            prompt: String,
            maxTokens: Int,
            readings: LongArray,
            onToken: (String) -> Unit,
        ): String {
            val sb = StringBuilder()
            for (c in chunks) {
                sb.append(c)
                onToken(c)
            }
            longArrayOf(120, 80, 40, 3).copyInto(readings)
            return sb.toString()
        }

        override fun destroy(handle: Long) = Unit
    }

    @Test
    fun `流式追问逐段转发 整段仍是权威`() {
        val streaming = LocalLlmClient(dir, runtime = ResidentLocalLlm(StreamingEngine()))
        val got = mutableListOf<String>()
        val result = streaming.streamChat("m", listOf("user" to "问"), 0.0, 32) { got += it }
        assertEquals("增量没有逐段交出去：界面只能一次亮完", listOf("第一段", "第二段", "第三段"), got)
        assertEquals("第一段第二段第三段", result.text)
    }

    @Test
    fun `引擎不支持增量时整段当一个增量`() {
        val got = mutableListOf<String>()
        val result = client.streamChat("m", listOf("user" to "问"), 0.0, 32) { got += it }
        assertEquals(1, got.size)
        assertEquals("本机答复", got[0])
        assertEquals("本机答复", result.text)
    }
}