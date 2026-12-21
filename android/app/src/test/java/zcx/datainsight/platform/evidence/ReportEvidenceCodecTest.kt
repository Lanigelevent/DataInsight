package zcx.datainsight.platform.evidence

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import zcx.datainsight.platform.agent.DatasetIdentity

/** 会话证据摘要的严格 codec：往返不变形，未知字段/状态/坏引用一律拒。 */
class ReportEvidenceCodecTest {

    private val identity = DatasetIdentity("ds_0123456789ab", "a".repeat(64))

    private fun summary(): ReportEvidenceSummary = ReportEvidenceSummary(
        state = ReportEvidenceState.PARTIAL,
        claims = listOf(
            ClaimVerification("row-count", true, 3.0, "MATCH"),
            ClaimVerification("aggregate-0", false, null, "UNBOUND"),
        ),
        reasonCode = "PARTIAL_BINDINGS",
        references = listOf(
            EvidenceRef("rows:ds_0123456789ab", identity, EvidenceLocator.Rows(1, 3)),
            EvidenceRef(
                "aggregate:ds_0123456789ab:0",
                identity,
                EvidenceLocator.Aggregate("fact-ledger", "sum", listOf("city", "sales")),
            ),
        ),
    )

    @Test
    fun `证据摘要往返不变形（含空 expected 与 null reasonCode）`() {
        val original = summary()
        assertEquals(original, ReportEvidenceCodec.read(ReportEvidenceCodec.write(original)))
        val noReason = original.copy(reasonCode = null)
        assertEquals(noReason, ReportEvidenceCodec.read(ReportEvidenceCodec.write(noReason)))
    }

    @Test
    fun `未知字段拒`() {
        val obj = ReportEvidenceCodec.write(summary()).put("extra", 1)
        assertDecodeFails(obj)
    }

    @Test
    fun `未知状态拒`() {
        val obj = ReportEvidenceCodec.write(summary()).put("state", "MAYBE")
        assertDecodeFails(obj)
    }

    @Test
    fun `schema 不符拒`() {
        val obj = ReportEvidenceCodec.write(summary()).put("schemaVersion", 2)
        assertDecodeFails(obj)
    }

    @Test
    fun `expected 非数拒（字符串不能冒充读数）`() {
        val obj = ReportEvidenceCodec.write(summary())
        obj.getJSONArray("claims").getJSONObject(0).put("expected", "3")
        assertDecodeFails(obj)
    }

    @Test
    fun `引用摘要坏掉拒（不是只信字段名）`() {
        val obj = ReportEvidenceCodec.write(summary())
        obj.getJSONArray("references").getJSONObject(0)
            .getJSONObject("dataset").put("digest", "z".repeat(64))
        assertDecodeFails(obj)
    }

    @Test
    fun `空 claims 保持空表而不是补出数字`() {
        val empty = ReportEvidenceSummary(ReportEvidenceState.INSUFFICIENT, emptyList(), "NO_NUMERIC_CLAIMS")
        val back = ReportEvidenceCodec.read(ReportEvidenceCodec.write(empty))
        assertEquals(empty, back)
        assertEquals(0, back.claims.size)
        assertEquals("NO_NUMERIC_CLAIMS", back.reasonCode)
    }

    private fun assertDecodeFails(obj: JSONObject) {
        try {
            ReportEvidenceCodec.read(obj)
        } catch (_: ReportEvidenceDecodeException) {
            return
        }
        throw AssertionError("坏证据摘要被读成了合法值：$obj")
    }
}
