package zcx.datainsight.platform.action

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val EXEC_SHA256_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val EXEC_SHA256_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

class DataActionExecutorTest {
    private val store = MemoryStore()
    private val ledger = ActionEffectLedger(store, clock = { 20L })
    private val command = DataActionCommand(
        invocationId = "invoke-1",
        verb = DataActionVerb.IMPORT,
        target = DataActionTarget(DataActionTargetType.DATASET, "dataset-1"),
        contentDigest = EXEC_SHA256_A,
        requestedAt = 10L,
    )
    private val approval = ActionApproval("approval-1", 10L, 30L, true)

    @Test
    fun `执行前重验审批 过期或无用户触发不落账`() {
        val executor = DataActionExecutor(ledger, ActionPreflight { _, _, _ -> ActionPreflightDecision.Approved }, clock = { 20L })
        assertEquals(ActionExecutionStart.Rejected(ActionFailureCode.APPROVAL_INVALID), executor.begin(command, approval.copy(expiresAt = 20L)))
        assertEquals(ActionExecutionStart.Rejected(ActionFailureCode.APPROVAL_INVALID), executor.begin(command, approval.copy(userTriggered = false)))
        assertTrue(ledger.history().isEmpty())
    }

    @Test
    fun `前置目标或内容版本不符拒绝且不产生 STARTED`() {
        val executor = DataActionExecutor(
            ledger,
            ActionPreflight { _, _, _ -> ActionPreflightDecision.Denied(ActionFailureCode.PREFLIGHT_DENIED) },
            clock = { 20L },
        )
        assertEquals(ActionExecutionStart.Rejected(ActionFailureCode.PREFLIGHT_DENIED), executor.begin(command, approval))
        assertTrue(ledger.history().isEmpty())
    }

    @Test
    fun `先落 STARTED 再执行 成功带证据收口`() {
        val executor = DataActionExecutor(ledger, ActionPreflight { _, _, _ -> ActionPreflightDecision.Approved }, clock = { 20L })
        val result = executor.execute(command, approval) {
            assertEquals(ActionEffectState.STARTED, ledger.get(command.invocationId)?.state)
            ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, EXEC_SHA256_B)
        }
        assertTrue(result is ActionExecutionResult.Applied)
        assertEquals(ActionEffectState.APPLIED, ledger.get(command.invocationId)?.state)
    }

    @Test
    fun `执行异常落 UNKNOWN 不自动重试同一 invocation`() {
        val executor = DataActionExecutor(ledger, ActionPreflight { _, _, _ -> ActionPreflightDecision.Approved }, clock = { 20L })
        val result = executor.execute(command, approval) { throw IllegalStateException("boom") }
        assertTrue(result is ActionExecutionResult.Unknown)
        assertEquals(ActionFailureCode.EXECUTION_FAILED, (result as ActionExecutionResult.Unknown).code)
        assertEquals(ActionEffectState.UNKNOWN, ledger.get(command.invocationId)?.state)
        assertThrows(DuplicateActionInvocationException::class.java) {
            executor.execute(command, approval) { ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, EXEC_SHA256_B) }
        }
    }

    @Test
    fun `证据不匹配落 UNKNOWN 不冒充成功`() {
        val executor = DataActionExecutor(ledger, ActionPreflight { _, _, _ -> ActionPreflightDecision.Approved }, clock = { 20L })
        val result = executor.execute(command, approval) {
            ActionEffectEvidence(ActionEffectEvidenceType.FILE_HASH_READBACK, EXEC_SHA256_B)
        }
        assertTrue(result is ActionExecutionResult.Unknown)
        assertEquals(ActionFailureCode.EVIDENCE_REJECTED, (result as ActionExecutionResult.Unknown).code)
    }

    @Test
    fun `模型调用失败可直接判未生效并释放目标`() {
        val executor = DataActionExecutor(ledger, ActionPreflight { _, _, _ -> ActionPreflightDecision.Approved }, clock = { 20L })
        val modelCommand = command.copy(verb = DataActionVerb.MODEL_CALL)
        val start = executor.begin(modelCommand, approval) as ActionExecutionStart.Approved
        val receipt = executor.failNotApplied(
            start.receipt,
            ActionEffectEvidence(ActionEffectEvidenceType.FAILURE_OBSERVED, EXEC_SHA256_B),
        )
        assertEquals(ActionEffectState.NOT_APPLIED, receipt.state)
        val repeated = executor.failNotApplied(
            start.receipt,
            ActionEffectEvidence(ActionEffectEvidenceType.FAILURE_OBSERVED, EXEC_SHA256_B),
        )
        assertEquals("重复收口不能把已失败动作再写成未确认", receipt, repeated)
        val retry = executor.begin(modelCommand.copy(invocationId = "invoke-2"), approval)
        assertTrue(retry is ActionExecutionStart.Approved)
    }

    private class MemoryStore(var text: String = "") : ActionEffectStore {
        @Synchronized
        override fun <T> transact(update: (String) -> ActionEffectStoreUpdate<T>): T {
            val result = update(text)
            if (result.text != text) text = result.text
            return result.value
        }
    }
}
