package zcx.datainsight.platform

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TelemetryQueueTest {
    private fun dir(): File = Files.createTempDirectory("telemetry-queue").toFile()

    @Test
    fun `队列按顺序排队超过上限丢最旧并可逐条移除`() {
        val queue = TelemetryQueue(dir(), maxEntries = 2, now = { 1000L })
        assertTrue(queue.enqueue("{\"n\":1}"))
        assertTrue(queue.enqueue("{\"n\":2}"))
        assertTrue(queue.enqueue("{\"n\":3}"))
        assertEquals(2, queue.pending())
        val items = queue.snapshot()
        assertEquals(listOf("{\"n\":2}", "{\"n\":3}"), items.map { it.json })
        assertTrue(queue.remove(items[0].name))
        assertEquals(1, queue.pending())
        assertEquals(1, queue.clear())
        assertEquals(0, queue.pending())
    }

    @Test
    fun `目录不可用时入队失败不抛异常`() {
        val root = dir()
        val blocked = File(root, "not-a-dir")
        blocked.writeText("occupied")
        val queue = TelemetryQueue(blocked)
        assertFalse(queue.enqueue("{}"))
        assertEquals(0, queue.pending())
        assertFalse(queue.remove("../escape.json"))
    }
}
