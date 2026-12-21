package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * 模型用量台账的解析与口径（批 L-1）。
 *
 * 钉的是两件事：
 *   1) **段缺失＝引擎没说**，不是"今天没跑"、更不是"台账关着"——界面必须拿到 null
 *      才会写"未知（引擎未回报）"（与挂账批 B 那条"缺省冒充观测"同一个族）；
 *   2) **`null` 与 `0` 是两句不同的话**：服务商没报 usage 时合计必须留 null、
 *      首字等待没观测时不能显示成 0ms。把"没测到"折成"没花钱"是最容易自欺的一格。
 *
 * 引擎侧那份台账（`stepx/lib/model-usage.js`）由 stream-check / studio-check /
 * diag-check 三道门禁验；这里只验客户端读出来的形状与说出来的话。
 */
class ModelUsageTest {

    private fun modelUsageOf(json: String): ModelUsage? = EnginePayloads.health(JSONObject(json)).modelUsage

    @Test
    fun `旧引擎没有这两段时是没说，不是零与关`() {
        val h = EnginePayloads.health(JSONObject("""{"service":"x","abilities":1,"pid":1,"startedAt":"","dataDir":""}"""))
        assertNull("没有 usage 段就必须是 null", h.usage)
        assertNull("没有 modelUsage 段就必须是 null", h.modelUsage)
    }

    @Test
    fun `台账状况四键如实解析`() {
        val h = EnginePayloads.health(
            JSONObject("""{"usage":{"enabled":true,"dir":"/data/x/usage","retainDays":14,"lastError":"EPERM"}}"""),
        )
        assertEquals(true, h.usage?.enabled)
        assertEquals("/data/x/usage", h.usage?.dir)
        assertEquals(14, h.usage?.retainDays)
        assertEquals("EPERM", h.usage?.lastError)
    }

    @Test
    fun `服务商没报 usage 时合计留 null，且未报笔数单独成格`() {
        val m = modelUsageOf(
            """{"modelUsage":{"day":"2026-10-31","calls":2,"ok":2,"failed":0,
               "tokens":null,"tokensUnknown":2,"ttftAvg":null,"msAvg":null,
               "byChannel":{"studio":2,"real":0,"other":0},"models":[]}}""",
        )
        assertNull("没报就是没报，不许折成 0", m?.tokens)
        assertEquals(2, m?.tokensUnknown)
        assertNull(m?.ttftAvg)
        assertNull(m?.msAvg)
        assertEquals("服务商未报（2 笔）", m?.tokensLabel)
        assertEquals("未观测", m?.ttftLabel)
        assertEquals("未观测", m?.msLabel)
    }

    @Test
    fun `真花了 0 token 与没报是两个不同的说法`() {
        val zero = modelUsageOf("""{"modelUsage":{"calls":1,"ok":1,"failed":0,"tokens":0,"tokensUnknown":0}}""")
        val unknown = modelUsageOf("""{"modelUsage":{"calls":1,"ok":1,"failed":0,"tokens":null,"tokensUnknown":1}}""")
        assertEquals("0", zero?.tokensLabel)
        assertEquals("服务商未报（1 笔）", unknown?.tokensLabel)
    }

    @Test
    fun `报了的部分只算报了的那几笔`() {
        val m = modelUsageOf(
            """{"modelUsage":{"day":"2026-10-31","calls":3,"ok":2,"failed":1,
               "tokens":140,"tokensUnknown":1,"ttftAvg":210,"msAvg":900,
               "byChannel":{"studio":1,"real":2,"other":0},"models":[]}}""",
        )
        assertEquals("140（另有 1 笔未报）", m?.tokensLabel)
        assertEquals("3 次（成 2 / 败 1）", m?.summaryLabel)
        assertEquals("210ms", m?.ttftLabel)
        assertEquals("900ms", m?.msLabel)
        assertEquals("智能体站点 1 ／ 真服务商 2", m?.channelLabel)
    }

    @Test
    fun `零调用说的是今天还没跑，不是花了零`() {
        val m = modelUsageOf(
            """{"modelUsage":{"day":"2026-10-31","calls":0,"ok":0,"failed":0,"tokens":null,"tokensUnknown":0,"models":[]}}""",
        )
        assertEquals("今天还没有模型调用", m?.summaryLabel)
        assertEquals("—", m?.tokensLabel)
        assertEquals("—", m?.channelLabel)
    }

    @Test
    fun `byChannel 缺段时不冒充分账，改口通道未标注`() {
        val m = modelUsageOf("""{"modelUsage":{"calls":4,"ok":4,"failed":0,"tokens":8,"tokensUnknown":0}}""")
        assertEquals(0, m?.studio)
        assertEquals(0, m?.real)
        assertEquals("4 次（通道未标注）", m?.channelLabel)
    }

    @Test
    fun `模型榜逐条解析，报了与没报各自成格`() {
        val array = JSONArray()
            .put(JSONObject("""{"model":"deepseek-flash","calls":3,"tokens":1200,"unknown":1}"""))
            .put(JSONObject("""{"model":"auto","calls":1,"tokens":null,"unknown":1}"""))
        val m = modelUsageOf(
            """{"modelUsage":{"calls":4,"ok":4,"failed":0,"tokens":1200,"tokensUnknown":2,"models":$array}}""",
        )
        assertEquals(2, m?.models?.size)
        assertEquals("deepseek-flash", m?.models?.get(0)?.model)
        assertEquals(1200, m?.models?.get(0)?.tokens)
        assertEquals(1, m?.models?.get(0)?.tokensUnknown)
        assertNull("这一条一次都没报 usage", m?.models?.get(1)?.tokens)
    }

    @Test
    fun `榜上出现空条目也不把后面几行挤掉`() {
        val array = JSONArray()
            .put(JSONObject.NULL)
            .put(JSONObject("""{"model":"m2","calls":1,"tokens":5,"unknown":0}"""))
        val m = modelUsageOf(
            """{"modelUsage":{"calls":1,"ok":1,"failed":0,"tokens":5,"tokensUnknown":0,"models":$array}}""",
        )
        assertEquals(1, m?.models?.size)
        assertEquals("m2", m?.models?.get(0)?.model)
    }
}
