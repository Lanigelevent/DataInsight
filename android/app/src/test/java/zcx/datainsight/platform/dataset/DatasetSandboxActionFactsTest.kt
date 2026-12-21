package zcx.datainsight.platform.dataset

import java.io.File
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DatasetSandboxActionFactsTest {
    @get:Rule
    val temp = TemporaryFolder()

    @Test
    fun `内容摘要可读回且删除后三件套残留可查`() {
        val sandbox = DatasetSandbox(temp.newFolder("datasets"))
        val csv = "门店,金额\nA,10\n"
        val imported = sandbox.import("销售", csv, 1L) as ImportResult.Ok
        val expected = MessageDigest.getInstance("SHA-256").digest(csv.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
        assertEquals(expected, sandbox.contentDigest(imported.entry.id))
        assertTrue(sandbox.hasAnyFile(imported.entry.id))
        assertTrue(sandbox.remove(imported.entry.id))
        assertFalse(sandbox.hasAnyFile(imported.entry.id))
        val residue = sandbox.store.paths.dataset(imported.entry.id, ".csv")
        File(residue.toFile().parentFile, residue.fileName.toString()).writeText("partial")
        assertTrue(sandbox.hasAnyFile(imported.entry.id))
    }
}
