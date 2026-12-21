package zcx.datainsight.platform.dataset

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.Attributes
import org.xml.sax.helpers.DefaultHandler

/** OOXML 材料包的有界读取：限制条目数、单条目与总解压体积，避免压缩包炸弹。 */
internal object LocalMaterialZip {
    private const val MAX_ENTRIES = 512
    private const val MAX_ENTRY_BYTES = 8 * 1024 * 1024
    private const val MAX_TOTAL_BYTES = 32 * 1024 * 1024

    fun text(bytes: ByteArray, accept: (ZipEntry) -> Boolean): List<Pair<String, String>> {
        val file = File.createTempFile("di-material", ".zip").apply { writeBytes(bytes) }
        return try {
            ZipFile(file).use { zip ->
                val selected = zip.entries().asSequence().filter(accept)
                    .sortedBy { it.name.substringAfterLast("slide").substringBefore('.').toIntOrNull() ?: Int.MAX_VALUE }
                    .take(MAX_ENTRIES + 1).toList()
                require(selected.size <= MAX_ENTRIES) { "材料包条目过多，已停止解析" }
                var total = 0L
                selected.map { entry ->
                    val data = readLimited(zip.getInputStream(entry), MAX_ENTRY_BYTES)
                    total += data.size
                    require(total <= MAX_TOTAL_BYTES) { "材料包解压后内容过大，已停止解析" }
                    entry.name to xmlText(data)
                }
            }
        } finally {
            file.delete()
        }
    }

    fun entry(bytes: ByteArray, name: String): ByteArray? {
        val file = File.createTempFile("di-material-entry", ".zip").apply { writeBytes(bytes) }
        return try {
            ZipFile(file).use { zip ->
                zip.getEntry(name)?.let { readLimited(zip.getInputStream(it), MAX_ENTRY_BYTES) }
            }
        } finally {
            file.delete()
        }
    }

    fun tableRows(xml: ByteArray): List<List<String>> {
        val rows = mutableListOf<List<String>>()
        val handler = object : DefaultHandler() {
            var row: MutableList<String>? = null
            var cell: StringBuilder? = null
            override fun startElement(uri: String?, localName: String?, qName: String?, attributes: Attributes?) {
                when (qName) {
                    "a:tr" -> row = mutableListOf()
                    "a:tc" -> cell = StringBuilder()
                }
            }
            override fun characters(ch: CharArray?, start: Int, length: Int) {
                cell?.append(ch, start, length)
            }
            override fun endElement(uri: String?, localName: String?, qName: String?) {
                when (qName) {
                    "a:tc" -> {
                        row?.add(cell?.toString()?.trim().orEmpty())
                        cell = null
                    }
                    "a:tr" -> {
                        row?.let { rows.add(it.toList()) }
                        row = null
                    }
                }
            }
        }
        SAXParserFactory.newInstance().newSAXParser().parse(ByteArrayInputStream(xml), handler)
        return rows
    }

    private fun xmlText(xml: ByteArray): String {
        val out = StringBuilder()
        val handler = object : DefaultHandler() {
            var paragraph = false
            override fun startElement(uri: String?, localName: String?, qName: String?, attributes: Attributes?) {
                if (qName == "a:p") paragraph = true
            }
            override fun characters(ch: CharArray?, start: Int, length: Int) {
                if (paragraph) out.append(ch, start, length)
            }
            override fun endElement(uri: String?, localName: String?, qName: String?) {
                if (qName == "a:p") {
                    out.append('\n')
                    paragraph = false
                }
            }
        }
        SAXParserFactory.newInstance().newSAXParser().parse(ByteArrayInputStream(xml), handler)
        return out.toString().lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.joinToString("\n")
    }

    private fun readLimited(input: InputStream, max: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        var total = 0
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            total += read
            require(total <= max) { "材料包单个条目解压后超过上限，已停止解析" }
            out.write(buffer, 0, read)
        }
        return out.toByteArray()
    }
}
