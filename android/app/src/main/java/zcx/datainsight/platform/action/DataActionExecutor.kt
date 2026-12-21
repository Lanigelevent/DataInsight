package zcx.datainsight.platform.action

enum class ActionFailureCode { APPROVAL_INVALID, PREFLIGHT_DENIED, EXECUTION_FAILED, EVIDENCE_REJECTED }

data class ActionApproval(val id: String, val approvedAt: Long, val expiresAt: Long, val userTriggered: Boolean)

sealed class ActionPreflightDecision {
    data object Approved : ActionPreflightDecision()
    data class Denied(val code: ActionFailureCode) : ActionPreflightDecision()
}

fun interface ActionPreflight {
    fun check(command: DataActionCommand, approval: ActionApproval, now: Long): ActionPreflightDecision
}

sealed class ActionExecutionStart {
    data class Approved(val receipt: ActionEffectReceipt) : ActionExecutionStart()
    data class Rejected(val code: ActionFailureCode) : ActionExecutionStart()
}

sealed class ActionExecutionResult {
    data class Applied(val receipt: ActionEffectReceipt) : ActionExecutionResult()
    data class Rejected(val code: ActionFailureCode) : ActionExecutionResult()
    data class Unknown(val receipt: ActionEffectReceipt, val code: ActionFailureCode, val cause: Throwable?) : ActionExecutionResult()
}

class DataActionExecutor(
    private val ledger: ActionEffectLedger,
    private val preflight: ActionPreflight,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    fun begin(command: DataActionCommand, approval: ActionApproval): ActionExecutionStart {
        val now = clock()
        if (!approvalValid(approval, now)) {
            return ActionExecutionStart.Rejected(ActionFailureCode.APPROVAL_INVALID)
        }
        return when (val decision = preflight.check(command, approval, now)) {
            is ActionPreflightDecision.Denied -> ActionExecutionStart.Rejected(decision.code)
            ActionPreflightDecision.Approved -> ActionExecutionStart.Approved(ledger.start(command, now))
        }
    }

    fun complete(receipt: ActionEffectReceipt, evidence: ActionEffectEvidence): ActionEffectReceipt =
        ledger.applied(receipt.invocationId, clock(), evidence)

    fun fail(receipt: ActionEffectReceipt, code: ActionFailureCode, cause: Throwable? = null): ActionExecutionResult.Unknown {
        val unknown = ledger.unknown(receipt.invocationId, clock(), code.name)
        return ActionExecutionResult.Unknown(unknown, code, cause)
    }

    /** 已知没有落地效果的失败（例如模型调用未归档）直接终态收口，不把目标永久留在 UNKNOWN。 */
    fun failNotApplied(receipt: ActionEffectReceipt, evidence: ActionEffectEvidence): ActionEffectReceipt {
        val current = ledger.get(receipt.invocationId) ?: error("动作 invocation 不存在")
        if (current.state == ActionEffectState.NOT_APPLIED) return current
        return ledger.notApplied(receipt.invocationId, clock(), evidence)
    }

    fun execute(
        command: DataActionCommand,
        approval: ActionApproval,
        operation: (DataActionCommand) -> ActionEffectEvidence,
    ): ActionExecutionResult = when (val start = begin(command, approval)) {
        is ActionExecutionStart.Rejected -> ActionExecutionResult.Rejected(start.code)
        is ActionExecutionStart.Approved -> {
            val evidence = try {
                operation(command)
            } catch (e: Exception) {
                return fail(start.receipt, ActionFailureCode.EXECUTION_FAILED, e)
            }
            try {
                ActionExecutionResult.Applied(complete(start.receipt, evidence))
            } catch (e: Exception) {
                fail(start.receipt, ActionFailureCode.EVIDENCE_REJECTED, e)
            }
        }
    }

    fun unresolved(): List<ActionEffectReceipt> = ledger.unresolved()

    fun recoverInterrupted(): List<ActionEffectReceipt> = ledger.recoverInterrupted()

    fun reconcile(
        invocationId: String,
        resolution: ActionEffectState,
        evidence: ActionEffectEvidence,
        reasonCode: String? = null,
    ): ActionEffectReceipt = ledger.reconcile(invocationId, resolution, clock(), evidence, reasonCode)
}

private fun approvalValid(approval: ActionApproval, now: Long): Boolean =
    approval.userTriggered && approval.id.isNotBlank() && approval.approvedAt <= now && approval.expiresAt > now
