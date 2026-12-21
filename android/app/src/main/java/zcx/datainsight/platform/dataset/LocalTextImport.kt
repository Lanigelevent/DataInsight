package zcx.datainsight.platform.dataset

import com.stragent.core.dataset.TextContent
import java.io.ByteArrayInputStream
import java.util.zip.ZipInputStream
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.Attributes
import org.xml.sax.helpers.DefaultHandler
import zcx.datainsight.platform.text.ProseSegments

/** 正文导入结果：格式、段落（上游 TextContent 形状）、如实说明、非 UTF-8 时的解码名。 */
data class ProseImport(
    val format: String,
    val content: TextContent,
    val notes: List<String> = emptyList(),
    val encoding: String? = null,
    /** DOCX 是否有表格之外的正文段落；纯表格文档仍走结构化表格路。 */
    val hasBodyParagraphs: Boolean = true,
)

/**
 * T1（文本第二链）：**正文**导入的兄弟路径。
 *
 * 为什么不改 `LocalTableImport`：那条路被 `LocalImportParityTest` 拿引擎冻结基准逐格比，
 * 改它的分派就是破基准。所以这里另开一条，表格那条的字节与判定顺序逐字不动。
 *
 * 范围：txt / md / markdown / text 的全文，docx 的**全部正文与表格文字**（按文档顺序收 `w:p`）。
 * PDF 与旧二进制（OLE）走 [LocalMaterialImport]；这里不再把表格文字静默丢掉。
 * 解码复用 `LocalTextDecode` 的六档（GB18030 那一档不在这里重造）。
 */
object LocalTextImport {
    const val MAX_FILE_BYTES = 25L * 1024 * 1024

    private val PROSE_EXT = setOf("txt", "md", "markdown", "text")
    private val PDF_MAGIC = "%PDF".toByteArray(Charsets.ISO_8859_1)
    private val OLE_MAGIC = byteArrayOf(0xD0.toByte(), 0xCF.toByte(), 0x11.toByte(), 0xE0.toByte())

    fun parse(fileName: String, bytes: ByteArray): ProseImport {
        require(bytes.isNotEmpty()) { "文件是空的（0 字节），没有可总结的正文" }
        require(bytes.size.toLong() <= MAX_FILE_BYTES) {
            "文件超过 ${MAX_FILE_BYTES / (1024 * 1024)} MB 上限，请先在原工具里拆分"
        }
        require(!LocalImportFormats.startsWith(bytes, PDF_MAGIC)) {
            "PDF 不在文本导入范围内（要接需另行拍板）；请另存为 txt / md / docx"
        }
        require(!LocalImportFormats.startsWith(bytes, OLE_MAGIC)) {
            "旧版二进制文档（doc / xls / et）读不出正文，请另存为 docx 或 txt"
        }
        val ext = LocalImportFormats.extensionOf(fileName)
        if (LocalImportFormats.looksLikeZip(bytes)) return docx(bytes, ext)
        return plain(ext, bytes)
    }

    /** 形状闸的候选信号：只说"这份要不要试正文路"，不替形状闸下结论。 */
    fun isProseCandidate(fileName: String): Boolean {
        val ext = LocalImportFormats.extensionOf(fileName)
        return ext in PROSE_EXT || ext == "docx"
    }

    private fun plain(ext: String, bytes: ByteArray): ProseImport {
        require(ext in PROSE_EXT) {
            "文本导入支持 txt / md / docx 正文；其他材料请使用统一「导入文件」（支持 ${LocalImportFormats.supportedList()}）"
        }
        val decoded = LocalTextDecode.decode(bytes)
        require(!decoded.text.contains('\u0000')) { "文件里有 NUL 字节，像是二进制冒充文本" }
        require(decoded.text.isNotBlank()) { "文件解码后没有正文（只有空白）" }
        val notes = ArrayList<String>()
        if (decoded.encoding != "utf-8") notes.add("按 ${decoded.encoding} 解码")
        val encoding = if (decoded.encoding == "utf-8") null else decoded.encoding
        return ProseImport(ext, ProseSegments.content(decoded.text), notes, encoding)
    }

    private fun docx(bytes: ByteArray, ext: String): ProseImport {
        require(ext == "docx") { "这个 zip 封装不是 docx，正文导入只认 docx（其他材料请使用统一「导入文件」）" }
        val extracted = docxParagraphs(bytes)
        require(extracted.text.isNotBlank()) { "这份 docx 没有可提取的正文或表格文字" }
        val notes = listOf("已提取全部正文与表格文字；结构化统计另取最大表格")
        return ProseImport(
            "docx",
            ProseSegments.content(extracted.text),
            notes,
            null,
            hasBodyParagraphs = extracted.bodyParagraphs > 0,
        )
    }

    private data class DocxExtraction(val text: String, val bodyParagraphs: Int)

    /** ZIP + JDK SAX：按文档顺序收全部 w:p，表格单元格也保留，避免只分析最大表。 */
    private fun docxParagraphs(bytes: ByteArray): DocxExtraction {
        val xml = zipEntry(bytes, "word/document.xml")
            ?: throw IllegalArgumentException("这个 docx 里没有 word/document.xml，读不出正文")
        val out = StringBuilder()
        var bodyParagraphs = 0
        val handler = object : DefaultHandler() {
            var tableDepth = 0
            var inParagraph = false
            val paragraph = StringBuilder()

            override fun startElement(uri: String?, localName: String?, qName: String?, attributes: Attributes?) {
                if (qName == "w:tbl") {
                    if (tableDepth == 0) out.append("\n\n【表格开始】\n")
                    tableDepth += 1
                }
                if (qName == "w:p") {
                    inParagraph = true
                    paragraph.setLength(0)
                }
                if (inParagraph && qName == "w:tab") paragraph.append(' ')
                if (inParagraph && qName == "w:br") paragraph.append('\n')
            }

            override fun endElement(uri: String?, localName: String?, qName: String?) {
                if (qName == "w:tbl") {
                    tableDepth -= 1
                    if (tableDepth == 0) out.append("\n【表格结束】\n\n")
                }
                if (qName == "w:p") {
                    if (inParagraph && paragraph.isNotBlank()) {
                        out.append(paragraph).append("\n\n")
                        if (tableDepth == 0) bodyParagraphs += 1
                    }
                    inParagraph = false
                }
            }

            override fun characters(ch: CharArray?, start: Int, length: Int) {
                if (inParagraph) paragraph.append(ch, start, length)
            }
        }
        SAXParserFactory.newInstance().newSAXParser().parse(ByteArrayInputStream(xml), handler)
        return DocxExtraction(out.toString(), bodyParagraphs)
    }

    private fun zipEntry(bytes: ByteArray, name: String): ByteArray? {
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: return null
                if (entry.name == name) return zip.readBytes()
                zip.closeEntry()
            }
        }
    }
}
