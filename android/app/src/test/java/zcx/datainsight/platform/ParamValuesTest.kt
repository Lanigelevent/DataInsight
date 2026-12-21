package zcx.datainsight.platform

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 参数换算：空白即不传、类型跟声明走、转不动就原样送出去。 */
class ParamValuesTest {
    private fun spec(name: String, type: String, required: Boolean = false) = ParamSpec(
        name = name,
        type = type,
        required = required,
        doc = ParamDoc("", "", ""),
        enumValues = emptyList(),
    )

    @Test
    fun `留空的参数不进 params`() {
        val params = ParamValues.toParams(
            listOf(spec("datasetId", "string"), spec("limit", "number")),
            mapOf("datasetId" to "ds_1a2b3c4d5e6f", "limit" to "   "),
        )
        assertEquals(mapOf("datasetId" to "ds_1a2b3c4d5e6f"), params)
    }

    @Test
    fun `数字按声明类型转`() {
        val params = ParamValues.toParams(
            listOf(spec("limit", "number"), spec("offset", "integer")),
            mapOf("limit" to "20", "offset" to "50"),
        )
        assertEquals(20.0, params["limit"])
        assertEquals(50L, params["offset"])
    }

    @Test
    fun `转不动的数字原样送出去让引擎说话`() {
        val params = ParamValues.toParams(listOf(spec("limit", "number")), mapOf("limit" to "abc"))
        assertEquals("abc", params["limit"])
    }

    @Test
    fun `布尔按声明转`() {
        val params = ParamValues.toParams(listOf(spec("confirm", "boolean")), mapOf("confirm" to "true"))
        assertEquals(true, params["confirm"])
    }

    @Test
    fun `数组按 JSON 解析`() {
        val params = ParamValues.toParams(listOf(spec("cols", "array")), mapOf("cols" to "[\"a\",\"b\"]"))
        assertTrue(params["cols"] is org.json.JSONArray)
    }

    @Test
    fun `对象按 JSON 解析`() {
        val params = ParamValues.toParams(listOf(spec("opts", "object")), mapOf("opts" to "{\"k\":1}"))
        assertTrue(params["opts"] is org.json.JSONObject)
    }

    @Test
    fun `字符串原样保留`() {
        val params = ParamValues.toParams(listOf(spec("datasetId", "string")), mapOf("datasetId" to " ds_x "))
        assertEquals("ds_x", params["datasetId"])
    }
}
