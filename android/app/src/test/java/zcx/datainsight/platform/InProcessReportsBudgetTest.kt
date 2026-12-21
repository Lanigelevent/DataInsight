package zcx.datainsight.platform

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class InProcessReportsBudgetTest {

    private fun step(ok: Boolean, error: String? = null): JsonObject {
        val map = linkedMapOf<String, kotlinx.serialization.json.JsonElement>("ok" to JsonPrimitive(ok))
        if (error != null) map["error"] = JsonPrimitive(error)
        return JsonObject(map)
    }

    @Test
    fun `轨迹折算成步数与停因，预算上限不编`() {
        val trace = listOf(step(true), step(false, "steps-exhausted"))
        val loop = InProcessReports.loopOf(trace, truncated = false, elapsedMs = 42, auditStatus = "passed")
        assertEquals(2, loop.steps)
        assertEquals(0, loop.maxSteps)
        assertEquals("steps-exhausted", loop.stopReason)
        assertEquals("passed", loop.auditStatus)
        assertEquals(42, loop.elapsedMs)
    }

    @Test
    fun `没有停因时读截断，仍不编预算`() {
        val loop = InProcessReports.loopOf(emptyList(), truncated = true, elapsedMs = 7, auditStatus = "skipped")
        assertEquals(0, loop.steps)
        assertEquals(0, loop.maxSteps)
        assertEquals("报告被截断", loop.stopReason)
        assertEquals("skipped", loop.auditStatus)
        assertEquals(7, loop.elapsedMs)
    }
}