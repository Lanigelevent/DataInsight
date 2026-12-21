package zcx.datainsight.platform.dataset

import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LocalMaterialImportTest {
    private fun bytes(name: String): ByteArray = File("src/test/resources/$name").readBytes()

    @org.junit.Before
    fun initPdfBox() {
        PDFBoxResourceLoader.init(org.robolectric.RuntimeEnvironment.getApplication())
    }

    @Test
    fun `pdf text enters prose material`() {
        val material = LocalMaterialImport.parse("sample.pdf", bytes("material-sample.pdf"))
        assertNull(material.table)
        assertNotNull(material.prose)
        assertTrue(material.prose!!.content.totalChars > 20)
    }

    @Test
    fun `legacy doc text enters prose material`() {
        val material = LocalMaterialImport.parse("sample.doc", bytes("material-sample.doc"))
        assertNull(material.table)
        assertNotNull(material.prose)
        assertTrue(material.prose!!.content.totalChars > 20)
    }

    @Test
    fun `pptx 混合材料 keeps table and slide prose together`() {
        val material = LocalMaterialImport.parse("sample.pptx", bytes("material-sample.pptx"))
        assertNotNull(material.table)
        assertEquals(listOf("区域", "完成率"), material.table!!.columns)
        assertTrue(material.prose!!.text().contains("项目进展概述"))
        assertTrue(material.prose!!.text().contains("92%"))
    }

    @Test
    fun `xlsx extra sheets are projected into prose`() {
        val material = LocalMaterialImport.parse("multi.xlsx", bytes("import-multisheet.xlsx"))
        assertNotNull(material.table)
        assertNotNull(material.prose)
        assertTrue(material.prose!!.text().contains("工作表"))
    }

    private fun ProseImport.text(): String = content.segments.joinToString("\n") { it.text }
}
