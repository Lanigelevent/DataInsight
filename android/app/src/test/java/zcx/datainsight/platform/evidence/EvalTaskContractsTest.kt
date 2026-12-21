package zcx.datainsight.platform.evidence

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test

private const val EVAL_SHA256_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val EVAL_SHA256_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

class EvalTaskContractsTest {
    private val tune = task("tune-1", EvalSplit.TUNE, "eval/tune.csv", EVAL_SHA256_A)
    private val holdout = task("holdout-1", EvalSplit.HOLDOUT, "eval/holdout.csv", EVAL_SHA256_B)

    @Test
    fun `任务与任务集严格 JSON 往返`() {
        assertEquals(tune, EvalTaskCodec.readTask(EvalTaskCodec.writeTask(tune)))
        val set = EvalTaskSet(listOf(tune, holdout))
        EvalTaskContract.validate(set)
        assertEquals(set, EvalTaskCodec.readSet(EvalTaskCodec.writeSet(set)))
    }

    @Test
    fun `holdout 输入不得进入 tune`() {
        val leaked = holdout.copy(inputRefs = listOf(EvalInputRef("eval/tune.csv", EVAL_SHA256_A)))
        assertThrows(IllegalArgumentException::class.java) { EvalTaskContract.validate(EvalTaskSet(listOf(tune, leaked))) }
    }

    @Test
    fun `输入只接受仓内相对路径与 SHA256`() {
        listOf("/tmp/a.csv", "../a.csv", "eval/../a.csv", "C:/a.csv", "eval\\a.csv").forEach { path ->
            assertThrows(IllegalArgumentException::class.java) {
                EvalTaskContract.validate(tune.copy(inputRefs = listOf(EvalInputRef(path, EVAL_SHA256_A))))
            }
        }
        assertThrows(IllegalArgumentException::class.java) {
            EvalTaskContract.validate(tune.copy(inputRefs = listOf(EvalInputRef("eval/tune.csv", "bad"))))
        }
    }

    @Test
    fun `期望数值与文本摘要互斥 跳过必须带原因`() {
        assertThrows(IllegalArgumentException::class.java) {
            EvalTaskContract.validate(tune.copy(expected = listOf(EvalExpectation("score", 1.0, EVAL_SHA256_A))))
        }
        assertThrows(IllegalArgumentException::class.java) {
            EvalTaskContract.validate(tune.copy(expected = listOf(EvalExpectation("score", Double.NaN, null))))
        }
        val skipped = tune.copy(expected = emptyList(), skipReason = "NO_FIXTURE")
        EvalTaskContract.validate(skipped)
        assertThrows(IllegalArgumentException::class.java) { EvalTaskContract.validate(skipped.copy(skipReason = null)) }
    }

    @Test
    fun `未知字段尾随垃圾拒绝且不回显正文`() {
        val extra = JSONObject(EvalTaskCodec.writeTask(tune)).put("payload", "手机号13800000000").toString()
        val failure = assertThrows(EvalTaskDecodeException::class.java) { EvalTaskCodec.readTask(extra) }
        assertFalse(failure.message.orEmpty().contains("13800000000"))
        assertThrows(EvalTaskDecodeException::class.java) { EvalTaskCodec.readTask(EvalTaskCodec.writeTask(tune) + "x") }
    }

    private fun task(taskId: String, split: EvalSplit, path: String, digest: String) = EvalTask(
        schemaVersion = EvalTaskContract.SCHEMA_VERSION,
        taskId = taskId,
        split = split,
        inputRefs = listOf(EvalInputRef(path, digest)),
        expected = listOf(EvalExpectation("rows", 2.0, null)),
    )
}
