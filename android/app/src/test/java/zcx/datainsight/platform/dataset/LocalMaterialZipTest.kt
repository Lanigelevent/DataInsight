package zcx.datainsight.platform.dataset

import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalMaterialZipTest {
    private fun zip(entries: List<Pair<String, ByteArray>>): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { stream ->
            for ((name, bytes) in entries) {
                stream.putNextEntry(ZipEntry(name))
                stream.write(bytes)
                stream.closeEntry()
            }
        }
        return out.toByteArray()
    }

    private fun slideXml(vararg paragraphs: String): ByteArray =
        ("<a:sld><a:cSld><a:spTree>" + paragraphs.joinToString("") { "<a:p>$it</a:p>" } + "</a:spTree></a:cSld></a:sld>").toByteArray(Charsets.UTF_8)

    @Test
    fun `幻灯片按数值序号排序并合并每页段落文字`() {
        val bytes = zip(
            listOf(
                "ppt/slides/slide10.xml" to slideXml("第十页"),
                "ppt/slides/slide2.xml" to slideXml("第二页", " 段落二 "),
                "ppt/slides/slide1.xml" to slideXml("第一页"),
                "ppt/slides/_rels/slide1.xml.rels" to "<Relationships/>".toByteArray(Charsets.UTF_8),
            ),
        )
        val slides = LocalMaterialZip.text(bytes) { it.name.startsWith("ppt/slides/slide") && it.name.endsWith(".xml") }
        assertEquals(listOf("ppt/slides/slide1.xml", "ppt/slides/slide2.xml", "ppt/slides/slide10.xml"), slides.map { it.first })
        assertEquals("第二页\n段落二", slides[1].second)
        assertEquals("第一页", slides[0].second)
    }

    @Test
    fun `entry 取出指定条目，不存在返回 null`() {
        val bytes = zip(listOf("word/document.xml" to "<doc>正文</doc>".toByteArray(Charsets.UTF_8)))
        assertArrayEquals("<doc>正文</doc>".toByteArray(Charsets.UTF_8), LocalMaterialZip.entry(bytes, "word/document.xml"))
        assertNull(LocalMaterialZip.entry(bytes, "word/missing.xml"))
    }

    @Test
    fun `tableRows 按行与单元格解析并裁剪空白`() {
        val xml = """
            <a:tbl>
              <a:tr><a:tc><a:p> 项目 </a:p></a:tc><a:tc><a:p>金额</a:p></a:tc></a:tr>
              <a:tr><a:tc><a:p>甲</a:p></a:tc><a:tc><a:p> 12 </a:p></a:tc></a:tr>
            </a:tbl>
        """.trimIndent().toByteArray(Charsets.UTF_8)
        val rows = LocalMaterialZip.tableRows(xml)
        assertEquals(listOf(listOf("项目", "金额"), listOf("甲", "12")), rows)
    }

    @Test
    fun `条目数超上限时拒绝解析而不静默截断`() {
        val bytes = zip((1..513).map { "ppt/slides/slide$it.xml" to slideXml("第 $it 页") })
        val error = runCatching {
            LocalMaterialZip.text(bytes) { it.name.startsWith("ppt/slides/slide") && it.name.endsWith(".xml") }
        }.exceptionOrNull()
        assertTrue(error is IllegalArgumentException)
        assertTrue(error!!.message.orEmpty().contains("材料包条目过多"))
    }
}
