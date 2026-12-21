package zcx.datainsight.platform.action

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val SHA256_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val SHA256_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

class DataActionContractsTest {
    private val command = DataActionCommand(
        invocationId = "invoke-1",
        verb = DataActionVerb.IMPORT,
        target = DataActionTarget(DataActionTargetType.DATASET, "dataset-1"),
        contentDigest = SHA256_A,
        requestedAt = 10L,
    )

    @Test
    fun `五类动作与四态效果精确覆盖`() {
        assertEquals(setOf("IMPORT", "DELETE", "EXPORT", "SHARE", "MODEL_CALL"), DataActionVerb.entries.map { it.name }.toSet())
        assertEquals(setOf("STARTED", "APPLIED", "NOT_APPLIED", "UNKNOWN"), ActionEffectState.entries.map { it.name }.toSet())
        assertFalse(DataActionContract.isTerminal(ActionEffectState.STARTED))
        assertFalse(DataActionContract.isTerminal(ActionEffectState.UNKNOWN))
        assertTrue(DataActionContract.isTerminal(ActionEffectState.APPLIED))
        assertTrue(DataActionContract.isTerminal(ActionEffectState.NOT_APPLIED))
    }

    @Test
    fun `命令与回执严格 JSON 往返`() {
        assertEquals(command, DataActionCodec.readCommand(DataActionCodec.writeCommand(command)))
        val receipt = appliedReceipt()
        assertEquals(receipt, DataActionCodec.readReceipt(DataActionCodec.writeReceipt(receipt)))
    }

    @Test
    fun `终态必须带与动作匹配的效果证据`() {
        val receipt = appliedReceipt().copy(evidence = null)
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt) }
        val wrongEvidence = appliedReceipt().copy(
            verb = DataActionVerb.SHARE,
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, SHA256_B),
        )
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(wrongEvidence) }
    }

    @Test
    fun `NotApplied 需要失败观察证据不能借用成功证据`() {
        val failed = appliedReceipt().copy(
            state = ActionEffectState.NOT_APPLIED,
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.FAILURE_OBSERVED, SHA256_B),
        )
        DataActionContract.validate(failed)
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(appliedReceipt().copy(state = ActionEffectState.NOT_APPLIED)) }
    }

    @Test
    fun `分享与模型调用不能仅凭派发冒充已生效`() {
        val share = appliedReceipt().copy(
            verb = DataActionVerb.SHARE,
            target = DataActionTarget(DataActionTargetType.SHARE_TARGET, "share-1"),
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.SYSTEM_HANDOFF, SHA256_B),
        )
        DataActionContract.validate(share)
        val model = appliedReceipt().copy(
            verb = DataActionVerb.MODEL_CALL,
            target = DataActionTarget(DataActionTargetType.MODEL_ENDPOINT, "model-1"),
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.MODEL_RESULT_ARCHIVED, SHA256_B),
        )
        DataActionContract.validate(model)
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(model.copy(evidence = ActionEffectEvidence(ActionEffectEvidenceType.SYSTEM_HANDOFF, SHA256_B)))
        }
    }

    @Test
    fun `UNKNOWN 必须带原因且只能通过带证据核对收口`() {
        val unknown = appliedReceipt().copy(
            state = ActionEffectState.UNKNOWN,
            finishedAt = null,
            reasonCode = "PROCESS_INTERRUPTED",
            evidence = null,
        )
        DataActionContract.validate(unknown)
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(unknown.copy(reasonCode = null)) }
        val reconciled = unknown.copy(
            reconciliation = ActionReconciliation(
                resolution = ActionEffectState.NOT_APPLIED,
                evidence = ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, SHA256_B),
                at = 30L,
            ),
        )
        DataActionContract.validate(reconciled)
        assertThrows(IllegalArgumentException::class.java) {
            val original = requireNotNull(reconciled.reconciliation)
            val bad = original.copy(evidence = original.evidence.copy(digest = ""))
            DataActionContract.validate(reconciled.copy(reconciliation = bad))
        }
    }

    @Test
    fun `未知字段尾随垃圾与错误摘要一律拒绝且不回显正文`() {
        val extra = JSONObject(DataActionCodec.writeCommand(command)).put("payload", "手机号13800000000").toString()
        val failure = assertThrows(DataActionDecodeException::class.java) { DataActionCodec.readCommand(extra) }
        assertFalse(failure.message.orEmpty().contains("13800000000"))
        assertThrows(DataActionDecodeException::class.java) { DataActionCodec.readCommand(DataActionCodec.writeCommand(command) + "x") }
        assertThrows(DataActionDecodeException::class.java) { DataActionCodec.readCommand(DataActionCodec.writeCommand(command).replace(SHA256_A, "bad")) }
    }

    private fun appliedReceipt() = ActionEffectReceipt(
        schemaVersion = DataActionContract.SCHEMA_VERSION,
        invocationId = command.invocationId,
        verb = command.verb,
        target = command.target,
        contentDigest = command.contentDigest,
        state = ActionEffectState.APPLIED,
        requestedAt = command.requestedAt,
        startedAt = 11L,
        finishedAt = 20L,
        reasonCode = null,
        evidence = ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, SHA256_B),
    )
}
