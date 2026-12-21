package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 导出格式矩阵：客户端只此一份，报告与数据集各一张表。 */
class ExportFormatsTest {
    @Test
    fun `报告格式不含 TSV`() {
        assertEquals(
            listOf("md", "html", "pdf", "docx", "xlsx", "csv", "json"),
            ExportFormat.report.map { it.id },
        )
        assertNull(ExportFormat.report.firstOrNull { it.id == "tsv" })
    }

    @Test
    fun `数据集格式是数据表四种`() {
        assertEquals(
            listOf("csv", "tsv", "json", "xlsx"),
            ExportFormat.dataset.map { it.id },
        )
    }

    @Test
    fun `七种格式的实现都在客户端 engine 位不再有 true`() {
        /* 批 CQ 起七种都由 `platform/export/` 生成；`engine` 留作历史读数，
         * 任何一格翻回 true 都会让界面以为文件由引擎生成（而那条路已经没人走）。 */
        assertTrue("engine 位今天必须是常数 false", ExportFormat.entries.none { it.engine })
        assertEquals(8, ExportFormat.entries.size)
        assertNotNull(ExportFormat.byId("pdf"))
    }

    @Test
    fun `数据表格式都要求数据集 PDF 不要求`() {
        val needDataset = ExportFormat.entries.filter { it.needsDataset }.map { it.id }
        assertEquals(listOf("csv", "tsv", "json"), needDataset)
        assertFalse(ExportFormat.PDF.needsDataset)
    }

    @Test
    fun `byId 认得出全部格式 认不出就空`() {
        for (format in ExportFormat.entries) {
            assertEquals(format, ExportFormat.byId(format.id))
        }
        assertNull(ExportFormat.byId("xls"))
        assertNull(ExportFormat.byId(""))
    }

    @Test
    fun `文件名主体去路径去保留字符保留中文与和号`() {
        assertEquals("销售_分析", ExportFormat.safeName("销售/分析"))
        assertEquals("a_b_c", ExportFormat.safeName("a\\b:c"))
        assertEquals("10月_门店", ExportFormat.safeName("  10月   门店  "))
        assertEquals("R&D_报告", ExportFormat.safeName("R&D 报告"))
    }

    @Test
    fun `文件名主体长度封顶四十 兜底不空`() {
        val long = "报".repeat(60)
        assertEquals(40, ExportFormat.safeName(long).length)
        assertEquals("分析报告", ExportFormat.safeName(""))
        assertEquals("分报", ExportFormat.safeName("分报", fallback = "不该用到"))
    }

    @Test
    fun `控制字符被滤掉`() {
        assertEquals("ab", ExportFormat.safeName("a\u0001b"))
    }

    @Test
    fun `每种格式的扩展名与 mime 都不空`() {
        for (format in ExportFormat.entries) {
            assertTrue(format.extension.isNotBlank())
            assertTrue(format.mime.contains("/"))
            assertTrue(format.note.isNotBlank())
        }
    }
}
