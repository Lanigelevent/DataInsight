package zcx.datainsight.platform.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.SessionSummary

class StoredSessionRepositoryTest {
    @Test
    fun `列表 查找 改名 归档 删除`() {
        var stored = listOf(
            SessionSummary(
                id = "s1", agentId = "a1", datasetId = "ds_1", title = "标题1",
                createdAt = 1L, updatedAt = 10L, archived = false, reportId = "r1", messageCount = 2,
            ),
            SessionSummary(
                id = "s2", agentId = "a1", datasetId = "ds_2", title = "标题2",
                createdAt = 2L, updatedAt = 20L, archived = false, reportId = null, messageCount = 0,
            ),
        )
        val repo = StoredSessionRepository({ stored }, { stored = it })
        assertTrue("有消息或报告的会话才进历史", stored[0].visible)
        assertFalse("失败留下的空会话不占历史条数", stored[1].visible)
        assertEquals(2, repo.list().size)
        assertEquals("s1", repo.find("s1")?.id)

        repo.rename("s1", "新标题")
        assertEquals("新标题", repo.find("s1")?.title)

        repo.archive("s1", true)
        assertTrue(repo.find("s1")!!.archived)

        repo.delete("s1")
        assertNull(repo.find("s1"))
        assertEquals(1, repo.list().size)
    }
}
