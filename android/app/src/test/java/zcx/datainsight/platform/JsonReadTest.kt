package zcx.datainsight.platform

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * 三态读取那一对 helper 自己的判据（批 M-6）。
 *
 * 为什么要单独立一份：`optIntOrNull` / `optBooleanOrNull` 是**整条客户端解析层的公共底座**
 * （`EnginePayloads` 的 `store.persist`、`modelBackend` 的三格、台账的 tokens/`ms`、
 * 批 M-6 的自证回执都从它们读）。底座里折一次档，上面每一处都会把"引擎没说"念成
 * 一个事实——而每一处的单测都只看自己那一格，谁也不会红。
 *
 * 这一格洞是怎么露出来的：批 M-6 的 `ModelVerifyTest` 喂了一个 `"maxCandidates":"三"`，
 * 期望 `null`、实得 `0`（红件 `android/build/m6-c2-3.txt`）。原来那两个函数只挡
 * "缺键 / JSON null"，`optInt(key, 0)` 与 `optBoolean(key, false)` 会把**给了但读不出**
 * 的东西折成 `0` / `false`（**M3-C-079** 的同一族，只是躲在 Kotlin 侧）。
 */
class JsonReadTest {

    @Test
    fun `缺键与 JSON null 都是没说`() {
        val json = JSONObject("""{"a":null,"b":1,"c":true}""")
        assertNull(json.optIntOrNull("missing"))
        assertNull(json.optIntOrNull("a"))
        assertNull(json.optBooleanOrNull("missing"))
        assertNull(json.optBooleanOrNull("a"))
        assertNull(json.optStringOrNull("missing"))
        assertNull(json.optStringOrNull("a"))
    }

    @Test
    fun `给了但读不出的一律 null，不折成 0 或 false`() {
        /* 两条尺子各自的"读不出"名单不同：`true` 是**能读**的布尔值（不该被折成别的），
         * 但对整数格它是读不出——把两份名单合成一份，就是我这条判据第一版自己的错
         * （红件 `android/build/m6-c2-4.txt`：`{"v":true}` 被期望成 null，实得 true）。 */
        for (raw in listOf("""{"v":"三"}""", """{"v":""}""", """{"v":"   "}""", """{"v":true}""", """{"v":{}}""", """{"v":[1]}""")) {
            assertNull("整数格：形状 $raw 不该被读成 0", JSONObject(raw).optIntOrNull("v"))
        }
        for (raw in listOf("""{"v":"三"}""", """{"v":""}""", """{"v":"   "}""", """{"v":{}}""", """{"v":[1]}""", """{"v":[]}""")) {
            assertNull("布尔格：形状 $raw 不该被读成 false", JSONObject(raw).optBooleanOrNull("v"))
        }
        assertEquals("真正的布尔值不许被读成 null", true, JSONObject("""{"v":true}""").optBooleanOrNull("v"))
    }

    @Test
    fun `能认的整数形状逐个认`() {
        assertEquals(12, JSONObject("""{"v":"12"}""").optIntOrNull("v"))
        assertEquals(-3, JSONObject("""{"v":-3}""").optIntOrNull("v"))
        assertEquals(2, JSONObject("""{"v":2.7}""").optIntOrNull("v"))
        assertEquals(0, JSONObject("""{"v":0}""").optIntOrNull("v"))
        assertEquals("0 是真的 0，不是缺", 0, JSONObject("""{"v":0}""").optIntOrNull("v"))
    }

    @Test
    fun `能认的布尔形状逐个认`() {
        assertEquals(true, JSONObject("""{"v":true}""").optBooleanOrNull("v"))
        assertEquals(true, JSONObject("""{"v":"TRUE"}""").optBooleanOrNull("v"))
        assertEquals(true, JSONObject("""{"v":1}""").optBooleanOrNull("v"))
        assertEquals(false, JSONObject("""{"v":"false"}""").optBooleanOrNull("v"))
        assertEquals(false, JSONObject("""{"v":0}""").optBooleanOrNull("v"))
    }

    @Test
    fun `带 fallback 的那一对是另一种契约，不许混用`() {
        val json = JSONObject("""{"v":"三","n":5}""")
        assertEquals("调用方给的兜底值仍然生效（这是 optIntOr 的契约）", -1, json.optIntOr("v", -1))
        assertEquals(5, json.optIntOr("n", -1))
        assertEquals("缺键也走调用方的兜底", -1, json.optIntOr("absent", -1))
        assertNull("同一格用三态读法就该是 null", json.optIntOrNull("v"))
    }
}
