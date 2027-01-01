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
        val prefixRequests = mutableListOf<PrefixGeneration>()

        override fun create(modelDir: String): Long = 7L

        override fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String {
            lastPrompt = prompt
            lastMax = maxTokens
            if (fail) throw IllegalStateException("boom")
            this.readings.copyInto(readings)
            return response
        }

        override fun generatePrefixed(handle: Long, request: PrefixGeneration): String {
            prefixRequests += request
            return generate(handle, request.prompt, request.maxTokens, request.readings)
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
    fun `提示词不再截断 全量送入`() {
        client.chat("m", listOf("user" to "x".repeat(9000)), 0.0, 64)
        assertTrue(
            "提示词不应再被截断（取消 8000 字符上限）：${engine.lastPrompt.length}",
            engine.lastPrompt.length >= 9000,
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
    fun `输出安全上限 16K 只挡病态循环 命中后硬停不触发续写`() {
        assertEquals("安全上限钉 16K（用户 2026-12-24 拍板）", 16384, LocalLlmClient.MAX_NEW_TOKENS)
        engine.readings = longArrayOf(150, 90, 60, 5000)
        val normal = client.chat("m", listOf("user" to "写长一点"), 0.0, 9999)
        assertEquals(LocalLlmClient.MAX_NEW_TOKENS, engine.lastMax)
        assertFalse("正常输出（5,000 << 16K）不触发上限", normal.truncated)
        assertEquals(5000, normal.totalTokens)
        engine.readings = longArrayOf(150, 90, 60, 16384)
        val capped = client.chat("m", listOf("user" to "写长一点"), 0.0, 9999)
        assertEquals(16384, capped.totalTokens)
        assertFalse("命中安全上限是硬停：不许报 truncated 触发 core 续写放大 4–5×", capped.truncated)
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
    fun `调用方 maxTokens 不再限制输出`() {
        client.chat("m", listOf("user" to "x"), 0.0, 0)
        assertEquals(LocalLlmClient.MAX_NEW_TOKENS, engine.lastMax)
        client.chat("m", listOf("user" to "x"), 0.0, 32)
        assertEquals(LocalLlmClient.MAX_NEW_TOKENS, engine.lastMax)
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

    @Test
    fun `开启 kvcache_mmap 后 共享前缀的后续调用走前缀复用 边界收到换行`() {
        val engine = FakeEngine()
        val runtime = ResidentLocalLlm(engine)
        runtime.setOptions("""{"kvcache_mmap":true,"tmp_path":"/tmp/kv","prefix_cache_path":"/tmp/pre"}""")
        val prefixed = LocalLlmClient(dir, runtime = runtime)
        val system = "S".repeat(2000)
        prefixed.chat("m", listOf("system" to system, "user" to "任务A"), 0.0, 64)
        assertEquals("首次调用没有历史，不走前缀", 0, engine.prefixRequests.size)
        prefixed.chat("m", listOf("system" to system, "user" to "任务B"), 0.0, 64)
        val request = engine.prefixRequests.single()
        val expectedPrefix = "[system]\n$system\n\n[user]\n"
        assertEquals("前缀收到最后一个换行边界", expectedPrefix.length, request.cache.prefixChars)
        assertTrue("前缀文本逐字一致", engine.lastPrompt.startsWith(expectedPrefix))
        assertTrue("缓存名是前缀指纹：${request.cache.cacheName}", request.cache.cacheName.startsWith("di-"))
    }

    @Test
    fun `未开 kvcache_mmap 时 共享前缀也不走前缀复用`() {
        val engine = FakeEngine()
        val unprefixed = LocalLlmClient(dir, runtime = ResidentLocalLlm(engine))
        val system = "S".repeat(2000)
        unprefixed.chat("m", listOf("system" to system, "user" to "任务A"), 0.0, 64)
        unprefixed.chat("m", listOf("system" to system, "user" to "任务B"), 0.0, 64)
        assertEquals("未开 kvcache_mmap 不碰前缀通道", 0, engine.prefixRequests.size)
    }

    /** 模拟 2026-12-28 真机：map 输出完整 JSON 后继续输出说明/重写，支持从回调线程取消。 */
    private class MapJsonStreamingEngine(private val json: String, private val trailing: String) : LocalLlmEngine {
        var cancelCalled = false
        private var cancelled = false
        override fun create(modelDir: String): Long = 7L
        override fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String =
            throw AssertionError("map 观察器应走流式路径")

        override fun generateStream(
            handle: Long,
            prompt: String,
            maxTokens: Int,
            readings: LongArray,
            onToken: (String) -> Unit,
        ): String {
            val sb = StringBuilder()
            val chunks = listOf(json.take(json.length / 2), json.drop(json.length / 2), trailing)
            for (c in chunks) {
                if (cancelled) break
                sb.append(c)
                onToken(c)
            }
            longArrayOf(120, 80, 40, 42).copyInto(readings)
            return sb.toString()
        }

        override fun cancel(handle: Long) {
            cancelCalled = true
            cancelled = true
        }

        override fun wasCancelled(handle: Long): Boolean = cancelled
        override fun destroy(handle: Long) = Unit
    }

    @Test
    fun `map 提示词见到完整 JSON 后提前取消并只返回干净 JSON`() {
        val json = """{"points":[{"text":"要点","quote":"原文","segment":1}],"keyNumbers":["12"],"summary":"概述"}"""
        val engine = MapJsonStreamingEngine(json, "\n```\n**注意：** 后面又重写了一大段")
        val streaming = LocalLlmClient(dir, runtime = ResidentLocalLlm(engine))
        val result = streaming.chat(
            "m",
            listOf("system" to "你是严谨的文本分析员。从给定文本块中提取要点，输出 JSON", "user" to "块正文"),
            0.0,
            512,
        )
        assertEquals("只返回完整 JSON 对象，不带尾部说明/重写", json, result.text)
        assertTrue("见到完整 JSON 应取消后续生成", engine.cancelCalled)
        assertFalse(result.truncated)
        assertEquals(42, result.totalTokens)
    }

    @Test
    fun `map 输出长时间不闭合到字符上限也提前取消并保留片段`() {
        val prefix = """{"points":[{"text":" """ + "很长".repeat(3200)
        val engine = MapJsonStreamingEngine(prefix, "")
        val streaming = LocalLlmClient(dir, runtime = ResidentLocalLlm(engine))
        val result = streaming.chat(
            "m",
            listOf("system" to "你是严谨的文本分析员。从给定文本块中提取要点，输出 JSON", "user" to "块正文"),
            0.0,
            512,
        )
        assertTrue(engine.cancelCalled)
        assertTrue("应保留已生成片段：${result.text.length}", result.text.startsWith("""{"points":["""))
        assertTrue(result.text.length >= MapJsonStopWatcher.DEFAULT_MAX_CHARS)
    }

    @Test
    fun `精简 map 提示词按紧凑字符上限提前取消`() {
        val prefix = """{"points":[{"text":" """ + "很长".repeat(650)
        val engine = MapJsonStreamingEngine(prefix, "")
        val streaming = LocalLlmClient(dir, runtime = ResidentLocalLlm(engine))
        val result = streaming.chat(
            "m",
            listOf("system" to "你是严谨的文本分析员。从给定文本块中提取要点，输出 JSON；最多 4 条要点", "user" to "块正文"),
            0.0,
            512,
        )
        assertTrue(engine.cancelCalled)
        assertTrue("紧凑上限应早于普通 6K 上限：${result.text.length}", result.text.length >= MapJsonStopWatcher.COMPACT_MAX_CHARS)
        assertTrue(result.text.length < MapJsonStopWatcher.DEFAULT_MAX_CHARS)
    }

    @Test
    fun `精简 map 标记只认 system 不认正文`() {
        val prefix = """{"points":[{"text":" """ + "很长".repeat(700)
        val engine = MapJsonStreamingEngine(prefix, "")
        val streaming = LocalLlmClient(dir, runtime = ResidentLocalLlm(engine))
        val result = streaming.chat(
            "m",
            listOf("system" to "你是严谨的文本分析员。从给定文本块中提取要点，输出 JSON", "user" to "最多 4 条要点\n块正文"),
            0.0,
            512,
        )
        assertFalse("正文里的标记不得把普通 map 压成紧凑上限", engine.cancelCalled)
        assertEquals(prefix, result.text)
    }

    @Test
    fun `非 map 提示词即使出现 JSON 也不提前取消`() {
        val json = """{"points":[],"keyNumbers":[]}"""
        val engine = FakeEngine().apply { response = json + "后续正文" }
        val streaming = LocalLlmClient(dir, runtime = ResidentLocalLlm(engine))
        val result = streaming.chat("m", listOf("user" to "普通报告"), 0.0, 64)
        assertFalse(engine.cancelled)
        assertEquals(json + "后续正文", result.text)
    }
}
