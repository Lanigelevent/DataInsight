package zcx.datainsight.platform.action

import org.junit.Assert.assertThrows
import org.junit.Test
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.evidence.EvidenceContract
import zcx.datainsight.platform.evidence.EvidenceLocator
import zcx.datainsight.platform.evidence.EvidenceRef

private const val SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

class ContractEdgeCoverageTest {
    private fun cmd(
        id: String = "inv",
        target: String = "ds",
        digest: String = SHA,
        at: Long = 1L,
    ) = DataActionCommand(id, DataActionVerb.IMPORT, DataActionTarget(DataActionTargetType.DATASET, target), digest, at)

    private fun receipt(
        verb: DataActionVerb = DataActionVerb.IMPORT,
        targetType: DataActionTargetType = DataActionTargetType.DATASET,
        state: ActionEffectState = ActionEffectState.APPLIED,
        evidence: ActionEffectEvidence? = ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, SHA),
        requestedAt: Long = 10L,
        startedAt: Long = 11L,
        finishedAt: Long? = 20L,
        reason: String? = null,
        schema: Int = DataActionContract.SCHEMA_VERSION,
        invocationId: String = "inv",
        targetId: String = "ds",
        contentDigest: String = SHA,
        reconciliation: ActionReconciliation? = null,
    ) = ActionEffectReceipt(
        schema, invocationId, verb, DataActionTarget(targetType, targetId), contentDigest, state,
        requestedAt, startedAt, finishedAt, reason, evidence, reconciliation,
    )

    @Test
    fun `命令非法字段逐项拒绝`() {
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(cmd(id = "")) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(cmd(target = " ")) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(cmd(digest = "ABC")) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(cmd(at = -1L)) }
    }

    @Test
    fun `回执头部与时间纪律逐项拒绝`() {
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt(schema = 2)) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt(invocationId = "")) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt(targetId = "")) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt(contentDigest = "z".repeat(64))) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt(requestedAt = -1)) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt(startedAt = 9)) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt(finishedAt = 10)) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt(finishedAt = null)) }
    }

    @Test
    fun `STARTED 与终态和 UNKNOWN 各自字段约束`() {
        val started = receipt(state = ActionEffectState.STARTED, evidence = null, finishedAt = null, reason = null)
        DataActionContract.validate(started)
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(started.copy(finishedAt = 12L)) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(started.copy(evidence = ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, SHA))) }
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(started.copy(reasonCode = "X")) }

        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(receipt(evidence = null)) }
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(receipt(evidence = ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, "bad")))
        }
        val unknown = receipt(state = ActionEffectState.UNKNOWN, evidence = null, finishedAt = null, reason = "R")
        DataActionContract.validate(unknown)
        assertThrows(IllegalArgumentException::class.java) { DataActionContract.validate(unknown.copy(reasonCode = " ")) }
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(unknown.copy(evidence = ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, "bad")))
        }
        DataActionContract.validate(unknown.copy(evidence = ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, SHA)))
    }

    @Test
    fun `各动作允许证据矩阵覆盖全动词`() {
        DataActionContract.validate(receipt(verb = DataActionVerb.IMPORT))
        DataActionContract.validate(receipt(
            verb = DataActionVerb.DELETE,
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.TARGET_ABSENT, SHA),
        ))
        DataActionContract.validate(receipt(
            verb = DataActionVerb.EXPORT,
            targetType = DataActionTargetType.FILE,
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.FILE_HASH_READBACK, SHA),
        ))
        DataActionContract.validate(receipt(
            verb = DataActionVerb.SHARE,
            targetType = DataActionTargetType.SHARE_TARGET,
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.SYSTEM_HANDOFF, SHA),
        ))
        DataActionContract.validate(receipt(
            verb = DataActionVerb.MODEL_CALL,
            targetType = DataActionTargetType.MODEL_ENDPOINT,
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.MODEL_RESULT_ARCHIVED, SHA),
        ))
        DataActionContract.validate(receipt(
            verb = DataActionVerb.EXPORT,
            targetType = DataActionTargetType.FILE,
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, SHA),
        ))
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(receipt(
                verb = DataActionVerb.DELETE,
                evidence = ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, SHA),
            ))
        }
        DataActionContract.validate(receipt(
            verb = DataActionVerb.MODEL_CALL,
            targetType = DataActionTargetType.MODEL_ENDPOINT,
            state = ActionEffectState.NOT_APPLIED,
            evidence = ActionEffectEvidence(ActionEffectEvidenceType.FAILURE_OBSERVED, SHA),
        ))
    }

    @Test
    fun `核对记录的时间状态证据与原因约束`() {
        val base = receipt(state = ActionEffectState.UNKNOWN, evidence = null, finishedAt = null, reason = "R")
        val recon = ActionReconciliation(
            ActionEffectState.NOT_APPLIED,
            ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, SHA),
            at = 12L,
        )
        DataActionContract.validate(base.copy(reconciliation = recon))
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(base.copy(reconciliation = recon.copy(at = 10L)))
        }
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(base.copy(reconciliation = recon.copy(resolution = ActionEffectState.STARTED)))
        }
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(base.copy(reconciliation = recon.copy(evidence = ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, "bad"))))
        }
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(base.copy(reconciliation = recon.copy(resolution = ActionEffectState.UNKNOWN, reasonCode = "")))
        }
        DataActionContract.validate(base.copy(reconciliation = ActionReconciliation(
            ActionEffectState.UNKNOWN,
            ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, SHA),
            12L,
            "STILL_UNKNOWN",
        )))
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(receipt(
                reconciliation = ActionReconciliation(
                    ActionEffectState.NOT_APPLIED,
                    ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, SHA),
                    21L,
                ),
            ))
        }
        assertThrows(IllegalArgumentException::class.java) {
            DataActionContract.validate(receipt(
                state = ActionEffectState.NOT_APPLIED,
                evidence = ActionEffectEvidence(ActionEffectEvidenceType.FAILURE_OBSERVED, SHA),
                reconciliation = ActionReconciliation(
                    ActionEffectState.NOT_APPLIED,
                    ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, SHA),
                    21L,
                ),
            ))
        }
    }

    @Test
    fun `证据定位四类合法与非法分支`() {
        val ds = DatasetIdentity("ds", SHA)
        fun validate(locator: EvidenceLocator, id: String = "e", dataset: DatasetIdentity = ds) =
            EvidenceContract.validate(EvidenceRef(id, dataset, locator))

        validate(EvidenceLocator.Rows(1, 2))
        validate(EvidenceLocator.Rows(1, 2, SHA))
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Rows(0, 1)) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Rows(2, 1)) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Rows(1, 2, "bad")) }

        validate(EvidenceLocator.Aggregate("s", "sum", listOf("a", "b"), SHA))
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Aggregate("", "sum", listOf("a"))) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Aggregate("s", " ", listOf("a"))) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Aggregate("s", "sum", emptyList())) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Aggregate("s", "sum", listOf("a", " "))) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Aggregate("s", "sum", listOf("a", "a"))) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Aggregate("s", "sum", listOf("a"), "bad")) }

        validate(EvidenceLocator.ToolCall("c", "t", SHA, SHA))
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.ToolCall("", "t", SHA, SHA)) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.ToolCall("c", "", SHA, SHA)) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.ToolCall("c", "t", "bad", SHA)) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.ToolCall("c", "t", SHA, "bad")) }

        validate(EvidenceLocator.Report("r", SHA))
        validate(EvidenceLocator.Report("r", SHA, null))
        validate(EvidenceLocator.Report("r", SHA, "sec"))
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Report("", SHA)) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Report("r", "bad")) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Report("r", SHA, "")) }

        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Rows(1, 2), id = "") }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Rows(1, 2), dataset = DatasetIdentity("", SHA)) }
        assertThrows(IllegalArgumentException::class.java) { validate(EvidenceLocator.Rows(1, 2), dataset = DatasetIdentity("d", "bad")) }
    }
}
