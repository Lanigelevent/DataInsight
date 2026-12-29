package zcx.datainsight.platform.data

import java.io.File
import java.io.IOException
import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.domain.model.Report

class StoredReportRepositoryTest {
    private fun repo(dir: File): StoredReportRepository {
        val store = ReportHistoryStore(ReportHistoryFiles(dir), { emptyList() }, {})
        return StoredReportRepository(
            history = store,
            toArchive = { report, now ->
                ArchivedReport(report.id, now, report.headline, "测试由谁生成 · 20:00", report.body, report.auxiliary)
            },
            now = { 100L },
        )
    }

    @Test
    fun `归档保存 列表 删除`() = runBlocking {
        val dir = Files.createTempDirectory("di-repo-test").toFile()
        val repo = repo(dir)
        val id = repo.save(Report(id = "r1", datasetId = "ds_1", headline = "标题", body = "正文"))
        assertEquals("r1", id)
        val saved = repo.list().single()
        assertEquals("标题", saved.headline)
        assertEquals("正文", saved.body)
        assertEquals(100L, saved.savedAtMs)

        repo.delete("r1")
        assertTrue(repo.list().isEmpty())

        repo.save(Report(id = "r2", datasetId = "ds_1", headline = "第二份", body = "正文"))
        repo.clear()
        assertTrue(repo.list().isEmpty())
    }

    @Test
    fun `写入失败抛 IOException 不冒充归档成功`() = runBlocking {
        val dir = Files.createTempDirectory("di-repo-fail").toFile()
        val blocker = File(dir, "not-a-directory").apply { writeText("x") }
        val repo = repo(blocker)
        val result = runCatching { repo.save(Report(id = "r1", datasetId = "ds_1", headline = "标题", body = "正文")) }
        assertTrue(result.exceptionOrNull() is IOException)
    }
}
