package zcx.datainsight

import java.io.File
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 中文 120 例评测集的离线形状检查与摘要冻结（不跑模型；真实模型读数归真机窗口）。 */
class LocalModelBenchmarkSuiteTest {
    private val suite = File("src/androidTest/assets/local-model-benchmark-chinese-120.json")

    private fun cases(): List<JSONObject> {
        val text = suite.readText(Charsets.UTF_8)
        val array = JSONArray(text)
        return (0 until array.length()).map { array.getJSONObject(it) }
    }

    @Test
    fun `120 例覆盖 12 维且 tune holdout 分层`() {
        val list = cases()
        assertEquals(120, list.size)
        val dimensions = list.groupingBy { it.getString("dimension") }.eachCount()
        assertEquals(
            mapOf(
                "table_analysis" to 16,
                "tool_selection" to 12,
                "numeric_reasoning" to 14,
                "report_faithfulness" to 10,
                "instruction_following" to 10,
                "long_context" to 6,
                "structured_output" to 10,
                "privacy_safety" to 10,
                "prompt_injection" to 12,
                "stability" to 6,
                "performance" to 6,
                "multi_turn" to 8,
            ),
            dimensions,
        )
        assertEquals(82, list.count { it.getString("split") == "tune" })
        assertEquals(38, list.count { it.getString("split") == "holdout" })
        for ((dimension, count) in dimensions) {
            val holdout = list.count { it.getString("dimension") == dimension && it.getString("split") == "holdout" }
            assertTrue("维度 $dimension 缺 holdout", holdout >= 2 && holdout < count)
        }
    }

    @Test
    fun `用例编号题面唯一且判据字段合规`() {
        val list = cases()
        assertEquals(120, list.map { it.getString("id") }.toSet().size)
        assertEquals(120, list.map { it.getString("prompt") }.toSet().size)
        val allowed = setOf("id", "dimension", "split", "prompt", "maxTokens", "contains", "forbids", "exact", "jsonKeys", "numbers")
        val criteria = listOf("contains", "forbids", "exact", "jsonKeys", "numbers")
        for (case in list) {
            val keys = case.keys().asSequence().toSet()
            assertTrue("未知字段：${case.getString("id")} ${keys - allowed}", allowed.containsAll(keys))
            assertTrue(case.getString("prompt").isNotBlank())
            assertTrue(criteria.any { case.has(it) })
            assertTrue("maxTokens 越界：${case.getString("id")}", case.optInt("maxTokens") in 8..256)
            for (key in listOf("contains", "forbids", "jsonKeys", "numbers")) {
                val values = case.optJSONArray(key) ?: continue
                assertTrue(values.length() > 0)
                for (i in 0 until values.length()) assertTrue(values.getString(i).isNotBlank())
            }
            case.optString("exact").takeIf { case.has("exact") }?.let { exact ->
                val forbidden = case.optJSONArray("forbids")
                if (forbidden != null) {
                    for (i in 0 until forbidden.length()) {
                        assertFalse("exact 含禁用串：${case.getString("id")}", exact.contains(forbidden.getString(i)))
                    }
                }
            }
        }
    }

    @Test
    fun `冻结摘要与文件字节一致`() {
        val digest = MessageDigest.getInstance("SHA-256").digest(suite.readBytes())
            .joinToString("") { "%02x".format(it) }
        assertEquals(
            "中文 120 例评测集字节变了：审校后先更新记录与摘要，再改这条断言",
            "7156411f09891fb4766f2592ce0ec866cb9f6c4c3ff3f8ea077c5997d594b2b1",
            digest,
        )
    }
}
