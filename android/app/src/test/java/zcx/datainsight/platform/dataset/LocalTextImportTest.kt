package zcx.datainsight.platform.dataset

import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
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

    @Test
    fun `表格逐行保留并收页眉脚注且丢掉域代码`() {
        val xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
              <w:body>
                <w:p><w:r><w:t>正文首段。</w:t></w:r><w:r><w:instrText>HYPERLINK \l _Toc1</w:instrText></w:r></w:p>
                <w:tbl>
                  <w:tr><w:tc><w:p><w:r><w:t>监测项目</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>报警值</w:t></w:r></w:p></w:tc></w:tr>
                  <w:tr><w:tc><w:p><w:r><w:t>地表沉降</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>40</w:t></w:r></w:p></w:tc></w:tr>
                </w:tbl>
                <w:p><w:r><w:t>正文尾段。</w:t></w:r></w:p>
              </w:body>
            </w:document>""".trimIndent()
        val header = """<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>项目监测方案页眉</w:t></w:r></w:p></w:hdr>"""
        val footer = """<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>12</w:t></w:r></w:p></w:ftr>"""
        val notes = """<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote id="1"><w:p><w:r><w:t>脚注补充说明</w:t></w:r></w:p></w:footnote></w:footnotes>"""
        val bytes = zipOf(
            "word/document.xml" to xml,
            "word/header1.xml" to header,
            "word/footer1.xml" to footer,
            "word/footnotes.xml" to notes,
        )
        val prose = LocalTextImport.parse("方案.docx", bytes)
        val text = prose.content.segments.joinToString("\n") { it.text }
        assertEquals(1, prose.tableCount)
        assertTrue(text.contains("正文首段。"))
        assertTrue("表头必须按行保留：$text", text.contains("监测项目 | 报警值"))
        assertTrue("数据行必须按行保留：$text", text.contains("地表沉降 | 40"))
        assertTrue(text.contains("正文尾段。"))
        assertTrue(text.contains("项目监测方案页眉"))
        assertTrue(text.contains("脚注补充说明"))
        assertTrue("页码不进入正文：$text", !text.contains("12"))
        assertTrue("域代码必须丢弃：$text", !text.contains("HYPERLINK"))
    }

    @Test
    fun `多张表格都进入正文并计数`() {
        val cell = { v: String -> "<w:tc><w:p><w:r><w:t>$v</w:t></w:r></w:p></w:tc>" }
        val table = { rows: List<List<String>> ->
            "<w:tbl>" + rows.joinToString("") { r -> "<w:tr>" + r.joinToString("") { cell(it) } + "</w:tr>" } + "</w:tbl>"
        }
        val body = "<w:p><w:r><w:t>说明</w:t></w:r></w:p>" +
            table(listOf(listOf("a", "b"), listOf("1", "2"))) +
            table(listOf(listOf("x", "y"), listOf("3", "4")))
        val xml = "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>$body</w:body></w:document>"
        val prose = LocalTextImport.parse("two.docx", zipOf("word/document.xml" to xml))
        val text = prose.content.segments.joinToString("\n") { it.text }
        assertEquals(2, prose.tableCount)
        assertTrue(text.contains("a | b"))
        assertTrue(text.contains("x | y"))
        assertEquals(2, text.split("【表格开始】").size - 1)
    }

    private fun zipOf(vararg entries: Pair<String, String>): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            for ((name, text) in entries) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(text.toByteArray(Charsets.UTF_8))
                zip.closeEntry()
            }
        }
        return out.toByteArray()
    }
}
