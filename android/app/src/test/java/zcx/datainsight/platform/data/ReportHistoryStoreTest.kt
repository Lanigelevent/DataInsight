package zcx.datainsight.platform.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.ArchivedReport

class ReportHistoryStoreTest {
    private fun entry(id: String) = ArchivedReport(id, 1L, id, "测试", "正文")

    @Test
    fun `串行变换 落盘成功才通知 失败不改状态`() {
        var persisted = listOf(entry("a"))
        var observed = persisted
        var ok = true
        val store = ReportHistoryStore(
            load = { persisted },
            persist = { next ->
                if (!ok) return@ReportHistoryStore false
                persisted = next
                true
            },
            onChanged = { observed = it },
        )
        assertTrue(store.mutate { it + entry("b") })
        assertEquals(listOf("a", "b"), persisted.map { it.id })
        assertEquals(listOf("a", "b"), observed.map { it.id })

        ok = false
        assertFalse(store.mutate { it + entry("c") })
        assertEquals("落盘失败不得改内存态", listOf("a", "b"), observed.map { it.id })
        assertEquals(listOf("a", "b"), persisted.map { it.id })
    }

    @Test
    fun `两个入口交替写入不互相覆盖`() {
        var persisted = emptyList<ArchivedReport>()
        val store = ReportHistoryStore(load = { persisted }, persist = { persisted = it; true }, onChanged = {})
        repeat(5) { i -> store.mutate { it + entry("a$i") } }
        repeat(5) { i -> store.mutate { it + entry("b$i") } }
        assertEquals(10, persisted.size)
    }
}
