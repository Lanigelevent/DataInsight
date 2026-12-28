package zcx.datainsight.platform

import java.io.File
import java.nio.file.Files
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionApiTest {
    @Test
    fun `未接线时会话扩展静默返回 null`() {
        val services = LocalServices(null)
        assertNull(services.createSession("agent", "ds"))
        assertFalse(services.addSessionMessage("sess_missing", "user", "hi"))
        assertFalse(services.setSessionReport("sess_missing", "r1"))
        assertNull(services.listSessions())
        assertNull(services.readSession("sess_missing"))
        assertNull(services.sessions("unknown"))
    }

    @Test
    fun `本地接线可建会话追加消息挂报告并列读`() {
        val dir = Files.createTempDirectory("local-services-api").toFile()
        try {
            val services = LocalServices(dir)
            val id = services.createSession("agent_1", "ds_1", goal = "看趋势", title = "周报")
            assertNotNull(id)
            assertTrue(id!!.startsWith("sess_"))
            assertTrue(services.addSessionMessage(id, "user", "问题"))
            assertTrue(
                services.addSessionMessage(
                    id, "assistant", "答复",
                    evidence = JSONObject().put("checked", 2),
                    extras = SessionMessageExtras(usage = "usage-1", diagnostics = "diag-1"),
                ),
            )
            assertTrue(services.setSessionReport(id, "r1"))
            val saved = services.readSession(id)!!
            assertEquals(id, saved.getString("id"))
            assertEquals("r1", saved.getString("reportId"))
            assertEquals("看趋势", saved.getString("goal"))
            val list = services.listSessions(includeArchived = true)!!
            assertTrue(list.length() >= 1)
            assertNull(services.readSession("sess_000000000000"))
            assertFalse(services.addSessionMessage("sess_missing", "user", "x"))
        } finally {
            dir.deleteRecursively()
        }
    }
}
