package zcx.datainsight.platform.dataset

import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T3-b2b：docx 里多张表时**点名**（与 xlsx 多工作表同口径）——vendor 只交"最大的那一张"，
 * 本机在 sheetNotes 开着时如实说"共 N 张、只导入最大一张"；关着时不点名（开关同源）。
 */
class LocalTableImportDocxMultiTableTest {

    private fun cell(v: String) = "<w:tc><w:p><w:r><w:t>$v</w:t></w:r></w:p></w:tc>"

    private fun docxBytes(vararg tables: List<List<String>>): ByteArray {
        val body = tables.joinToString("") { rows ->
            "<w:tbl>" + rows.joinToString("") { r -> "<w:tr>" + r.joinToString("") { cell(it) } + "</w:tr>" } + "</w:tbl>"
        }
        val xml = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
            "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">" +
            "<w:body>$body</w:body></w:document>"
        val bos = ByteArrayOutputStream()
        ZipOutputStream(bos).use { zip ->
            zip.putNextEntry(ZipEntry("word/document.xml"))
            zip.write(xml.toByteArray(Charsets.UTF_8))
            zip.closeEntry()
        }
        return bos.toByteArray()
    }

    private val table1 = listOf(listOf("a", "b"), listOf("1", "2"), listOf("3", "4")) // 2 列 3 行
    private val table2 = listOf(listOf("x", "y", "z"), listOf("1", "2", "3")) // 3 列 2 行

    @Test
    fun `多张表按张数点名且只导入最大那张`() {
        val bytes = docxBytes(table1, table2)
        val t = LocalTableImport.parse("multi.docx", bytes, sheetNotes = true)
        assertEquals("导入的是最大的表（表1 两列）", 2, t.columns.size)
        assertTrue("要点名共几张：${t.notes}", t.notes.any { it.contains("2 张表格") && it.contains("最大") })
    }

    @Test
    fun `sheetNotes 关时不点名（与 xlsx 开关同源）`() {
        val off = LocalTableImport.parse("multi.docx", docxBytes(table1, table2), sheetNotes = false)
        assertTrue("关着开关不该出现多表点名：${off.notes}", off.notes.none { it.contains("张表格") })
    }
}
