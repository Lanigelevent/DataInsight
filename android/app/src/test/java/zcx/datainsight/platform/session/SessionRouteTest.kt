package zcx.datainsight.platform.session

import java.io.File
import java.nio.file.Files
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SessionRouteTest {
    private lateinit var dir: File
    private var clock = 1_760_000_000_000L
    private lateinit var repo: SessionRepository

    @Before
    fun setUp() {
        dir = Files.createTempDirectory("session-route-test").toFile()
        clock = 1_760_000_000_000L
        repo = SessionRepository(dir = File(dir, "sessions"), legacyDir = null, now = { clock += 2; clock })
    }

    @After
    fun tearDown() {
        dir.deleteRecursively()
    }

    private fun dispatch(action: String, params: JSONObject) = SessionRoute.dispatch(repo, action, params)

    @Test
    fun `create get list 与缺参数按静默契约返回空`() {
        assertNull(dispatch("create", JSONObject().put("datasetId", "ds_1")))
        assertNull(dispatch("create", JSONObject().put("agentId", "agent_1")))
        val created = dispatch(
            "create",
            JSONObject().put("agentId", "agent_1").put("datasetId", "ds_1").put("title", "标题").put("goal", "看趋势"),
        )
        assertNotNull(created)
        val id = created!!.getString("id")
        assertTrue(id.startsWith("sess_"))
        assertEquals("标题", created.getString("title"))

        val got = dispatch("get", JSONObject().put("sessionId", id))
        assertEquals(id, got?.getString("id"))
        assertNull(dispatch("get", JSONObject().put("sessionId", "sess_000000000000")))
        assertNull(dispatch("get", JSONObject()))

        val all = SessionRoute.list(repo, includeArchived = true)
        assertEquals(1, all.length())
        assertNull(dispatch("unknown-action", JSONObject()))
    }

    @Test
    fun `addMessage 带扩展字段与非法输入边界`() {
        val id = dispatch("create", JSONObject().put("agentId", "a").put("datasetId", "d"))!!.getString("id")
        assertNull(dispatch("addMessage", JSONObject().put("role", "user").put("content", "缺会话")))
        assertNull(dispatch("addMessage", JSONObject().put("sessionId", id).put("content", "缺角色")))
        assertNull(dispatch("addMessage", JSONObject().put("sessionId", id).put("role", "user")))
        val message = dispatch(
            "addMessage",
            JSONObject()
                .put("sessionId", id)
                .put("role", "assistant")
                .put("content", "答复")
                .put("usage", "usage-1")
                .put("diagnostics", "diag-1")
                .put("evidence", JSONObject().put("checked", 3))
                .put("toolCalls", JSONArray().put(JSONObject().put("method", "insight_list_datasets"))),
        )
        assertNotNull(message)
        assertEquals("assistant", message!!.getString("role"))
        assertEquals("答复", message.getString("content"))
        assertEquals("usage-1", message.getString("usage"))
        assertEquals("diag-1", message.getString("diagnostics"))
        assertEquals(3, message.getJSONObject("evidence").getInt("checked"))
        val stored = repo.get(id)!!
        assertEquals(1, stored.getJSONArray("toolCalls").length())
        assertEquals("assistant", stored.getJSONArray("messages").getJSONObject(0).getString("role"))
    }

    @Test
    fun `setReport rename archive delete status 全流程`() {
        val id = dispatch("create", JSONObject().put("agentId", "a").put("datasetId", "d"))!!.getString("id")
        assertNull(dispatch("setReport", JSONObject().put("sessionId", id)))
        assertNull(dispatch("setReport", JSONObject().put("reportId", "r1")))
        val report = dispatch("setReport", JSONObject().put("sessionId", id).put("reportId", "r1"))
        assertEquals(true, report?.getBoolean("ok"))
        assertEquals("r1", repo.get(id)!!.getString("reportId"))

        assertNull(dispatch("rename", JSONObject().put("sessionId", id)))
        assertNull(dispatch("rename", JSONObject().put("sessionId", id).put("title", "  ")))
        val renamed = dispatch("rename", JSONObject().put("sessionId", id).put("title", "新标题"))
        assertEquals(true, renamed?.getBoolean("ok"))
        assertEquals("新标题", repo.get(id)!!.getString("title"))

        assertNull(dispatch("archive", JSONObject().put("archived", false)))
        val archived = dispatch("archive", JSONObject().put("sessionId", id))
        assertEquals(true, archived?.getBoolean("ok"))
        assertTrue(repo.get(id)!!.getBoolean("archived"))
        assertEquals(0, SessionRoute.list(repo, includeArchived = false).length())
        assertEquals(1, SessionRoute.list(repo, includeArchived = true).length())
        val unarchived = dispatch("archive", JSONObject().put("sessionId", id).put("archived", false))
        assertEquals(true, unarchived?.getBoolean("ok"))
        assertFalse(repo.get(id)!!.getBoolean("archived"))

        val status = dispatch("status", JSONObject())
        assertEquals(1, status?.getInt("total"))
        assertEquals(1, status?.getInt("active"))

        val removed = dispatch("delete", JSONObject().put("sessionId", id))
        assertEquals(true, removed?.getBoolean("fileRemoved"))
        assertNull(repo.get(id))
    }
}
