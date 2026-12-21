package zcx.datainsight.platform.action

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

private const val DIAG_SHA256_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

class ActionEffectDiagnosticsTest {
    @Test
    fun `诊断摘要只含安全字段不含目标正文`() {
        val receipt = ActionEffectReceipt(
            schemaVersion = 1,
            invocationId = "invoke-1",
            verb = DataActionVerb.EXPORT,
            target = DataActionTarget(DataActionTargetType.FILE, "sensitive-target"),
            contentDigest = DIAG_SHA256_A,
            state = ActionEffectState.UNKNOWN,
            requestedAt = 1L,
            startedAt = 2L,
            finishedAt = 3L,
            reasonCode = "EXECUTION_FAILED",
            evidence = null,
        )
        val json = ActionEffectDiagnostics.json(listOf(ActionEffectDiagnostics.summary(receipt)))
        assertFalse(json.contains("sensitive-target"))
        assertFalse(json.contains("rawCSV"))
        assertFalse(json.contains("payload"))
        val item = JSONArray(json).getJSONObject(0)
        assertEquals(
            setOf("invocationId", "verb", "targetType", "state", "reasonCode", "startedAt", "finishedAt", "evidenceType", "evidenceDigest"),
            item.keys().asSequence().toSet(),
        )
        assertEquals("FILE", item.getString("targetType"))
    }
}
