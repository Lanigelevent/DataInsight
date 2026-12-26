package zcx.datainsight.platform.data

import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.domain.model.DatasetShape
import zcx.datainsight.platform.domain.repository.DatasetImportOutcome

class SandboxDatasetRepositoryTest {
    @Test
    fun `正文入库后列表与查找能读回`() {
        val dir = Files.createTempDirectory("di-domain-repo-").toFile()
        try {
            val repo = SandboxDatasetRepository(DatasetSandbox(dir))
            val text = "第一段\n\n第二段"
            val outcome = repo.importProse("说明.txt", text)
            assertTrue(outcome is DatasetImportOutcome.Ok)
            val dataset = (outcome as DatasetImportOutcome.Ok).dataset
            assertEquals(text.length, dataset.proseChars)
            assertEquals(DatasetShape.Prose(text.length), dataset.shape)
            assertEquals(1, repo.list().items.size)
            assertEquals(dataset.id, repo.find(dataset.id)?.id)
            assertTrue(repo.delete(dataset.id))
            assertTrue(repo.list().items.isEmpty())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun `分析输入能读回表格与正文两态`() {
        val dir = Files.createTempDirectory("di-domain-repo-").toFile()
        try {
            val repo = SandboxDatasetRepository(DatasetSandbox(dir))
            val prose = repo.importProse("说明.txt", "第一段\n\n第二段") as DatasetImportOutcome.Ok
            val proseInput = repo.loadAnalysisInput(prose.dataset.id)
            assertEquals("说明.txt", proseInput?.name)
            assertEquals(0, proseInput?.columns?.size)
            assertEquals(0, proseInput?.rows?.size)
            assertTrue(proseInput?.text != null)
            assertTrue(proseInput?.text?.segments?.any { it.text.contains("第一段") } == true)

            val table = repo.importMaterial("样例.csv", "a,b\n1,2".toByteArray()) as DatasetImportOutcome.Ok
            val tableInput = repo.loadAnalysisInput(table.dataset.id)
            assertEquals(listOf("a", "b"), tableInput?.columns)
            assertEquals(listOf(listOf("1", "2")), tableInput?.rows)
            assertNull(tableInput?.text)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun `文件材料走统一判定并落库`() {
        val dir = Files.createTempDirectory("di-domain-repo-").toFile()
        try {
            val repo = SandboxDatasetRepository(DatasetSandbox(dir))
            val outcome = repo.importMaterial("样例.csv", "a,b\n1,2".toByteArray())
            assertTrue(outcome is DatasetImportOutcome.Ok)
            val dataset = (outcome as DatasetImportOutcome.Ok).dataset
            assertEquals(1, dataset.rows)
            assertEquals(2, dataset.columns)
            assertTrue(repo.list().items.any { it.id == dataset.id })
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun `OCR 文本随混合记录进入分析输入且结构计数可读回`() {
        val dir = Files.createTempDirectory("di-domain-repo-").toFile()
        try {
            val sandbox = DatasetSandbox(dir)
            val prose = "正文。\n\n【内嵌图片 1 OCR】\n监测点位移"
            val ok = sandbox.importMixed(
                "方案.docx", prose, "a,b\n1,2\n", 1000L,
                metrics = DatasetMetrics(tableCount = 18, imageCount = 74, ocrImageCount = 32),
            ) as ImportResult.Ok
            val repo = SandboxDatasetRepository(sandbox)
            val input = repo.loadAnalysisInput(ok.entry.id)
            val joined = input?.text?.segments?.joinToString("\n") { it.text }.orEmpty()
            assertTrue("OCR 文本必须进入分析输入：$joined", joined.contains("【内嵌图片 1 OCR】") && joined.contains("监测点位移"))
            val found = repo.find(ok.entry.id)
            assertEquals(18, found?.tableCount)
            assertEquals(74, found?.imageCount)
            assertEquals(32, found?.ocrImageCount)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun `旧 DOCX 记录从保留原件补出表格与图片计数`() {
        val dir = Files.createTempDirectory("di-domain-repo-").toFile()
        try {
            val sandbox = DatasetSandbox(dir)
            val ok = sandbox.importMixed(
                "方案.docx", "正文。\n\n【内嵌图片 1 OCR】\n图字", "a,b\n1,2\n", 1000L,
            ) as ImportResult.Ok
            sandbox.attachSource(ok.entry.id, "方案.docx", syntheticDocx())
            val found = SandboxDatasetRepository(sandbox).find(ok.entry.id)
            assertEquals(2, found?.tableCount)
            assertEquals(2, found?.imageCount)
            assertEquals(1, found?.ocrImageCount)
        } finally {
            dir.deleteRecursively()
        }
    }

    private fun syntheticDocx(): ByteArray {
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
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            for ((name, text) in listOf(
                "word/document.xml" to xml, "word/_rels/document.xml.rels" to rels,
                "word/media/image1.png" to "png", "word/media/image2.wmf" to "wmf",
            )) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(text.toByteArray(Charsets.UTF_8))
                zip.closeEntry()
            }
        }
        return out.toByteArray()
    }
}
