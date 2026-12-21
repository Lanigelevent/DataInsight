package zcx.datainsight.platform.evidence

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class EvalBaselineTest {
    private fun repoFile(path: String): File? = listOf(
        File(path),
        File("../..", path),
        File("../../..", path),
    ).firstOrNull { it.isFile }

    private fun read(path: String): ByteArray? = repoFile(path)?.readBytes()

    @Test
    fun `冻结基线与当前任务集逐字一致且对比为 unchanged`() {
        val baselineText = File("src/test/resources/eval-baseline/baseline.json").readText(Charsets.UTF_8)
        val baseline = EvalSummaryCodec.read(baselineText)
        val set = EvalTaskCodec.readSet(File("src/test/resources/eval-tasks/tasks.json").readText(Charsets.UTF_8))
        val current = EvalRunner.run(set, ::read)
        assertEquals(baseline, current)
        assertEquals(EvalComparisonVerdict.UNCHANGED, EvalComparer.compare(baseline, current).verdict)
    }

    @Test
    fun `冻结基线只含脱敏摘要不含夹具正文`() {
        val text = File("src/test/resources/eval-baseline/baseline.json").readText(Charsets.UTF_8)
        for (raw in listOf("A店", "东城", "金额", "finance_yoy", "retail_monthly")) {
            assertFalse("冻结基线泄漏了输入正文/文件名片段：$raw", text.contains(raw))
        }
    }
}
