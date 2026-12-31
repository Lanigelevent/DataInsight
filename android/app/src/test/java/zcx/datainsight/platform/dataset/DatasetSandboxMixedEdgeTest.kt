package zcx.datainsight.platform.dataset

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Q-3：混合记录解码器的各条 fail-closed 边界（逐项篡改落盘 JSON）。 */
class DatasetSandboxMixedEdgeTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private val prose = "第一段正文。\n\n第二段正文。"
    private val csv = "store,sales\neast,2400\nwest,1800\n"

    private fun corruptAfter(mutate: (JSONObject) -> Unit) {
        val dir = temporary.newFolder()
        val sb = DatasetSandbox(dir)
        val ok = sb.importMixed("a.docx", prose, csv, 1000L) as ImportResult.Ok
        val file = File(dir, "${ok.entry.id}.json")
        val obj = JSONObject(file.readText(Charsets.UTF_8))
        mutate(obj)
        file.writeText(obj.toString(), Charsets.UTF_8)
        var corrupted = false
        try {
            sb.storedRecord(ok.entry.id)
        } catch (e: Exception) {
            corrupted = true
        }
        assertTrue("篡改字段后应按损坏拒绝", corrupted)
    }

    @Test
    fun `混合记录正文或表格半边空坏`() {
        corruptAfter { it.put("prose", "") }
        corruptAfter { it.put("rawCSV", "") }
        corruptAfter { it.put("rawCSV", "store,sales\n") }
    }

    @Test
    fun `混合记录列元数据与行数元数据不符`() {
        corruptAfter { it.put("columns", JSONArray().put("other")) }
        corruptAfter { it.put("storedRows", 99) }
    }

    @Test
    fun `混合记录来源范围与 partial 标注不合法`() {
        corruptAfter { it.put("sourceRows", 99).put("partial", false) }
        corruptAfter { it.remove("partial") }
        corruptAfter { it.put("preserved", true) }
    }

    @Test
    fun `混合记录只有部分来源且 partial=true 时可读回`() {
        val dir = temporary.newFolder()
        val sb = DatasetSandbox(dir)
        val ok = sb.importMixed("a.docx", prose, csv, 1000L) as ImportResult.Ok
        val file = File(dir, "${ok.entry.id}.json")
        val obj = JSONObject(file.readText(Charsets.UTF_8))
        obj.put("sourceRows", 99).put("partial", true)
        file.writeText(obj.toString(), Charsets.UTF_8)
        try {
            val stored = sb.storedRecord(ok.entry.id)
            assertTrue("partial 来源范围可解码", stored != null && stored.entry.sourceRows == 99)
        } catch (e: Exception) {
            fail("合法 partial 记录不应损坏：${e.message}")
        }
    }
}
