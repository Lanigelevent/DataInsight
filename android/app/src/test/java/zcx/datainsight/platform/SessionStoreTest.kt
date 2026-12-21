package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * 会话摘要缓存的判据（D5-T-195；D5-T-202 补 JVM 侧）。
 *
 * 重点是**两种 JSON 形态互相对得上**：
 *   · 引擎 `/sessions list` 给完整会话（字段 `messages` 是数组）；
 *   · 本地缓存落盘的是摘要（字段 `messageCount` 是数字）。
 * 旧实现只认 `messages`，于是缓存回读后条数永远归零——这条判据就是为了让它回不来。
 */
class SessionStoreTest {

    private fun engineSession(id: String, updatedAt: Long, messages: Int, archived: Boolean = false): JSONObject =
        JSONObject().apply {
            put("id", id)
            put("agentId", "agent_1")
            put("datasetId", "ds_1")
            put("title", "会话 $id")
            put("createdAt", updatedAt - 1000)
            put("updatedAt", updatedAt)
            put("archived", archived)
            put("messages", JSONArray().apply { repeat(messages) { put(JSONObject().put("role", "user")) } })
        }

    @Test
    fun `引擎形态按 messages 数组数条数`() {
        val arr = JSONArray().put(engineSession("sess_aaaaaaaaaaaa", 10L, messages = 3))
        val summary = SessionStore.decode(arr).single()
        assertEquals(3, summary.messageCount)
        assertEquals("agent_1", summary.agentId)
        assertEquals("ds_1", summary.datasetId)
    }

    @Test
    fun `缓存往返不丢条数`() {
        val arr = JSONArray().put(engineSession("sess_aaaaaaaaaaaa", 20L, messages = 4))
        val once = SessionStore.decode(arr)
        val twice = SessionStore.decode(SessionStore.encode(once))
        assertEquals(4, twice.single().messageCount)
        assertEquals(once.single().id, twice.single().id)
        assertEquals(once.single().updatedAt, twice.single().updatedAt)
    }

    @Test
    fun `按更新时间倒序且最多五十条`() {
        val arr = JSONArray()
        for (i in 0 until 60) {
            arr.put(engineSession("sess_%012x".format(i), i.toLong(), messages = 1))
        }
        val list = SessionStore.decode(arr)
        assertEquals(SessionStore.MaxEntries, list.size)
        assertEquals(59L, list.first().updatedAt)
        assertEquals(10L, list.last().updatedAt)
    }

    @Test
    fun `缺 id 的条目跳过而不是造一条空会话`() {
        val arr = JSONArray()
            .put(JSONObject().put("agentId", "a"))
            .put(JSONObject().put("id", "   "))
            .put(engineSession("sess_bbbbbbbbbbbb", 1L, messages = 1))
        assertEquals(1, SessionStore.decode(arr).size)
    }

    @Test
    fun `reportId 缺失与显式 null 都记 null`() {
        val absent = JSONObject().apply {
            put("id", "sess_cccccccccccc")
            put("agentId", "a")
            put("datasetId", "d")
        }
        val explicit = JSONObject(absent.toString()).put("reportId", JSONObject.NULL)
        assertNull(SessionStore.decode(JSONArray().put(absent)).single().reportId)
        assertNull(SessionStore.decode(JSONArray().put(explicit)).single().reportId)
    }

    @Test
    fun `归档过滤只认 archived 字段`() {
        val arr = JSONArray()
            .put(engineSession("sess_dddddddddddd", 2L, messages = 1, archived = true))
            .put(engineSession("sess_eeeeeeeeeeee", 1L, messages = 1))
        val all = SessionStore.decode(arr)
        assertEquals(1, SessionStore.filterArchived(all, includeArchived = false).size)
        assertEquals(2, SessionStore.filterArchived(all, includeArchived = true).size)
    }

    @Test
    fun `坏缓存文本退回空列表而不是抛错`() {
        assertEquals(emptyList<SessionSummary>(), SessionStore.decode("{not json"))
        assertEquals(emptyList<SessionSummary>(), SessionStore.decode(""))
    }
}
