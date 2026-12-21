package zcx.datainsight.platform.evidence

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * MA-2.4 离线评测器的金标：16 个任务按输入现算指标，15 通过 + 1 个带原因的 SKIP。
 *
 * 基线只钉摘要（taskId/状态/读数）与摘要 digest，不把任何输入正文或回答正文写进断言。
 */
class EvalRunnerTest {
    private val manifest = File("src/test/resources/eval-tasks/tasks.json")

    private fun repoFile(path: String): File? = listOf(
        File(path),
        File("../..", path),
        File("../../..", path),
    ).firstOrNull { it.isFile }

    private fun read(path: String): ByteArray? = repoFile(path)?.readBytes()

    private fun taskSet(): EvalTaskSet = EvalTaskCodec.readSet(manifest.readText(Charsets.UTF_8))

    @Test
    fun `16 个任务 15 通过 1 跳过且摘要 digest 可复现`() {
        val set = taskSet()
        val first = EvalRunner.run(set, ::read)
        assertTrue("有失败：${first.results.filter { it.status == EvalStatus.FAIL }}", first.ok)
        assertEquals(8, first.tunePassed)
        assertEquals(0, first.tuneFailed)
        assertEquals(7, first.holdoutPassed)
        assertEquals(0, first.holdoutFailed)
        assertEquals(1, first.skipped)

        val skipped = first.results.single { it.status == EvalStatus.SKIP }
        assertEquals("holdout-ocr", skipped.taskId)
        assertEquals(EvalSplit.HOLDOUT, skipped.split)
        assertTrue(skipped.detail.isNotBlank())

        val second = EvalRunner.run(set, ::read)
        assertEquals("同一输入两次跑出的摘要 digest 不同", first.digest, second.digest)
        assertEquals(
            "离线评测基线摘要变了：要么输入/期望变了，要么评测口径变了——先确认再重钉",
            "16947557d04304c554ddeab3afd30cb8ce857bca103e3084f9dfdaa8c251e56a",
            first.digest,
        )
        assertEquals("tune 与 holdout 的分母相加应为 15", 15, first.tunePassed + first.holdoutPassed)
        println("EVAL_SUMMARY=${first.line}")
        println("EVAL_DIGEST=${first.digest}")
    }

    @Test
    fun `输入摘要不符当场判红且不拿另一份文件算`() {
        val task = taskSet().tasks.first()
        val broken = task.copy(
            inputRefs = listOf(task.inputRefs.first().copy(digest = "0".repeat(64))),
        )
        val summary = EvalRunner.run(EvalTaskSet(listOf(broken)), ::read)
        assertFalse(summary.ok)
        assertEquals(1, summary.tuneFailed)
        assertTrue(summary.results.single().detail.contains("输入摘要漂了"))
    }

    @Test
    fun `输入缺席判红而不是静默跳过`() {
        val task = taskSet().tasks.first().copy(
            inputRefs = listOf(EvalTaskInputForTest),
        )
        val summary = EvalRunner.run(EvalTaskSet(listOf(task)), ::read)
        assertEquals(1, summary.tuneFailed)
        assertTrue(summary.results.single().detail.contains("输入不在场"))
    }

    @Test
    fun `未知指标不支持就是红不是零`() {
        val task = taskSet().tasks.first().copy(expected = listOf(EvalExpectation("mystery", 1.0, null)))
        val summary = EvalRunner.run(EvalTaskSet(listOf(task)), ::read)
        assertEquals(1, summary.tuneFailed)
        assertTrue(summary.results.single().detail.contains("指标不支持"))
    }

    @Test
    fun `摘要里不出现输入正文`() {
        val summary = EvalRunner.run(taskSet(), ::read)
        val surface = summary.results.joinToString("\n") { "${it.taskId} ${it.detail}" }
        for (raw in listOf("A店", "1200", "东城", "金额")) {
            assertFalse("摘要泄漏了输入正文片段：$raw", surface.contains(raw))
        }
    }
}

private val EvalTaskInputForTest = EvalInputRef("android/app/src/test/resources/no-such-fixture.csv", "0".repeat(64))