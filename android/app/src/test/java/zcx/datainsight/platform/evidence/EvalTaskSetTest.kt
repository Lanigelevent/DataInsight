package zcx.datainsight.platform.evidence

import java.io.File
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EvalTaskSetTest {
    private val manifest = File("src/test/resources/eval-tasks/tasks.json")
    private val resourcePrefix = "android/app/src/test/resources/"
    private val expectedCategories = setOf("csv", "xlsx", "json", "ocr", "empty", "bad", "followup", "export")

    @Test
    fun `首批 tune holdout 覆盖八类且输入摘要与文件现状一致`() {
        val set = EvalTaskCodec.readSet(manifest.readText(Charsets.UTF_8))
        EvalTaskContract.validate(set)
        for (split in EvalSplit.entries) {
            val categories = set.tasks.filter { it.split == split }.map { it.taskId.substringAfter('-') }.toSet()
            assertEquals(expectedCategories, categories)
        }
        set.tasks.flatMap { it.inputRefs }.forEach { input ->
            assertTrue(input.path.startsWith(resourcePrefix))
            val file = File("src/test/resources/${input.path.removePrefix(resourcePrefix)}")
            assertTrue("夹具不在场：${input.path}", file.isFile)
            val digest = MessageDigest.getInstance("SHA-256").digest(file.readBytes())
                .joinToString("") { "%02x".format(it) }
            assertEquals("夹具摘要漂了：${input.path}", input.digest, digest)
        }
    }

    @Test
    fun `跳过项有完备原因且不夹带期望结论`() {
        val set = EvalTaskCodec.readSet(manifest.readText(Charsets.UTF_8))
        val skipped = set.tasks.filter { it.skipReason != null }
        assertTrue(skipped.isNotEmpty())
        assertTrue(skipped.all { it.skipReason!!.isNotBlank() && it.expected.isEmpty() })
        assertTrue(skipped.any { it.taskId == "holdout-ocr" && it.skipReason == "NO_OCR_IMAGE_FIXTURE" })
        assertFalse(set.tasks.any { it.taskId == "holdout-ocr" && it.expected.isNotEmpty() })
    }
}
