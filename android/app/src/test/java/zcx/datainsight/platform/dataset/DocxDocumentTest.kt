package zcx.datainsight.platform.dataset

import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Test

class DocxDocumentTest {
    @Test
    fun `统计源文件全部表格与引用图片总数`() {
        val xml = """<w:document xmlns:r="r">
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            <w:drawing><a:blip r:embed="rId1"/></w:drawing>
            <w:drawing><a:blip r:embed="rId2"/></w:drawing>
        </w:document>"""
        val rels = """<Relationships>
            <Relationship Id="rId1" Type="http://x/image" Target="media/image1.png"/>
            <Relationship Id="rId2" Type="http://x/image" Target="media/image2.wmf"/>
        </Relationships>"""
        val bytes = zip(
            "word/document.xml" to xml,
            "word/_rels/document.xml.rels" to rels,
            "word/media/image1.png" to "png",
            "word/media/image2.wmf" to "wmf",
        )
        val counts = DocxDocument.counts(bytes)
        assertEquals(2, counts.tableCount)
        assertEquals(2, counts.imageCount)
        assertEquals(DocxDocumentCounts(0, 0), DocxDocument.counts(zip("word/document.xml" to "<w:document/>")))
    }

    private fun zip(vararg entries: Pair<String, String>): ByteArray {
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
