package zcx.datainsight.platform.dataset

import java.io.ByteArrayInputStream
import org.xml.sax.Attributes
import org.xml.sax.helpers.DefaultHandler

/** DOCX 正文/表格/页眉脚注的文字提取器；与导入决策分开，单测可直接对提取结果。 */
internal object DocxTextExtractor {
private val AUX_PART = Regex("word/(?:header\\d+|footer\\d+|footnotes|endnotes)\\.xml")
private val PAGE_NUMBER = Regex("^\\d+$")

data class Extracted(val text: String, val bodyParagraphs: Int, val tableCount: Int)

/** ZIP + JDK SAX：正文按文档顺序收 w:t（忽略域代码），表格按行保留成「单元格 | 单元格」。 */
fun extract(bytes: ByteArray): Extracted {
    val xml = zipEntry(bytes, "word/document.xml")
        ?: throw IllegalArgumentException("这个 docx 里没有 word/document.xml，读不出正文")
    val out = StringBuilder()
    var bodyParagraphs = 0
    var tableCount = 0
    val handler = object : DefaultHandler() {
        var tableDepth = 0
        var inParagraph = false
        var inText = false
        val paragraph = StringBuilder()
        val cellParagraphs = ArrayList<String>()
        val row = ArrayList<String>()
        val rows = ArrayList<String>()

        fun openTable() {
            if (tableDepth == 0) {
                tableCount += 1
                rows.clear()
                out.append("\n\n【表格开始】\n")
            }
            tableDepth += 1
        }

        fun closeTable() {
            tableDepth -= 1
            if (tableDepth == 0) {
                for (item in rows) out.append(item).append('\n')
                out.append("【表格结束】\n\n")
                rows.clear()
            }
        }

        fun closeParagraph() {
            if (inParagraph) {
                val value = paragraph.toString().trim()
                if (tableDepth > 0) {
                    if (value.isNotEmpty()) cellParagraphs.add(value)
                } else if (value.isNotEmpty()) {
                    out.append(value).append("\n\n")
                    bodyParagraphs += 1
                }
            }
            inParagraph = false
            paragraph.setLength(0)
        }

        fun closeCell() {
            if (tableDepth == 1) {
                row.add(cellParagraphs.joinToString(" ").trim())
                cellParagraphs.clear()
            }
        }

        fun closeRow() {
            if (tableDepth == 1) {
                if (row.any { it.isNotBlank() }) rows.add(row.joinToString(" | "))
                row.clear()
            }
        }

        override fun startElement(uri: String?, localName: String?, qName: String?, attributes: Attributes?) {
            when (qName) {
                "w:tbl" -> openTable()
                "w:tr" -> if (tableDepth == 1) row.clear()
                "w:tc" -> if (tableDepth == 1) cellParagraphs.clear()
                "w:p" -> {
                    inParagraph = true
                    paragraph.setLength(0)
                }
                "w:t" -> inText = true
                "w:tab", "w:br" -> if (inParagraph) paragraph.append(' ')
            }
        }

        override fun endElement(uri: String?, localName: String?, qName: String?) {
            when (qName) {
                "w:t" -> inText = false
                "w:p" -> closeParagraph()
                "w:tc" -> closeCell()
                "w:tr" -> closeRow()
                "w:tbl" -> closeTable()
            }
        }

        override fun characters(ch: CharArray?, start: Int, length: Int) {
            if (inParagraph && inText) paragraph.append(ch, start, length)
        }
    }
    SafeXml.newSaxParser().parse(ByteArrayInputStream(xml), handler)
    appendAuxiliary(bytes, out)
    return Extracted(out.toString(), bodyParagraphs, tableCount)
}

/** 页眉/页脚/脚注/尾注里的非页码文字补入全文；重复文字只记一次。 */
private fun appendAuxiliary(bytes: ByteArray, out: StringBuilder) {
    val names = runCatching { SafeZip.entries(bytes) }.getOrDefault(emptySet())
    val parts = names.filter { AUX_PART.matches(it) }
        .sortedWith(compareBy({ auxOrder(it) }, { it }))
    val seen = HashSet<String>()
    for (part in parts) {
        val xml = SafeZip.entry(bytes, part)
        if (xml != null) appendAuxPart(part, xml, seen, out)
    }
}

private fun appendAuxPart(part: String, xml: ByteArray, seen: MutableSet<String>, out: StringBuilder) {
    val paragraphs = runCatching { extractParagraphs(xml) }.getOrDefault(emptyList())
    val kept = paragraphs.filter { it.isNotBlank() && !PAGE_NUMBER.matches(it) && seen.add(it) }
    if (kept.isEmpty()) return
    out.append("\n\n【${auxLabel(part)}】\n")
    for (text in kept) out.append(text).append("\n\n")
}

private fun auxOrder(part: String): Int = when {
    part.contains("/header") -> 0
    part.contains("/footer") -> 1
    part.endsWith("footnotes.xml") -> 2
    else -> 3
}

private fun auxLabel(part: String): String = when {
    part.contains("/header") -> "页眉"
    part.contains("/footer") -> "页脚"
    part.endsWith("footnotes.xml") -> "脚注"
    else -> "尾注"
}

private fun extractParagraphs(xml: ByteArray): List<String> {
    val out = ArrayList<String>()
    val handler = object : DefaultHandler() {
        var inParagraph = false
        var inText = false
        val paragraph = StringBuilder()

        override fun startElement(uri: String?, localName: String?, qName: String?, attributes: Attributes?) {
            when (qName) {
                "w:p" -> {
                    inParagraph = true
                    paragraph.setLength(0)
                }
                "w:t" -> inText = true
                "w:tab", "w:br" -> if (inParagraph) paragraph.append(' ')
            }
        }

        override fun endElement(uri: String?, localName: String?, qName: String?) {
            when (qName) {
                "w:t" -> inText = false
                "w:p" -> {
                    if (inParagraph) {
                        val value = paragraph.toString().trim()
                        if (value.isNotEmpty()) out.add(value)
                    }
                    inParagraph = false
                    paragraph.setLength(0)
                }
            }
        }

        override fun characters(ch: CharArray?, start: Int, length: Int) {
            if (inParagraph && inText) paragraph.append(ch, start, length)
        }
    }
    SafeXml.newSaxParser().parse(ByteArrayInputStream(xml), handler)
    return out
}


private fun zipEntry(bytes: ByteArray, name: String): ByteArray? = SafeZip.entry(bytes, name)
}
