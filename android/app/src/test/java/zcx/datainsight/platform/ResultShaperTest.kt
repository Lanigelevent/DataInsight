package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 结果形状判据：与桌面控制台 `console/table.js` 同一套口径在 Kotlin 侧再落一次。
 *
 * 这些断言不是"界面画得好看不好看"，而是**同一条能力在桌面与手机上是不是同一张表**。
 */
class ResultShaperTest {
    private fun row(vararg pairs: Pair<String, Any>): JSONObject {
        val json = JSONObject()
        for ((key, value) in pairs) {
            json.put(key, if (value is JSONArray) value else value)
        }
        return json
    }

    private fun arrayOf(vararg values: Any): JSONArray {
        val array = JSONArray()
        for (value in values) array.put(value)
        return array
    }

    @Test
    fun `显式候选优先于键序兜底`() {
        val result = JSONObject()
        result.put("items", arrayOf(row("a" to 1)))
        result.put("results", arrayOf(row("b" to 2)))
        val table = ResultShaper.shape(result) as ResultShape.Table
        assertEquals("items", table.viaKey)
        assertEquals("候选 items", table.viaLabel)
    }

    @Test
    fun `没有候选键时按键序兜底`() {
        val result = JSONObject()
        result.put("whatever", arrayOf(row("a" to 1)))
        val table = ResultShaper.shape(result) as ResultShape.Table
        assertEquals("whatever", table.viaKey)
        assertTrue(table.viaLabel.startsWith("兜底键"))
    }

    @Test
    fun `数组单元格按列声明摊平`() {
        val result = JSONObject()
        result.put(
            "columnList",
            arrayOf(row("name" to "门店"), row("name" to "销售额")),
        )
        val item = row("cells" to arrayOf("东店", 1200))
        result.put("items", arrayOf(item))
        val table = ResultShaper.shape(result) as ResultShape.Table
        assertEquals(listOf("门店", "销售额"), table.columns.map { it.name })
        assertEquals(listOf(listOf("东店", "1200")), table.rows)
        assertTrue(table.expandedNote.contains("cells"))
    }

    @Test
    fun `列声明与数组长度对不上就整列不摊`() {
        val result = JSONObject()
        result.put("columnList", arrayOf(row("name" to "门店"), row("name" to "销售额")))
        // cells 只有一格，与声明的两列对不上 → 不摊
        result.put("items", arrayOf(row("cells" to arrayOf("东店"))))
        val table = ResultShaper.shape(result) as ResultShape.Table
        assertEquals(listOf("cells"), table.columns.map { it.name })
    }

    @Test
    fun `数组里有非原始值就不摊`() {
        val result = JSONObject()
        result.put("columnList", arrayOf(row("name" to "门店"), row("name" to "销售额")))
        result.put("items", arrayOf(row("cells" to arrayOf(JSONObject(), 1200))))
        val table = ResultShaper.shape(result) as ResultShape.Table
        assertEquals(listOf("cells"), table.columns.map { it.name })
    }

    @Test
    fun `列数超预算整列不摊`() {
        val result = JSONObject()
        val declared = JSONArray()
        val values = JSONArray()
        for (i in 1..13) {
            declared.put(row("name" to "列$i"))
            values.put(i)
        }
        result.put("columnList", declared)
        result.put("items", arrayOf(row("cells" to values)))
        val table = ResultShaper.shape(result) as ResultShape.Table
        // 13 列 > 预算 12 → 整列保持不摊（不摊一半）
        assertEquals(listOf("cells"), table.columns.map { it.name })
    }

    @Test
    fun `列名撞车时按 key·name 命名`() {
        val result = JSONObject()
        result.put("columnList", arrayOf(row("name" to "门店")))
        // 行里已经有一个叫「门店」的键，摊平后的列名必须让开
        val item = row("门店" to "旧列", "cells" to arrayOf("东店"))
        result.put("items", arrayOf(item))
        val table = ResultShaper.shape(result) as ResultShape.Table
        assertTrue(table.columns.any { it.name == "cells·门店" })
    }

    @Test
    fun `摊平不改写原返回`() {
        val result = JSONObject()
        result.put("columnList", arrayOf(row("name" to "门店"), row("name" to "销售额")))
        result.put("items", arrayOf(row("cells" to arrayOf("东店", 1200))))
        val before = result.toString()
        ResultShaper.shape(result)
        assertEquals(before, result.toString())
    }

    @Test
    fun `没有表就退成键值对`() {
        val result = JSONObject()
        result.put("datasetId", "ds_1a2b3c4d5e6f")
        result.put("rows", 3)
        val shape = ResultShaper.shape(result)
        assertTrue(shape is ResultShape.Pairs)
        // JSONObject 的键序是哈希序，不做顺序断言，只看内容对不对
        assertEquals(
            mapOf("datasetId" to "ds_1a2b3c4d5e6f", "rows" to "3"),
            (shape as ResultShape.Pairs).entries.toMap(),
        )
    }

    @Test
    fun `空结果是文本`() {
        val shape = ResultShaper.shape(JSONObject())
        assertTrue(shape is ResultShape.Text)
    }

    @Test
    fun `表以外的顶层键作为事实交出`() {
        val result = JSONObject()
        result.put("items", arrayOf(row("a" to 1)))
        result.put("datasetId", "ds_1a2b3c4d5e6f")
        result.put("total", 12)
        val facts = ResultShaper.factsOf(result, "items").toMap()
        assertEquals(mapOf("datasetId" to "ds_1a2b3c4d5e6f", "total" to "12"), facts)
    }

    @Test
    fun `事实里没有表占的那个键`() {
        val result = JSONObject()
        result.put("items", arrayOf(row("a" to 1)))
        val facts = ResultShaper.factsOf(result, "items")
        assertFalse(facts.any { it.first == "items" })
    }
}
