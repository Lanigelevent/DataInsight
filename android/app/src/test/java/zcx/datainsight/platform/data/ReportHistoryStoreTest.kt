package zcx.datainsight.platform.data

import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.ArchivedReport

/** S-1（2026-12-29）：报告历史分文件存储 + 旧单串迁移 + diff 落盘 + 失败不改内存态。 */
class ReportHistoryStoreTest {
    private fun entry(id: String, savedAt: Long = 1L, markdown: String = "正文") =
        ArchivedReport(id, savedAt, id, "测试", markdown, auxiliary = "辅助")

    private fun tempDir(): File = Files.createTempDirectory("di-reports-test").toFile()

    private fun store(
        dir: File,
        legacy: List<ArchivedReport> = emptyList(),
        onChanged: (List<ArchivedReport>) -> Unit = {},
    ) = ReportHistoryStore(ReportHistoryFiles(dir), { legacy }, onChanged)

    @Test
    fun `首次加载把旧单串迁成每报告一文件且再读仍可见`() = runBlocking {
        val dir = tempDir()
        val legacy = listOf(entry("a", 2L, "第一份\n多行"), entry("b", 1L))
        var migrations = 0
        val first = ReportHistoryStore(ReportHistoryFiles(dir), { migrations += 1; legacy }, {})
        val loaded = first.load()
        assertEquals(listOf("a", "b"), loaded.map { it.id })
        assertEquals("第一份\n多行", loaded.first().markdown)
        assertEquals("辅助", loaded.first().auxiliary)

        // 第二次（模拟重启）：新实例、旧 prefs 依旧在——不应重复迁移，直接读文件库
        val second = ReportHistoryStore(ReportHistoryFiles(dir), { migrations += 1; legacy }, {})
        assertEquals(listOf("a", "b"), second.load().map { it.id })
        assertEquals(1, migrations)
    }

    @Test
    fun `新增 删除 清空按 diff 落盘并更新状态`() = runBlocking {
        val dir = tempDir()
        val changed = mutableListOf<List<String>>()
        val s = store(dir) { changed += it.map { e -> e.id } }
        assertTrue(s.mutate { it + entry("a", 2L) })
        assertTrue(s.mutate { it + entry("b", 1L) })
        assertEquals(listOf("a", "b"), s.snapshot().map { it.id })
        assertTrue(s.mutate { list -> list.filterNot { it.id == "a" } })
        assertEquals(listOf("b"), s.snapshot().map { it.id })
        // 重新从盘上读（新实例）与内存一致
        assertEquals(listOf("b"), store(dir).load().map { it.id })
        assertTrue(s.mutate { emptyList() })
        assertTrue(store(dir).load().isEmpty())
        assertEquals(listOf(listOf("a"), listOf("a", "b"), listOf("b"), emptyList()), changed)
    }

    @Test
    fun `落盘失败不改内存态也不通知`() = runBlocking {
        val dir = tempDir()
        val blocker = File(dir, "not-a-directory").apply { writeText("x") }
        var notified = 0
        val s = ReportHistoryStore(ReportHistoryFiles(blocker), { emptyList() }, { notified += 1 })
        assertFalse(s.mutate { it + entry("a") })
        assertTrue(s.snapshot().isEmpty())
        assertEquals(0, notified)
    }

    @Test
    fun `清空后重启不会被旧 prefs 复活`() = runBlocking {
        val dir = tempDir()
        val legacy = listOf(entry("old", 1L, "旧报告"))
        val first = store(dir, legacy)
        assertEquals(listOf("old"), first.load().map { it.id })
        assertTrue(first.mutate { emptyList() })
        // 重启（新实例、旧 prefs 仍在）：标记文件挡住二次迁移，清空不会被复活
        assertTrue(store(dir, legacy).load().isEmpty())
    }

    @Test
    fun `坏文件隔离跳过且不拖垮其他报告`() = runBlocking {
        val dir = tempDir()
        val s = store(dir)
        assertTrue(s.mutate { it + entry("ok", 5L, "正常正文") })
        File(dir, "broken.json").writeText("{ 这不是合法 JSON")
        File(dir, "rare.json").writeText("""{"schema":"other/1","id":"x"}""")
        val reread = store(dir).load()
        assertEquals(listOf("ok"), reread.map { it.id })
        assertEquals("正常正文", reread.single().markdown)
    }
}
