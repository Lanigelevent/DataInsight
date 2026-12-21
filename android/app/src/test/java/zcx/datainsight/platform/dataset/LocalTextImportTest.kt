package zcx.datainsight.platform.dataset

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.text.TextStats

/**
 * T1：正文导入的兄弟路径。表格那条（LocalTableImport / 引擎冻结基准）本件一格不动，
 * 这里只证"文字进得来、坏文件不冒充空文本、docx 只取正文段落"。
 */
class LocalTextImportTest {

    private fun bytes(name: String): ByteArray = File("src/test/resources/$name").readBytes()

    @Test
    fun `txt 全文进得来且段号从一开始`() {
        val prose = LocalTextImport.parse("note.txt", "第一段一句。\n\n第二段一句。".toByteArray())
        assertEquals("txt", prose.format)
        assertEquals(2, prose.content.segments.size)
        assertEquals(listOf(1, 2), prose.content.segments.map { it.index })
        assertNull(prose.encoding)
        assertTrue(prose.notes.isEmpty())
    }

    @Test
    fun `md 正文的结构树能被确定性统计读到`() {
        val prose = LocalTextImport.parse("readme.md", "# 标题\n\n正文一句。".toByteArray())
        assertEquals("md", prose.format)
        val stats = TextStats.of(prose.content)
        assertEquals(listOf("标题"), stats.outline.map { it.title })
        assertEquals(1, stats.sentenceCount)
    }

    @Test
    fun `GB18030 正文如实报解码名`() {
        val raw = "门店销售回升。".toByteArray(charset("GB18030"))
        val prose = LocalTextImport.parse("gbk.txt", raw)
        assertEquals("gb18030", prose.encoding)
        assertTrue(prose.notes.any { it.contains("按 gb18030 解码") })
        assertTrue(prose.content.segments.first().text.contains("门店销售"))
    }

    @Test
    fun `docx 正文与全部表格文字都进入全文`() {
        val prose = LocalTextImport.parse("report.docx", bytes("import-prose.docx"))
        assertEquals("docx", prose.format)
        val text = prose.content.segments.joinToString("\n") { it.text }
        assertTrue(text.contains("门店销售在本季度回升。"))
        assertTrue(text.contains("东城店贡献最大，西城店持平。"))
        assertTrue("表格单元格必须进入全文，不能只统计最大表", text.contains("store"))
        assertTrue("表格数值必须进入全文", text.contains("2400"))
        assertTrue(prose.notes.any { it.contains("全部正文与表格文字") })
    }

    @Test
    fun `只有表格的 docx 也能抽出可分析文字`() {
        val prose = LocalTextImport.parse("tableonly.docx", bytes("import-prose-tableonly.docx"))
        val text = prose.content.segments.joinToString("\n") { it.text }
        assertTrue(text.contains("store"))
        assertTrue(text.contains("2400"))
    }

    @Test
    fun `空文件与坏文件各有自己的话`() {
        val empty = runCatching { LocalTextImport.parse("a.txt", ByteArray(0)) }.exceptionOrNull()
        assertTrue(empty!!.message!!.contains("空的（0 字节）"))
        val pdf = runCatching { LocalTextImport.parse("a.txt", "%PDF-1.7".toByteArray()) }.exceptionOrNull()
        assertTrue(pdf!!.message!!.contains("PDF 不在文本导入范围"))
        val nul = runCatching { LocalTextImport.parse("a.txt", "正文\u0000尾巴".toByteArray()) }.exceptionOrNull()
        assertTrue(nul!!.message!!.contains("NUL"))
        val blank = runCatching { LocalTextImport.parse("a.txt", "   \n\n ".toByteArray()) }.exceptionOrNull()
        assertTrue(blank!!.message!!.contains("没有正文"))
    }

    @Test
    fun `表格扩展名不被正文路吞掉`() {
        val error = runCatching { LocalTextImport.parse("a.csv", "store,sales\neast,2400\n".toByteArray()) }
            .exceptionOrNull()
        assertTrue(error is IllegalArgumentException)
        assertTrue(error!!.message!!.contains("导入文件"))
    }

    @Test
    fun `候选信号只说要不要试正文路`() {
        assertTrue(LocalTextImport.isProseCandidate("a.txt"))
        assertTrue(LocalTextImport.isProseCandidate("a.md"))
        assertTrue(LocalTextImport.isProseCandidate("a.docx"))
        assertTrue(!LocalTextImport.isProseCandidate("a.csv"))
        assertTrue(!LocalTextImport.isProseCandidate("a.xlsx"))
    }
}