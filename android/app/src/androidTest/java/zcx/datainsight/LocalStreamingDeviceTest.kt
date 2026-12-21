package zcx.datainsight

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import zcx.datainsight.platform.agent.LocalTokenSink
import zcx.datainsight.platform.agent.NativeLocalLlm

/**
 * 5.3 流式 JNI 的设备侧证据：直接调 `nativeGenerateStream`，不经过动作门禁与聊天 UI。
 *
 * 为什么单独一条：JVM 单测只能证明 Kotlin 侧的转发；Compose 测试只能证明界面会渲染。
 * 「JNI 真能按段回调到 Java 侧」这件事只有在设备上跑真 `libdilocal.so` 才算数——
 * 方法名对不上时 `mOnToken` 会是 null，整条链会**静默**退回"一次亮完"，任何上层测试都抓不到。
 */
@RunWith(AndroidJUnit4::class)
class LocalStreamingDeviceTest {

    @Test
    fun nativeGenerateStream_按段回调且整段与返回文本一致() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val dir = File(ctx.filesDir, "models/qwen3-1.7b")
        assumeTrue("本机没有已下载的模型，跳过（不冒充通过）", File(dir, "config.json").isFile)

        val handle = NativeLocalLlm.nativeCreate(dir.absolutePath, """{"thread_num":4}""")
        check(handle != 0L) { "模型加载失败：拿不到句柄" }
        try {
            val chunks = mutableListOf<String>()
            val readings = LongArray(4)
            val text = NativeLocalLlm.nativeGenerateStream(
                handle,
                "用一句话介绍你自己。",
                32,
                readings,
                LocalTokenSink { chunks += it },
            )
            println(
                "STREAM chunks=${chunks.size} chars=${text.length} " +
                    "ttft=${readings[0]} prefill=${readings[1]} decode=${readings[2]} tokens=${readings[3]}",
            )
            assertTrue("模型至少产出一段增量", chunks.isNotEmpty())
            assertEquals("增量按序拼起来必须等于整段返回值", text, chunks.joinToString(""))
            assertTrue(
                "增量应该是多段（真流式），而不是跑完一次亮完：实际 ${chunks.size} 段",
                chunks.size >= 2,
            )
        } finally {
            NativeLocalLlm.nativeDestroy(handle)
        }
    }
}