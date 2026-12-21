package zcx.datainsight.platform

import java.io.File
import kotlin.io.path.createTempDirectory
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppRuntimeLogTest {
    @Test
    fun `结构化日志保留关键字段且凭据形态先脱敏`() {
        val line = encodeRuntimeLogLine(
            timestamp = "2026-12-13T10:00:00Z",
            level = "ERROR",
            tag = "model",
            event = "remote_model_failed",
            fields = mapOf("model" to "qwen", "elapsedMs" to 42, "cancelled" to false),
            error = RuntimeLogError(
                type = "LlmTransportException",
                message = "Authorization: Bearer sk-CANARY-ABCDEFGHIJ",
            ),
        )
        val json = JSONObject(line)
        assertEquals("remote_model_failed", json.getString("event"))
        assertEquals("qwen", json.getJSONObject("fields").getString("model"))
        assertEquals(42, json.getJSONObject("fields").getInt("elapsedMs"))
        assertFalse(json.getJSONObject("fields").getBoolean("cancelled"))
        assertFalse(line.contains("sk-CANARY-ABCDEFGHIJ"))
        assertTrue(line.contains("***"))
    }

    @Test
    fun `日志按体积轮转且读取尾部时跨备份取数`() {
        val dir = createTempDirectory("runtime-log").toFile()
        val store = RuntimeLogStore(dir, maxBytes = 64, keep = 2)
        repeat(30) { store.append("""{"n":$it}""") }

        val tail = store.tail(128)
        assertTrue("最新一条必须在尾巴里", tail.contains("\"n\":29"))
        assertTrue("轮转后的备份必须在场", File(dir, "runtime.1.jsonl").isFile)
        assertTrue("读取结果必须保持 JSONL 行形状", tail.lines().filter { it.isNotBlank() }.all { it.startsWith("{") && it.endsWith("}") })
    }
}
