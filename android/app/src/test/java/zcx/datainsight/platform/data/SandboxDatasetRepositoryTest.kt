package zcx.datainsight.platform.data

import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.dataset.DatasetSandbox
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
}
