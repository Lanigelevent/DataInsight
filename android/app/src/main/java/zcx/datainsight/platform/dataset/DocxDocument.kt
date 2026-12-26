package zcx.datainsight.platform.dataset

/** DOCX 源文件的结构计数：表格标签数与引用图片总数（光栅 + 矢量）。 */
data class DocxDocumentCounts(val tableCount: Int, val imageCount: Int)

object DocxDocument {
    private val TABLE_TAG = Regex("<w:tbl\\b")

    fun counts(bytes: ByteArray): DocxDocumentCounts {
        val xml = SafeZip.entry(bytes, "word/document.xml")?.toString(Charsets.UTF_8)
        val tables = xml?.let { TABLE_TAG.findAll(it).count() } ?: 0
        val images = DocxImages.referenced(bytes)
        return DocxDocumentCounts(tables, images.total)
    }
}
