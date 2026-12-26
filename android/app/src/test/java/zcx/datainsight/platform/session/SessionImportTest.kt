package zcx.datainsight.platform.session

import java.io.File
import java.nio.file.Files
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test

class SessionImportTest {
    private fun session(id: String, title: String) = JSONObject()
        .put("id", id)
        .put("agentId", "in_process")
        .put("datasetId", "ds_1")
        .put("title", title)
        .put("createdAt", 1L)
        .put("updatedAt", 2L)
        .put("archived", false)
        .put("messages", JSONArray())
        .put("toolCalls", JSONArray())
        .put("metadata", JSONObject())

    @Test
    fun `导入只新增缺失会话，重复与坏 id 计入跳过`() {
        val dir = Files.createTempDirectory("session-import").toFile()
        val repo = SessionRepository(dir)
        val first = session("sess_aaaaaaaaaaaa", "原会话")
        assertEquals(1, repo.importSnapshot(JSONArray().put(first)).added)
        val result = repo.importSnapshot(
            JSONArray()
                .put(session("sess_aaaaaaaaaaaa", "不应覆盖"))
                .put(session("sess_bbbbbbbbbbbb", "新会话"))
                .put(session("bad_id", "坏编号")),
        )
        assertEquals(1, result.added)
        assertEquals(2, result.skipped)
        assertEquals("原会话", repo.get("sess_aaaaaaaaaaaa")?.getString("title"))
        assertNotNull(repo.get("sess_bbbbbbbbbbbb"))
        // 重新打开目录仍能读到新导入的会话文件
        assertEquals(2, SessionRepository(dir).list(true).length())
    }

    @Test
    fun `写盘失败的导入不计入新增也不留在内存冒充已恢复`() {
        val root = Files.createTempDirectory("session-import-blocked").toFile()
        val blocked = File(root, "not-a-dir")
        blocked.writeText("occupied")
        val repo = SessionRepository(blocked)
        val result = repo.importSnapshot(JSONArray().put(session("sess_cccccccccccc", "写不进去")))
        assertEquals(0, result.added)
        assertEquals(1, result.skipped)
        assertEquals(null, repo.get("sess_cccccccccccc"))
        assertEquals(false, repo.status().isNull("lastWriteError"))
        assertEquals(0, SessionRepository(blocked).list(true).length())
    }
}
