package zcx.datainsight.platform.domain.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DomainModelTest {
    private fun dataset(rows: Int = 0, columns: Int = 0, proseChars: Int = 0) = Dataset(
        id = "ds_1",
        name = "样例",
        rows = rows,
        columns = columns,
        importedAtMs = 1L,
        proseChars = proseChars,
    )

    @Test
    fun `表格记录的形状是表格`() {
        assertEquals(DatasetShape.Table(3, 2), dataset(rows = 3, columns = 2).shape)
    }

    @Test
    fun `正文记录的形状是正文`() {
        assertEquals(DatasetShape.Prose(25), dataset(proseChars = 25).shape)
    }

    @Test
    fun `混合记录同时带表与正文`() {
        assertEquals(DatasetShape.Mixed(1, 2, 25), dataset(rows = 1, columns = 2, proseChars = 25).shape)
    }

    @Test
    fun `只有终态才算结束`() {
        val base = AnalysisRun(datasetId = "ds_1", goal = "", choices = emptyMap(), status = RunStatus.RUNNING)
        assertFalse(base.isTerminal)
        for (status in RunStatus.terminal) {
            assertTrue(base.copy(status = status).isTerminal)
        }
        assertFalse(base.copy(status = RunStatus.IDLE).isTerminal)
    }

    @Test
    fun `导出格式的扩展名与数据依赖`() {
        assertEquals("md", ExportFormat.MD.extension)
        assertFalse(ExportFormat.MD.needsDataset)
        assertTrue(ExportFormat.CSV.needsDataset)
        assertTrue(ExportFormat.JSON.needsDataset)
    }

    @Test
    fun `不使用 AI 模型没有通道`() {
        val rule = ModelChoice(
            id = "rule",
            label = "不使用 AI 模型",
            sourceLabel = "本机",
            channel = null,
            ready = true,
        )
        assertNull(rule.channel)
        assertTrue(rule.ready)
    }
}
