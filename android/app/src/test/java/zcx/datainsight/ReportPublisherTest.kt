package zcx.datainsight

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import zcx.datainsight.platform.AgentReport

class ReportPublisherTest {
    @Test
    fun `发布序列按状态 归档 通知 会话补记`() = runBlocking {
        var state = AppUiState(agentRunning = true, agentStreamText = "x", agentStreamDamaged = true)
        var remembered: AgentReport? = null
        var notified = ""
        var session: Triple<String?, AgentReport, String>? = null
        val publisher = ReportPublisher(
            update = { transform -> state = transform(state) },
            remember = { report -> remembered = report; "r1" },
            notify = { notified = it },
            recordSession = { id, report, reportId -> session = Triple(id, report, reportId) },
        )
        val report = AgentReport(
            agentId = "agent",
            agentName = "智能体",
            datasetId = "ds_1",
            datasetName = "样例",
            goal = "",
            report = "正文",
            steps = emptyList(),
            calls = 0,
            failed = 0,
            degraded = false,
            generatedAt = "2026-12-10T12:00:00Z",
        )

        val id = publisher.publish(report, 7, "s1")
        assertEquals("r1", id)
        assertFalse(state.agentRunning)
        assertEquals("", state.agentStreamText)
        assertFalse(state.agentStreamDamaged)
        assertSame(report, state.agentReport)
        assertEquals(7, state.agentReportRound)
        assertNull(state.agentError)
        assertSame(report, remembered)
        assertEquals("done", notified)
        assertEquals("s1", session?.first)
        assertSame(report, session?.second)
        assertEquals("r1", session?.third)
    }
}
