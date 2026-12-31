package zcx.datainsight.platform.evidence

import org.json.JSONObject
import org.junit.Assert.assertThrows
import org.junit.Test

class EvalSummaryCodecEdgeTest {
    private val sample = EvalRunner.summarize(listOf(
        EvalTaskResult("tune-csv", EvalSplit.TUNE, EvalStatus.PASS, "rows=24.0"),
    ))
    private fun validRoot(): JSONObject = JSONObject(EvalSummaryCodec.write(sample))

    private fun rejects(text: String) {
        assertThrows(EvalSummaryDecodeException::class.java) { EvalSummaryCodec.read(text) }
    }

    @Test
    fun `根形状与 schema 字段类型不符都拒绝`() {
        rejects("[]")
        rejects("null")
        rejects("{bad")
        rejects(JSONObject(validRoot().toString()).put("schemaVersion", 2).toString())
        rejects(JSONObject(validRoot().toString()).put("schemaVersion", "1").toString())
        rejects(JSONObject(validRoot().toString()).put("results", "x").toString())
        rejects(JSONObject(validRoot().toString()).put("digest", 1).toString())
        rejects(JSONObject(validRoot().toString()).remove("digest").toString())
        rejects(JSONObject(validRoot().toString()).put("tunePassed", "1").toString())
        rejects(JSONObject(validRoot().toString()).put("secret", 1).toString())
    }

    @Test
    fun `结果条目字段类型枚举与缺失键都拒绝`() {
        fun mutated(block: (JSONObject) -> Unit): String {
            val root = validRoot()
            val item = root.getJSONArray("results").getJSONObject(0)
            block(item)
            return root.toString()
        }
        rejects(mutated { it.put("taskId", 1) })
        rejects(mutated { it.put("split", "NOPE") })
        rejects(mutated { it.put("split", 1) })
        rejects(mutated { it.put("status", 1) })
        rejects(mutated { it.put("detail", 1) })
        rejects(mutated { it.put("host", "x") })
        rejects(mutated { it.remove("detail") })
        val root = validRoot()
        root.put("results", org.json.JSONArray().put("x"))
        rejects(root.toString())
    }
}
