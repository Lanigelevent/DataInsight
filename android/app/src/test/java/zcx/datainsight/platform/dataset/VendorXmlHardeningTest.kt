package zcx.datainsight.platform.dataset

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.vendor.stragent.parseDocxTables
import zcx.datainsight.vendor.stragent.parseFlatOds
import zcx.datainsight.vendor.stragent.parseXlsx

/** I-3 安全加固（2026-12-29）：vendor 的 xlsx/ods/docx 解析入口拒绝 DOCTYPE/实体声明，正常文件不受影响。 */
class VendorXmlHardeningTest {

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

    private fun workbookXml(doctype: String = "") =
        """$doctype<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Sheet1" sheetId="1"/></sheets></workbook>"""

    private fun sheetXml() =
        """<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>列A</t></is></c><c r="B1" t="inlineStr"><is><t>列B</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>x</t></is></c><c r="B2"><v>2</v></c></row></sheetData></worksheet>"""

    @Test
    fun `正常 xlsx 经加固解析器仍可读`() {
        val bytes = zipOf("xl/workbook.xml" to workbookXml(), "xl/worksheets/sheet1.xml" to sheetXml())
        val sheets = parseXlsx(ByteArrayInputStream(bytes))
        assertEquals(1, sheets.size)
        assertEquals(listOf("列A", "列B"), sheets[0].table.columns)
        assertEquals(listOf(listOf("x", "2")), sheets[0].table.rows)
    }

    @Test
    fun `xlsx 含 DOCTYPE 时拒绝并给可读原因`() {
        val doctype = """<!DOCTYPE workbook [<!ENTITY x "boom">]>"""
        val bytes = zipOf("xl/workbook.xml" to workbookXml(doctype), "xl/worksheets/sheet1.xml" to sheetXml())
        val result = runCatching { parseXlsx(ByteArrayInputStream(bytes)) }
        assertTrue(result.isFailure)
        val message = result.exceptionOrNull()?.message.orEmpty()
        assertTrue(message, message.contains("DOCTYPE"))
    }

    @Test
    fun `docx 正文含 DOCTYPE 时拒绝`() {
        val doctype = """<!DOCTYPE document [<!ENTITY x "boom">]>"""
        val doc = """$doctype<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:t>a</w:t></w:tc><w:tc><w:t>b</w:t></w:tc></w:tr><w:tr><w:tc><w:t>1</w:t></w:tc><w:tc><w:t>2</w:t></w:tc></w:tr></w:tbl></w:body></w:document>"""
        val bytes = zipOf("word/document.xml" to doc)
        val result = runCatching { parseDocxTables(ByteArrayInputStream(bytes)) }
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()?.message.orEmpty().contains("DOCTYPE"))
    }

    @Test
    fun `fods 含 DOCTYPE 时拒绝`() {
        val xml = """<!DOCTYPE office:document-content [<!ENTITY x "boom">]><office:document-content><office:body><office:spreadsheet></office:spreadsheet></office:body></office:document-content>"""
        val result = runCatching { parseFlatOds(ByteArrayInputStream(xml.toByteArray())) }
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()?.message.orEmpty().contains("DOCTYPE"))
    }

    @Test
    fun `UTF-16 编码的 DOCTYPE 同样被拒`() {
        val head = "<!DOCTYPE office:document-content [<!ENTITY x \"boom\">]>".toByteArray(Charsets.UTF_16LE)
        val rest = "<office:document-content/>".toByteArray(Charsets.UTF_16LE)
        val bytes = ByteArray(2 + head.size + rest.size)
        bytes[0] = 0xFF.toByte()
        bytes[1] = 0xFE.toByte()
        head.copyInto(bytes, 2)
        rest.copyInto(bytes, 2 + head.size)
        val result = runCatching { parseFlatOds(ByteArrayInputStream(bytes)) }
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()?.message.orEmpty().contains("DOCTYPE"))
    }
}
