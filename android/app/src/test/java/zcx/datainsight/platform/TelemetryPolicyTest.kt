package zcx.datainsight.platform

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TelemetryPolicyTest {
    @Test
    fun `默认关闭且只认显式 true`() {
        assertFalse(TelemetryPolicy.parseStored(null))
        assertFalse(TelemetryPolicy.parseStored(""))
        assertFalse(TelemetryPolicy.parseStored("1"))
        assertFalse(TelemetryPolicy.parseStored("TRUE"))
        assertTrue(TelemetryPolicy.parseStored(TelemetryPolicy.encode(true)))
        assertEquals("false", TelemetryPolicy.encode(false))
    }

    @Test
    fun `端点只接受 https 或本机回环 http`() {
        assertEquals("https://telemetry.example/api", TelemetryPolicy.normalizeEndpoint(" https://telemetry.example/api/ "))
        assertEquals("http://127.0.0.1:4000/ingest", TelemetryPolicy.normalizeEndpoint("http://127.0.0.1:4000/ingest/"))
        assertEquals("http://localhost:9", TelemetryPolicy.normalizeEndpoint("http://localhost:9"))
        assertNull(TelemetryPolicy.normalizeEndpoint("http://telemetry.example/api"))
        assertNull(TelemetryPolicy.normalizeEndpoint("https://user:pass@telemetry.example/api"))
        assertNull(TelemetryPolicy.normalizeEndpoint("https://telemetry.example/api#frag"))
        assertNull(TelemetryPolicy.normalizeEndpoint(""))
    }

    @Test
    fun `mayUpload 必须 optin 端点与待发队列同时成立`() {
        assertTrue(TelemetryPolicy.mayUpload(true, "https://telemetry.example/api", 1))
        assertFalse(TelemetryPolicy.mayUpload(false, "https://telemetry.example/api", 1))
        assertFalse(TelemetryPolicy.mayUpload(true, null, 1))
        assertFalse(TelemetryPolicy.mayUpload(true, "http://remote.example/api", 1))
        assertFalse(TelemetryPolicy.mayUpload(true, "https://telemetry.example/api", 0))
    }

    @Test
    fun `字段只留白名单且脱敏截断`() {
        val out = TelemetryPolicy.cleanFields(
            mapOf(
                "message" to "token=secret123 Bearer abcdef",
                "datasetId" to "ds_should_not_ship",
                "stack" to "x".repeat(5000),
                "elapsedMs" to 12,
            ),
        )
        assertFalse("datasetId" in out)
        assertFalse(out.getValue("message").contains("secret123"))
        assertFalse(out.getValue("message").contains("abcdef"))
        assertEquals(TelemetryPolicy.MAX_STACK_CHARS, out.getValue("stack").length)
        assertEquals("12", out.getValue("elapsedMs"))
        assertFalse(TelemetryPolicy.allowKind("heap_dump"))
        assertTrue(TelemetryPolicy.allowKind("crash"))
    }

    @Test
    fun `事件编码拒绝未知 kind 并携带 schema 与时间`() {
        assertNull(TelemetryCodec.encode("unknown_kind", 1L, mapOf("x" to "y")))
        val encoded = TelemetryCodec.encode("app_start", 123L, mapOf("versionName" to "1.2.13", "sdk" to 34))!!
        val json = JSONObject(encoded)
        assertEquals(TelemetryPolicy.SCHEMA, json.getString("schema"))
        assertEquals("app_start", json.getString("kind"))
        assertEquals(123L, json.getLong("at"))
        assertEquals("1.2.13", json.getJSONObject("fields").getString("versionName"))
        assertEquals("34", json.getJSONObject("fields").getString("sdk"))
    }
}
