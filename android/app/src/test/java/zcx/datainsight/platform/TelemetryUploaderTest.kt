package zcx.datainsight.platform

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Test

class TelemetryUploaderTest {
    private fun queueWith(vararg payloads: String): TelemetryQueue {
        val queue = TelemetryQueue(Files.createTempDirectory("telemetry-upload").toFile(), now = { 2000L })
        payloads.forEach { queue.enqueue(it) }
        return queue
    }

    @Test
    fun `optin 关闭或端点不合法时不发送且保留队列`() {
        val queue = queueWith("a", "b")
        var calls = 0
        val transport = TelemetryTransport { _, _ -> calls++; true }
        assertEquals(0, TelemetryUploader.flush(queue, optIn = false, endpoint = "https://t.example/api", transport = transport))
        assertEquals(0, TelemetryUploader.flush(queue, optIn = true, endpoint = "http://remote.example/api", transport = transport))
        assertEquals(0, calls)
        assertEquals(2, queue.pending())
    }

    @Test
    fun `成功则逐条出队失败则停在第一条保留未确认事件`() {
        val queue = queueWith("a", "b")
        val calls = mutableListOf<String>()
        var remaining = 1
        val transport = TelemetryTransport { endpoint, payload ->
            calls += "$endpoint|$payload"
            if (remaining-- > 0) true else false
        }
        assertEquals(1, TelemetryUploader.flush(queue, optIn = true, endpoint = "https://t.example/api/", transport = transport))
        assertEquals(listOf("https://t.example/api|a", "https://t.example/api|b"), calls)
        assertEquals(1, queue.pending())
        assertEquals("b", queue.snapshot().single().json)
    }
}
