package zcx.datainsight.platform.agent

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.io.path.createTempDirectory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 5.2 常驻句柄：模型只加载一次、释放有销毁、失败不换句柄、换目录先销毁旧句柄。
 *
 * 用假引擎顶替 libdilocal（JVM 测试不加载原生库）；真机读数（TTFT/tok/s）归设备轮。
 */
class ResidentLocalLlmTest {
    private class FakeEngine : LocalLlmEngine {
        var creates = 0
        var destroys = 0
        var generates = 0
        var lastPrompt = ""
        var lastMax = 0
        var failGenerate = false
        var cancelCalls = 0
        var resetCancelCalls = 0
        var cancelled = false
        var readings = longArrayOf(120, 80, 40, 3)
        val handles = mutableListOf<Long>()
        var prefixCalls = 0
        var lastPrefix: PrefixCacheSpec? = null

        override fun create(modelDir: String): Long {
            creates += 1
            return 10L + creates
        }

        override fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String {
            generates += 1
            lastPrompt = prompt
            lastMax = maxTokens
            handles += handle
            if (failGenerate) throw IllegalStateException("boom")
            this.readings.copyInto(readings)
            return "ok-${this.readings[3]}"
        }

        override fun generatePrefixed(handle: Long, request: PrefixGeneration): String {
            prefixCalls += 1
            lastPrefix = request.cache
            return generate(handle, request.prompt, request.maxTokens, request.readings)
        }

        override fun cancel(handle: Long) {
            cancelCalls += 1
            cancelled = true
        }

        override fun resetCancel(handle: Long) {
            resetCancelCalls += 1
            cancelled = false
        }

        override fun wasCancelled(handle: Long): Boolean = cancelled

        override fun destroy(handle: Long) {
            destroys += 1
        }
    }

    private val dir = createTempDirectory("resident").toFile()

    @Test
    fun `模型只加载一次 两次生成复用同一句柄`() {
        val engine = FakeEngine()
        val runtime = ResidentLocalLlm(engine)
        val first = runtime.generate(dir, "a", 8)
        val second = runtime.generate(dir, "b", 8)
        assertEquals(1, engine.creates)
        assertEquals(2, engine.generates)
        assertEquals(0, engine.destroys)
        assertTrue(runtime.loaded())
        assertEquals("ok-3", first.text)
        assertEquals("第二次生成换了句柄：又吃一份 1.9GB 权重", 1, engine.handles.distinct().size)
        assertEquals(3, second.readings.tokens)
    }

    @Test
    fun `释放后销毁句柄 下次生成重新加载`() {
        val engine = FakeEngine()
        val runtime = ResidentLocalLlm(engine)
        runtime.generate(dir, "a", 8)
        assertTrue(runtime.release())
        assertEquals(1, engine.destroys)
        assertFalse(runtime.loaded())
        assertFalse("没加载过时释放不冒充销毁过", runtime.release())
        runtime.generate(dir, "b", 8)
        assertEquals(2, engine.creates)
    }

    @Test
    fun `生成失败不换句柄 下一次照常复用`() {
        val engine = FakeEngine()
        val runtime = ResidentLocalLlm(engine)
        runtime.generate(dir, "a", 8)
        engine.failGenerate = true
        assertThrows(LlmTransportException::class.java) { runtime.generate(dir, "b", 8) }
        engine.failGenerate = false
        runtime.generate(dir, "c", 8)
        assertEquals("一次生成失败不该让已加载的权重作废重来", 1, engine.creates)
        assertEquals(0, engine.destroys)
        assertTrue(runtime.loaded())
    }

    @Test
    fun `换模型目录先销毁旧句柄`() {
        val engine = FakeEngine()
        val runtime = ResidentLocalLlm(engine)
        val other = createTempDirectory("resident-other").toFile()
        runtime.generate(dir, "a", 8)
        runtime.generate(other, "b", 8)
        assertEquals("换目录必须先销毁旧句柄，不把两份权重同时留着", 1, engine.destroys)
        assertEquals(2, engine.creates)
    }

    @Test
    fun `加载失败当场抛运输异常 不缓存失败句柄`() {
        val engine = object : LocalLlmEngine {
            var creates = 0
            override fun create(modelDir: String): Long {
                creates += 1
                return 0L
            }
            override fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String = "never"
            override fun destroy(handle: Long) = Unit
        }
        val runtime = ResidentLocalLlm(engine)
        assertThrows(LlmTransportException::class.java) { runtime.generate(dir, "a", 8) }
        assertFalse(runtime.loaded())
        assertThrows(LlmTransportException::class.java) { runtime.generate(dir, "b", 8) }
        assertEquals("加载失败不许缓存成已加载：下一次仍要真试一次", 2, engine.creates)
    }

    @Test
    fun `换运行时选项会重建句柄 同选项不重建`() {
        val engine = FakeEngine()
        val runtime = ResidentLocalLlm(engine)
        runtime.setOptions("""{"use_mmap":true}""")
        runtime.generate(dir, "a", 8)
        assertEquals(1, engine.creates)
        /* 同一份选项再设一次：不动句柄（否则每次取客户端都白吃一次 1.1GB 加载）。 */
        runtime.setOptions("""{"use_mmap":true}""")
        runtime.generate(dir, "b", 8)
        assertEquals(1, engine.creates)
        assertEquals(0, engine.destroys)
        /* 换选项：MNN 只在 load 之前读这些键 ⇒ 必须销毁旧句柄、按新选项重建。 */
        runtime.setOptions("""{"use_mmap":true,"thread_num":6}""")
        runtime.generate(dir, "c", 8)
        assertEquals("换选项没重建句柄：新配置根本不会生效", 2, engine.creates)
        assertEquals("旧句柄没销毁：两份权重同时驻留", 1, engine.destroys)
    }

