package zcx.datainsight.platform

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EnginePayloadsEdgeTest {
    @Test
    fun `health 解析 calls 与 audit 段且保留三态`() {
        val health = EnginePayloads.health(
            JSONObject(
                """
                {"calls":{"today":3,"failed":1,"lastMethod":"insight_search","lastCode":"OK"},
                 "audit":{"enabled":true,"dir":"audit","today":2,"writable":false,"lastError":"disk full"}}
                """.trimIndent(),
            ),
        )
        assertEquals(CallStats(3, 1, "insight_search", "OK"), health.calls)
        assertEquals(AuditStatus(true, "audit", 2, false, "disk full"), health.audit)

        val sparse = EnginePayloads.health(JSONObject("""{"audit":{"enabled":"true","today":"4"}}"""))
        assertNotNull(sparse.audit)
        assertEquals(true, sparse.audit!!.enabled)
        assertEquals(4, sparse.audit!!.today)
        assertNull("缺 writable 不许折成 false", sparse.audit!!.writable)
        assertNull("缺 lastError 不许折成空串", sparse.audit!!.lastError)
        assertNull("缺 calls 段就是未知", sparse.calls)
    }

    @Test
    fun `diagnostics 解析条目与脱敏字段并对缺省给零`() {
        val diag = EnginePayloads.diagnostics(
            JSONObject(
                """
                {"file":"diag.zip","name":"诊断包","bytes":"123","entries":[1,2,3],
                 "notes":["缺一","缺二"],"redacted":true,"secretsRedacted":"2","pruned":[1,2]}
                """.trimIndent(),
            ),
        )
        assertEquals("diag.zip", diag.file)
        assertEquals("诊断包", diag.name)
        assertEquals(123L, diag.bytes)
        assertEquals(3, diag.entries)
        assertEquals(listOf("缺一", "缺二"), diag.notes)
        assertTrue(diag.redacted)
        assertEquals(2, diag.secretsRedacted)
        assertEquals(2, diag.pruned)
        assertEquals("123 B", diag.sizeLabel)

        val empty = EnginePayloads.diagnostics(JSONObject("{}"))
        assertEquals("", empty.file)
        assertEquals(0L, empty.bytes)
        assertEquals(0, empty.entries)
        assertEquals(emptyList<String>(), empty.notes)
        assertFalse(empty.redacted)
        assertEquals(0, empty.pruned)
    }

    @Test
    fun `engine 与 agent 缺关键键时返回 null`() {
        assertNull(EnginePayloads.engine(null))
        assertNull(EnginePayloads.engine(JSONObject("{}")))
        assertEquals("local", EnginePayloads.engine(JSONObject("""{"transport":"local"}"""))!!.transport)
        assertNull(EnginePayloads.agent(null))
        assertNull(EnginePayloads.agent(JSONObject("{}")))
        val agent = EnginePayloads.agent(JSONObject("""{"id":"a1","tools":["t1","t2"],"kind":"report"}"""))
        assertEquals("a1", agent!!.id)
        assertEquals(listOf("t1", "t2"), agent.tools)
        assertEquals("report", agent.kind)
    }

    @Test
    fun `ability 缺 method 为 null 且风险等级先声明后按确认推导`() {
        assertNull(EnginePayloads.ability(null))
        assertNull(EnginePayloads.ability(JSONObject("{}")))
        assertEquals("low", EnginePayloads.ability(JSONObject("""{"method":"m"}"""))!!.riskLevel)
        assertEquals("medium", EnginePayloads.ability(JSONObject("""{"method":"m","confirmRequired":true}"""))!!.riskLevel)
        assertEquals("high", EnginePayloads.ability(JSONObject("""{"method":"m","riskLevel":"high","confirmRequired":true}"""))!!.riskLevel)
        assertEquals("low", EnginePayloads.ability(JSONObject("""{"method":"m","riskLevel":"bogus"}"""))!!.riskLevel)
    }

    @Test
    fun `params 忽略非对象定义并解析枚举中文名与必填`() {
        val schema = JSONObject(
            """
            {"required":["a","missing"],
             "properties":{"a":{"type":"string"},
               "weird":123,
               "b":{"type":"number","enum":["1","2"],"enumTitles":{"1":"一","2":"二"},"title":"数量","default":"1"}}}
            """.trimIndent(),
        )
        val params = EnginePayloads.params(schema)
        assertEquals(setOf("a", "weird", "b"), params.map { it.name }.toSet())
        val byName = params.associateBy { it.name }
        assertTrue(byName.getValue("a").required)
        assertEquals("string", byName.getValue("a").type)
        assertEquals("string", byName.getValue("weird").type)
        assertFalse(byName.getValue("b").required)
        assertEquals(listOf("1", "2"), byName.getValue("b").enumValues)
        assertEquals(mapOf("1" to "一", "2" to "二"), byName.getValue("b").enumTitles)
        assertEquals("数量", byName.getValue("b").title)
        assertEquals("1", byName.getValue("b").defaultValue)
        assertEquals(emptyList<ParamSpec>(), EnginePayloads.params(null))
        assertEquals(emptyList<ParamSpec>(), EnginePayloads.params(JSONObject("{}")))
    }
}
