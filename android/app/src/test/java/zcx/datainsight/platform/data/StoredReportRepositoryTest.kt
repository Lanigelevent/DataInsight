package zcx.datainsight.platform.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.domain.model.Report

class StoredReportRepositoryTest {
    @Test
    fun `归档保存 列表 删除`() {
        var stored = emptyList<ArchivedReport>()
        val repo = StoredReportRepository(
            load = { stored },
            store = { stored = it },
            toArchive = { report, now ->
                ArchivedReport(report.id, now, report.headline, "测试由谁生成 · 20:00", report.body, report.auxiliary)
            },
            now = { 100L },
        )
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
}
