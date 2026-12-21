package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.evidence.ClaimVerification
import zcx.datainsight.platform.evidence.ReportEvidenceCodec
import zcx.datainsight.platform.evidence.ReportEvidenceState
import zcx.datainsight.platform.evidence.ReportEvidenceSummary

/** 批次C：会话 JSON → 恢复快照的纯层口径（真机不参与，坏形状各有断言）。 */
class SessionRestoreTest {

    private fun session(id: String = "sess_0123456789ab", datasetId: String = "ds_0123456789ab"): JSONObject =
        JSONObject().put("id", id).put("datasetId", datasetId)

    private fun messages(vararg pairs: Pair<String, String>): JSONArray =
        JSONArray().also { arr ->
            pairs.forEach { (role, content) -> arr.put(JSONObject().put("role", role).put("content", content)) }
        }

    @Test
    fun `按原序逐条交回消息（配对发生在界面层，恢复层不重排）`() {
        val json = session()
            .put("messages", messages("user" to "目标一", "assistant" to "结论一", "user" to "落单"))
        val restored = SessionRestore.of(json)!!
        assertEquals(3, restored.messages.size)
        assertEquals(listOf("user", "assistant", "user"), restored.messages.map { it.role })
        assertEquals("结论一", restored.messages[1].content)
    }

    @Test
    fun `空正文消息不算一条对话`() {
        val json = session().put("messages", messages("user" to "  ", "assistant" to ""))
        assertEquals(0, SessionRestore.of(json)!!.messages.size)
    }

    @Test
    fun `reportId 为 JSON NULL 或缺失时交 null，存在时逐字保留`() {
        val nullId = session().put("messages", JSONArray()).put("reportId", JSONObject.NULL)
        assertNull(SessionRestore.of(nullId)!!.reportId)
        val missing = session().put("messages", JSONArray())
        assertNull(SessionRestore.of(missing)!!.reportId)
        val present = session().put("messages", JSONArray()).put("reportId", "rep_x")
        assertEquals("rep_x", SessionRestore.of(present)!!.reportId)
    }

    @Test
    fun `缺 id 或 datasetId 时不猜归属`() {
        assertNull(SessionRestore.of(JSONObject().put("datasetId", "ds_a")))
        assertNull(SessionRestore.of(JSONObject().put("id", "sess_a")))
        assertNull(SessionRestore.of(null))
    }

    @Test
    fun `消息里的证据摘要原样恢复`() {
        val evidence = ReportEvidenceCodec.write(
            ReportEvidenceSummary(
                state = ReportEvidenceState.VERIFIED,
                claims = listOf(ClaimVerification("row-count", true, 3.0, "MATCH")),
            ),
        )
        val arr = JSONArray().put(
            JSONObject().put("role", "assistant").put("content", "答一句").put("evidence", evidence),
        )
        val restored = SessionRestore.of(session().put("messages", arr))!!
        val message = restored.messages.single()
        assertEquals(ReportEvidenceState.VERIFIED, message.evidence!!.state)
        assertEquals(1, message.evidence!!.claims.size)
        assertFalse(message.evidenceUnreadable)
    }

    @Test
    fun `消息里的追问诊断原样恢复`() {
        val arr = JSONArray().put(
            JSONObject().put("role", "assistant").put("content", "答一句").put("diagnostics", "模型原始稿"),
        )
        val message = SessionRestore.of(session().put("messages", arr))!!.messages.single()
        assertEquals("模型原始稿", message.diagnostics)
    }

    @Test
    fun `证据键坏掉是读不出而不是无证据`() {
        val bad = JSONObject()
            .put("schemaVersion", 1)
            .put("state", "MAYBE")
            .put("reasonCode", JSONObject.NULL)
            .put("claims", JSONArray())
            .put("references", JSONArray())
        val arr = JSONArray().put(
            JSONObject().put("role", "assistant").put("content", "答一句").put("evidence", bad),
        )
        val message = SessionRestore.of(session().put("messages", arr))!!.messages.single()
        assertNull(message.evidence)
        assertTrue(message.evidenceUnreadable)
    }

    @Test
    fun `旧消息没有证据键时既不冒充有证据也不冒充读不出`() {
        val arr = JSONArray().put(JSONObject().put("role", "assistant").put("content", "旧答复"))
        val message = SessionRestore.of(session().put("messages", arr))!!.messages.single()
        assertNull(message.evidence)
        assertFalse(message.evidenceUnreadable)
    }

    @Test
    fun `证据键为 JSON NULL 时按没有证据处理`() {
        val arr = JSONArray().put(
            JSONObject().put("role", "assistant").put("content", "答一句").put("evidence", JSONObject.NULL),
        )
        val message = SessionRestore.of(session().put("messages", arr))!!.messages.single()
        assertNull(message.evidence)
        assertFalse(message.evidenceUnreadable)
    }
}