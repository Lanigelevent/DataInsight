package zcx.datainsight

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import zcx.datainsight.platform.LocalModelStore
import zcx.datainsight.platform.agent.LocalLlmClient
import zcx.datainsight.platform.agent.LocalModelStatus
import zcx.datainsight.platform.agent.LocalRuntimeOptions
import zcx.datainsight.platform.agent.residentLocalLlm

/** 模拟器上的本机模型可用性：目录状态、RAM 门禁与 Kotlin→JNI 真生成。 */
@RunWith(AndroidJUnit4::class)
class LocalModelAvailabilityDeviceTest {

    @Test
    fun selectedSmallModel_状态就绪且能真生成() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val dir = File(context.filesDir, "models/qwen3-1.7b")
        assumeTrue("模拟器未放置 1.7B 测试模型", File(dir, "config.json").isFile)
        val previous = LocalModelStore.selectedId(context)
        residentLocalLlm.setOptions(LocalRuntimeOptions.load(context.filesDir))
        try {
            assertTrue(LocalModelStore.select(context, "qwen3-1.7b"))
            assertEquals(LocalModelStatus.Ready, LocalModelStore.status(context))
            val result = LocalLlmClient(dir, "qwen3-1.7b").chat(
                "qwen3-1.7b",
                listOf("user" to "用一句话介绍你自己。"),
                0.0,
                8,
            )
            assertTrue("本机模型必须产出非空正文", result.text.isNotBlank())
            println("LOCAL_MODEL_AVAILABILITY|status=ready|chars=${result.text.length}|tokens=${result.totalTokens}")
        } finally {
            residentLocalLlm.release()
            LocalModelStore.select(context, previous)
        }
    }

    @Test
    fun fourB_在低内存模拟器上先拦下载而不是等OOM() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val manager = context.getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager
        val info = android.app.ActivityManager.MemoryInfo()
        manager.getMemoryInfo(info)
        val ramMb = (info.totalMem / (1024L * 1024L)).toInt()
        if (ramMb < 6144) {
            val status = LocalModelStore.status(context, "qwen3.5-4b")
            assertTrue("4GB 模拟器不应允许下载/加载 4B：$status", status is LocalModelStatus.InsufficientRam)
            println("LOCAL_MODEL_AVAILABILITY|ramMb=$ramMb|fourB=${status.wording()}")
        }
    }
}
