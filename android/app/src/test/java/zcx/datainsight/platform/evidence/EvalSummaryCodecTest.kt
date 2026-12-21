package zcx.datainsight.platform.evidence

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class EvalSummaryCodecTest {
    private val sample = EvalRunner.summarize(listOf(
        EvalTaskResult("tune-csv", EvalSplit.TUNE, EvalStatus.PASS, "rows=24.0"),
        EvalTaskResult("holdout-ocr", EvalSplit.HOLDOUT, EvalStatus.SKIP, "NO_OCR_IMAGE_FIXTURE"),
    ))

    @Test
    fun `摘要 roundtrip 后计数与 digest 逐字相同`() {
        val decoded = EvalSummaryCodec.read(EvalSummaryCodec.write(sample))
        assertEquals(sample, decoded)
    }

    @Test
    fun `digest 漂移计数漂移未知字段与尾随垃圾都拒绝`() {
        val root = JSONObject(EvalSummaryCodec.write(sample))
        val badDigest = JSONObject(root.toString()).put("digest", "0".repeat(64)).toString()
        val badCount = JSONObject(root.toString()).put("tunePassed", 99).toString()
        val unknown = JSONObject(root.toString()).put("secret", "canary").toString()
        assertThrows(EvalSummaryDecodeException::class.java) { EvalSummaryCodec.read(badDigest) }
        assertThrows(EvalSummaryDecodeException::class.java) { EvalSummaryCodec.read(badCount) }
        assertThrows(EvalSummaryDecodeException::class.java) { EvalSummaryCodec.read(unknown) }
        assertThrows(EvalSummaryDecodeException::class.java) { EvalSummaryCodec.read(root.toString() + " trailing") }
    }

    @Test
    fun `未知状态与空任务号拒绝`() {
        val root = JSONObject(EvalSummaryCodec.write(sample))
        val results = root.getJSONArray("results")
        results.getJSONObject(0).put("status", "MAYBE")
        assertThrows(EvalSummaryDecodeException::class.java) { EvalSummaryCodec.read(root.toString()) }
        val blank = JSONObject(EvalSummaryCodec.write(sample))
        blank.getJSONArray("results").getJSONObject(0).put("taskId", "")
        assertThrows(EvalSummaryDecodeException::class.java) { EvalSummaryCodec.read(blank.toString()) }
    }
}
