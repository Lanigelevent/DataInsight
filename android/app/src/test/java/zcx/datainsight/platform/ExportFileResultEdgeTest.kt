package zcx.datainsight.platform

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ExportFileResultEdgeTest {
    @Test
    fun `大小标签按 1024 进位覆盖 B KB MB`() {
        val base = ExportFileResult("md", "a.md", "text/markdown", 1, File("a.md"), "标题")
        assertEquals("1 B", base.sizeLabel)
        assertEquals("1023 B", base.copy(bytes = 1023).sizeLabel)
        assertEquals("1.0 KB", base.copy(bytes = 1024).sizeLabel)
        assertEquals("1.0 KB", base.copy(bytes = 1025).sizeLabel)
        assertEquals("2.0 MB", base.copy(bytes = 2L * 1024 * 1024).sizeLabel)
    }

    @Test
    fun `安全说明按命中原数据与边界分档`() {
        val raw = ExportFileResult("csv", "a.csv", "text/csv", 1, File("a.csv"), "标题", rawData = true)
        assertTrue(raw.safetyLines.any { it.contains("原文") || it.contains("数据") })
        val plain = ExportFileResult("md", "a.md", "text/markdown", 1, File("a.md"), "标题")
        assertTrue(plain.safetyLines.isEmpty())
    }
}
