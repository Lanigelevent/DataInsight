package zcx.datainsight.platform.session

import java.io.File
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.evidence.EvidenceLocator
import zcx.datainsight.platform.evidence.EvidenceRef
import zcx.datainsight.platform.evidence.ClaimVerification
import zcx.datainsight.platform.evidence.ReportEvidenceCodec
import zcx.datainsight.platform.evidence.ReportEvidenceState
import zcx.datainsight.platform.evidence.ReportEvidenceSummary

/** 追问证据随会话消息落盘：给了就原样读回，不给就不写键，调用方改动不影响已落盘的那一份。 */
class SessionEvidencePersistenceTest {

    private lateinit var root: File
    private var clock = 1_760_000_000_000L

    @Before
    fun setUp() {
        root = kotlin.io.path.createTempDirectory("di-session-evidence-").toFile()
    }

    @After
    fun tearDown() {
        root.deleteRecursively()
    }

    private fun repo(): SessionRepository =
        SessionRepository(dir = File(root, "sessions"), legacyDir = null, now = { clock += 2; clock })

    private fun evidence(): JSONObject = ReportEvidenceCodec.write(
        ReportEvidenceSummary(
            state = ReportEvidenceState.VERIFIED,
            claims = listOf(ClaimVerification("row-count", true, 3.0, "MATCH")),
            references = listOf(
                EvidenceRef(
                    "rows:ds_0123456789ab",
                    DatasetIdentity("ds_0123456789ab", "a".repeat(64)),
                    EvidenceLocator.Rows(1, 3),
                ),
            ),
        ),
    )

    @Test
    fun `带证据的助手消息落盘后原样读回`() {
        val r = repo()
        val sessionId = r.create("a1", "d1", null, null).optString("id")
        val evidence = evidence()
        val message = r.addMessage(sessionId, "assistant", "结论", null, zcx.datainsight.platform.SessionMessageExtras(evidence = evidence))
        assertEquals(evidence.toString(), message.getJSONObject("evidence").toString())
        val stored = r.get(sessionId)!!.getJSONArray("messages").getJSONObject(0)
        assertEquals(evidence.toString(), stored.getJSONObject("evidence").toString())
    }

    @Test
    fun `带诊断的助手消息落盘后原样读回`() {
        val r = repo()
        val sessionId = r.create("a1", "d1", null, null).optString("id")
        val message = r.addMessage(sessionId, "assistant", "结论", null, extras = zcx.datainsight.platform.SessionMessageExtras(diagnostics = "模型原始稿"))
        assertEquals("模型原始稿", message.getString("diagnostics"))
        val stored = r.get(sessionId)!!.getJSONArray("messages").getJSONObject(0)
        assertEquals("模型原始稿", stored.getString("diagnostics"))
    }

    @Test
    fun `不带证据的消息不写 evidence 键`() {
        val r = repo()
        val sessionId = r.create("a1", "d1", null, null).optString("id")
        r.addMessage(sessionId, "user", "问一句", null)
        val stored = r.get(sessionId)!!.getJSONArray("messages").getJSONObject(0)
        assertFalse(stored.has("evidence"))
    }

    @Test
    fun `落盘的是副本，调用方后续改动不影响会话`() {
        val r = repo()
        val sessionId = r.create("a1", "d1", null, null).optString("id")
        val evidence = evidence()
        r.addMessage(sessionId, "assistant", "结论", null, zcx.datainsight.platform.SessionMessageExtras(evidence = evidence))
        evidence.put("state", "TAMPERED")
        val stored = r.get(sessionId)!!.getJSONArray("messages").getJSONObject(0)
        assertEquals("VERIFIED", stored.getJSONObject("evidence").getString("state"))
        assertTrue(stored.getJSONObject("evidence").has("references"))
    }
}
