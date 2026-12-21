package zcx.datainsight.platform.action

enum class DataActionVerb { IMPORT, DELETE, EXPORT, SHARE, MODEL_CALL }

enum class ActionEffectState { STARTED, APPLIED, NOT_APPLIED, UNKNOWN }

enum class DataActionTargetType { DATASET, FILE, SHARE_TARGET, MODEL_ENDPOINT }

data class DataActionTarget(val type: DataActionTargetType, val id: String)

data class DataActionCommand(
    val invocationId: String,
    val verb: DataActionVerb,
    val target: DataActionTarget,
    val contentDigest: String,
    val requestedAt: Long,
)

enum class ActionEffectEvidenceType {
    DATASET_READBACK,
    TARGET_ABSENT,
    FILE_HASH_READBACK,
    SYSTEM_HANDOFF,
    MODEL_RESULT_ARCHIVED,
    MANUAL_CONFIRMATION,
    FAILURE_OBSERVED,
}

data class ActionEffectEvidence(val type: ActionEffectEvidenceType, val digest: String)

data class ActionReconciliation(
    val resolution: ActionEffectState,
    val evidence: ActionEffectEvidence,
    val at: Long,
    val reasonCode: String? = null,
)

data class ActionEffectReceipt(
    val schemaVersion: Int,
    val invocationId: String,
    val verb: DataActionVerb,
    val target: DataActionTarget,
    val contentDigest: String,
    val state: ActionEffectState,
    val requestedAt: Long,
    val startedAt: Long,
    val finishedAt: Long?,
    val reasonCode: String?,
    val evidence: ActionEffectEvidence?,
    val reconciliation: ActionReconciliation? = null,
)

object DataActionContract {
    const val SCHEMA_VERSION = 1

    fun validate(command: DataActionCommand) {
        require(command.invocationId.isNotBlank()) { "动作 invocationId 不能为空" }
        require(command.target.id.isNotBlank()) { "动作目标不能为空" }
        requireSha256(command.contentDigest)
        require(command.requestedAt >= 0) { "动作时刻不能为负" }
    }

    fun validate(receipt: ActionEffectReceipt) {
        require(receipt.schemaVersion == SCHEMA_VERSION) { "未知动作回执 schema" }
        require(receipt.invocationId.isNotBlank()) { "动作 invocationId 不能为空" }
        require(receipt.target.id.isNotBlank()) { "动作目标不能为空" }
        requireSha256(receipt.contentDigest)
        require(receipt.requestedAt >= 0 && receipt.startedAt >= receipt.requestedAt) { "动作时间顺序不合法" }
        require(receipt.finishedAt == null || receipt.finishedAt >= receipt.startedAt) { "动作完成时间早于开始" }
        when (receipt.state) {
            ActionEffectState.STARTED -> {
                require(receipt.finishedAt == null && receipt.evidence == null && receipt.reasonCode == null) {
                    "STARTED 不得带完成证据或结论"
                }
            }
            ActionEffectState.APPLIED, ActionEffectState.NOT_APPLIED -> {
                val evidence = requireNotNull(receipt.evidence) { "终态必须有效果证据" }
                require(receipt.finishedAt != null) { "终态必须有完成时刻" }
                require(evidence.type.allowedFor(receipt.verb, receipt.state) ||
                    evidence.type == ActionEffectEvidenceType.MANUAL_CONFIRMATION) {
                    "效果证据与动作状态不匹配"
                }
                requireSha256(evidence.digest)
            }
            ActionEffectState.UNKNOWN -> {
                require(!receipt.reasonCode.isNullOrBlank()) { "UNKNOWN 必须带原因码" }
                receipt.evidence?.let { requireSha256(it.digest) }
            }
        }
        receipt.reconciliation?.let { validate(it, receipt) }
    }

    fun isTerminal(state: ActionEffectState): Boolean = state == ActionEffectState.APPLIED || state == ActionEffectState.NOT_APPLIED

    private fun validate(reconciliation: ActionReconciliation, receipt: ActionEffectReceipt) {
        require(receipt.state == ActionEffectState.UNKNOWN || receipt.state == reconciliation.resolution) {
            "核对记录只能来自 UNKNOWN 或与当前终态一致"
        }
        require(reconciliation.resolution != ActionEffectState.STARTED) { "核对不能把动作恢复为 STARTED" }
        require(reconciliation.at >= receipt.startedAt) { "核对时刻不能早于动作开始" }
        requireSha256(reconciliation.evidence.digest)
        if (reconciliation.resolution == ActionEffectState.UNKNOWN) {
            require(!reconciliation.reasonCode.isNullOrBlank()) { "仍未确认时必须带原因码" }
        } else {
            require(reconciliation.evidence.type.allowedFor(receipt.verb, reconciliation.resolution) ||
                reconciliation.evidence.type == ActionEffectEvidenceType.MANUAL_CONFIRMATION) {
                "核对证据与动作状态不匹配"
            }
        }
    }

    private fun requireSha256(value: String) {
        require(value.length == 64 && value.all { it in '0'..'9' || it in 'a'..'f' }) { "摘要必须是 64 位小写 SHA-256" }
    }

    private fun ActionEffectEvidenceType.allowedFor(verb: DataActionVerb, state: ActionEffectState): Boolean =
        if (state == ActionEffectState.NOT_APPLIED) this == ActionEffectEvidenceType.FAILURE_OBSERVED
        else when (verb) {
            DataActionVerb.IMPORT -> this == ActionEffectEvidenceType.DATASET_READBACK
            DataActionVerb.DELETE -> this == ActionEffectEvidenceType.TARGET_ABSENT
            DataActionVerb.EXPORT -> this == ActionEffectEvidenceType.FILE_HASH_READBACK
            DataActionVerb.SHARE -> this == ActionEffectEvidenceType.SYSTEM_HANDOFF
            DataActionVerb.MODEL_CALL -> this == ActionEffectEvidenceType.MODEL_RESULT_ARCHIVED
        }
}
