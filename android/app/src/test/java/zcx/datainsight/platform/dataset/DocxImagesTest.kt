package zcx.datainsight.platform.dataset

import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DocxImagesTest {
    @Test
    fun `按正文引用顺序取光栅图并点名矢量图`() {
        val document = """
            <w:document xmlns:r="r">
              <w:drawing><a:blip r:embed="rId2"/></w:drawing>
              <w:drawing><a:blip r:embed="rId1"/></w:drawing>
              <w:drawing><a:blip r:embed="rId3"/></w:drawing>
            </w:document>
        """.trimIndent()
        val rels = """
            <Relationships>
              <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
              <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.jpeg"/>
              <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image3.wmf"/>
            </Relationships>
        """.trimIndent()
        val bytes = zip(
            "word/document.xml" to document,
            "word/_rels/document.xml.rels" to rels,
            "word/media/image1.png" to "png",
            "word/media/image2.jpeg" to "jpeg",
            "word/media/image3.wmf" to "wmf",
        )
        val set = DocxImages.referenced(bytes)
        assertEquals(listOf("word/media/image2.jpeg", "word/media/image1.png"), set.images.map { it.name })
        assertEquals(listOf("word/media/image3.wmf"), set.vectors.map { it.name })
        assertEquals(0, set.unsupportedCount)
        assertEquals(listOf("word/media/image2.jpeg", "word/media/image1.png", "word/media/image3.wmf"), set.entries.map { it.name })
        assertTrue(set.images.all { it.bytes.isNotEmpty() })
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

    @Test
    fun `页眉图片一并计数并按引用顺序排在正文之后`() {
        val document = """<w:document xmlns:r="r"><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:document>"""
        val docRels = """<Relationships><Relationship Id="rId1" Type="http://x/image" Target="media/image1.png"/></Relationships>"""
        val header = """<w:hdr xmlns:r="r"><w:drawing><a:blip r:embed="rId9"/></w:drawing></w:hdr>"""
        val headerRels = """<Relationships><Relationship Id="rId9" Type="http://x/image" Target="media/image2.jpeg"/></Relationships>"""
        val bytes = zipOfBytes(
            "word/document.xml" to document,
            "word/_rels/document.xml.rels" to docRels,
            "word/header1.xml" to header,
            "word/_rels/header1.xml.rels" to headerRels,
            "word/media/image1.png" to "png",
            "word/media/image2.jpeg" to "jpeg",
        )
        val set = DocxImages.referenced(bytes)
        assertEquals(listOf("word/media/image1.png", "word/media/image2.jpeg"), set.images.map { it.name })
        assertEquals(0, set.unsupportedCount)
    }

    private fun zipOfBytes(vararg entries: Pair<String, String>): ByteArray {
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