    @Test
    fun `带前缀参数的生成走前缀通道 选项现读 kvcache_mmap`() {
        val engine = FakeEngine()
        val runtime = ResidentLocalLlm(engine)
        assertFalse("空选项不带前缀缓存", runtime.prefixCacheEnabled)
        runtime.setOptions("""{"kvcache_mmap":true,"tmp_path":"/tmp/kv","prefix_cache_path":"/tmp/pre"}""")
        assertTrue("开了 kvcache_mmap 才允许走 token 级前缀缓存", runtime.prefixCacheEnabled)
        val result = runtime.generate(dir, "完整的提示词", 8, null, PrefixCacheSpec("di-test", 12))
        assertEquals("ok-3", result.text)
        assertEquals(1, engine.prefixCalls)
        assertEquals("di-test", engine.lastPrefix?.cacheName)
        assertEquals(12, engine.lastPrefix?.prefixChars)
        runtime.setOptions("""{"kvcache_mmap":false}""")
        assertFalse("关了就不再走前缀通道", runtime.prefixCacheEnabled)
    }

    @Test
    fun `停止在途生成 返回取消标记 下一次仍复用句柄`() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val engine = object : LocalLlmEngine {
            var creates = 0
            var cancels = 0
            var resets = 0
            var nativeCancelled = false

            override fun create(modelDir: String): Long { creates += 1; return 21L }
            override fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String {
                started.countDown()
                check(release.await(5, TimeUnit.SECONDS))
                longArrayOf(120, 80, 40, 3).copyInto(readings)
                return "部分文本"
            }
            override fun cancel(handle: Long) { cancels += 1; nativeCancelled = true }
            override fun resetCancel(handle: Long) { resets += 1; nativeCancelled = false }
            override fun wasCancelled(handle: Long): Boolean = nativeCancelled
            override fun destroy(handle: Long) = Unit
        }
        val runtime = ResidentLocalLlm(engine)
        val result = java.util.concurrent.atomic.AtomicReference<LocalGenResult>()
        val worker = Thread { result.set(runtime.generate(dir, "a", 8)) }
        worker.start()
        assertTrue("生成没有进入在途状态", started.await(5, TimeUnit.SECONDS))
        runtime.cancelActive()
        release.countDown()
        worker.join(5000)
        assertFalse("取消后生成线程仍卡住", worker.isAlive)
        assertTrue(result.get().cancelled)
        assertEquals(1, engine.cancels)
        val next = runtime.generate(dir, "b", 8)
        assertFalse(next.cancelled)
        assertEquals("取消不应销毁权重句柄", 1, engine.creates)
        assertEquals(2, engine.resets)
    }

    @Test
    fun `生成超时 请求取消并停用 释放后重建句柄`() {
        val started = CountDownLatch(1)
        val never = CountDownLatch(1)
        val engine = object : LocalLlmEngine {
            var creates = 0
            var generates = 0
            var cancels = 0
            override fun create(modelDir: String): Long { creates += 1; return 30L + creates }
            override fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String {
                generates += 1
                started.countDown()
                never.await()
                return "late"
            }
            override fun cancel(handle: Long) { cancels += 1 }
            override fun destroy(handle: Long) = Unit
        }
        val runtime = ResidentLocalLlm(engine, generationTimeoutMs = 200)
        val timeout = assertThrows(LlmTransportException::class.java) { runtime.generate(dir, "a", 8) }
        assertTrue("超时异常应说明停用：${timeout.message}", timeout.message!!.contains("超时"))
        assertTrue("原生生成应已进入在途状态", started.await(2, TimeUnit.SECONDS))
        assertEquals("超时后必须请求取消", 1, engine.cancels)
        val poisoned = assertThrows(LlmTransportException::class.java) { runtime.generate(dir, "b", 8) }
        assertTrue("停用后应快速失败：${poisoned.message}", poisoned.message!!.contains("已停用"))
        assertEquals("停用后不许再进引擎", 1, engine.generates)
        assertTrue("停用状态下释放要如实返回曾持有句柄", runtime.release())
        never.countDown()
        runtime.generate(dir, "c", 8)
        assertEquals("释放后应重建新句柄", 2, engine.creates)
    }

    @Test
    fun `读数不折零 缺格留空`() {
        val missing = LocalGenReadings.of(longArrayOf(-1, -1, -1, -1))
        assertNull(missing.ttftMs)
        assertNull(missing.prefillMs)
        assertNull(missing.decodeMs)
        assertEquals(0, missing.tokens)
        val partial = LocalGenReadings.of(longArrayOf(120, -1, 40, 7))
        assertEquals(120L, partial.ttftMs)
        assertNull("prefill 读不到不许写成 0ms", partial.prefillMs)
        assertEquals(40L, partial.decodeMs)
        assertEquals(7, partial.tokens)
        assertTrue("读数数组缺格按读不到处理", LocalGenReadings.of(longArrayOf()).ttftMs == null)
    }
}