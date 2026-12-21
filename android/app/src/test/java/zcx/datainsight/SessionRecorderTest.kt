package zcx.datainsight

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.AgentReport

class SessionRecorderTest {
    private fun report() = AgentReport(
        agentId = "agent",
        agentName = "智能体",
        datasetId = "ds_1",
        datasetName = "样例",
        goal = "",
        report = "正文",
        steps = emptyList(),
        calls = 3,
        failed = 1,
        degraded = false,
        generatedAt = "2026-12-10T12:00:00Z",
    )

    @Test
    fun `会话补记按消息 报告 刷新`() = runBlocking {
        val events = mutableListOf<String>()
        val recorder = SessionRecorder(
            appendAssistant = { id, text -> events += "append:$id:$text" },
            attachReport = { id, reportId -> events += "attach:$id:$reportId" },
            refresh = { events += "refresh" },
        )
        recorder.record("s1", report(), "r1")
        assertEquals(3, events.size)
        assertTrue(events[0].contains("3 步调用"))
        assertTrue(events[0].contains("1 步失败"))
        assertTrue(events[0].contains("智能体"))
        assertEquals("attach:s1:r1", events[1])
        assertEquals("refresh", events[2])
    }

    @Test
    fun `空会话不写`() = runBlocking {
        var touched = false
        val recorder = SessionRecorder(
            appendAssistant = { _, _ -> touched = true },
            attachReport = { _, _ -> touched = true },
            refresh = { touched = true },
        )
        recorder.record(null, report(), "r1")
        recorder.record("", report(), "r1")
        assertFalse(touched)
    }
}
