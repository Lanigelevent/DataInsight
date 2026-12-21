package zcx.datainsight.platform.action

import java.security.MessageDigest

class DuplicateActionInvocationException(val invocationId: String) :
    IllegalStateException("同一动作 invocation 已登记，拒绝重复执行")

class ActionTargetBusyException(val target: DataActionTarget) :
    IllegalStateException("目标仍有未确认动作，拒绝新的写动作")

class ActionEffectTransitionException : IllegalStateException("动作效果状态迁移不合法")

class ActionEffectCapacityException : IllegalStateException("效果账本容量已满，拒绝删除未确认项或重复使用旧 invocation")

class ActionEffectLedgerCorruptException : IllegalStateException("效果账本损坏，原始存储未改动；禁止按空账继续")

data class ActionEffectStoreUpdate<T>(val text: String, val value: T)

interface ActionEffectStore {
    fun <T> transact(update: (String) -> ActionEffectStoreUpdate<T>): T
}

internal data class ActionEffectLedgerState(
    val schemaVersion: Int,
    val receipts: List<ActionEffectReceipt>,
    val retiredInvocationIds: List<String>,
)

class ActionEffectLedger(
    private val store: ActionEffectStore,
    private val capacity: Int = DEFAULT_CAPACITY,
    private val fenceCapacity: Int = capacity * 4,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    init {
        require(capacity > 0 && fenceCapacity >= capacity) { "效果账本容量与 invocation 围栏必须为正" }
    }

    fun start(command: DataActionCommand, at: Long = clock()): ActionEffectReceipt = store.edit { state ->
        DataActionContract.validate(command)
        require(at >= command.requestedAt) { "动作开始时间不能早于请求时间" }
        if (state.receipts.any { it.invocationId == command.invocationId } ||
            command.invocationId in state.retiredInvocationIds) {
            throw DuplicateActionInvocationException(command.invocationId)
        }
        if (state.receipts.any { it.target == command.target && !DataActionContract.isTerminal(it.state) }) {
            throw ActionTargetBusyException(command.target)
        }
        val room = makeRoom(state, capacity, fenceCapacity)
        val receipt = ActionEffectReceipt(
            schemaVersion = DataActionContract.SCHEMA_VERSION,
            invocationId = command.invocationId,
            verb = command.verb,
            target = command.target,
            contentDigest = command.contentDigest,
            state = ActionEffectState.STARTED,
            requestedAt = command.requestedAt,
            startedAt = at,
            finishedAt = null,
            reasonCode = null,
            evidence = null,
        ).also(DataActionContract::validate)
        room.copy(receipts = room.receipts + receipt) to receipt
    }

    fun applied(invocationId: String, at: Long = clock(), evidence: ActionEffectEvidence): ActionEffectReceipt =
        finish(invocationId, at, ActionEffectState.APPLIED, evidence)

    fun notApplied(invocationId: String, at: Long = clock(), evidence: ActionEffectEvidence): ActionEffectReceipt =
        finish(invocationId, at, ActionEffectState.NOT_APPLIED, evidence)

    fun unknown(invocationId: String, at: Long = clock(), reasonCode: String): ActionEffectReceipt = store.edit { state ->
        val current = state.requireReceipt(invocationId)
        require(current.state == ActionEffectState.STARTED) { "只有 STARTED 可以转为 UNKNOWN" }
        require(reasonCode.isNotBlank()) { "UNKNOWN 必须带原因码" }
        val next = current.copy(
            state = ActionEffectState.UNKNOWN,
            finishedAt = at,
            reasonCode = reasonCode,
            evidence = null,
        ).also(DataActionContract::validate)
        state.replace(next) to next
    }

    fun recoverInterrupted(at: Long = clock()): List<ActionEffectReceipt> = store.edit { state ->
        val recovered = state.receipts.mapNotNull { receipt ->
            /* 旧版本把中断的 MODEL_CALL 折成 UNKNOWN 后就再无出口（核对入口已下架）；
             * 收口时连这批存量一起结算，否则升级后老数据仍永久 busy。 */
            if (receipt.state == ActionEffectState.UNKNOWN && receipt.verb in AUTO_SETTLE_ON_INTERRUPT) {
                return@mapNotNull settleUnknown(receipt, at)
            }
            if (receipt.state != ActionEffectState.STARTED) return@mapNotNull null
            if (receipt.verb in AUTO_SETTLE_ON_INTERRUPT) return@mapNotNull settleInterrupted(receipt, at)
            receipt.copy(
                state = ActionEffectState.UNKNOWN,
                finishedAt = at,
                reasonCode = PROCESS_INTERRUPTED,
                evidence = null,
            ).also(DataActionContract::validate)
        }
        val recoveredById = recovered.associateBy { it.invocationId }
        val receipts = state.receipts.map { recoveredById[it.invocationId] ?: it }
        state.copy(receipts = receipts) to recovered
    }

    fun reconcile(
        invocationId: String,
        resolution: ActionEffectState,
        at: Long = clock(),
        evidence: ActionEffectEvidence,
        reasonCode: String? = null,
    ): ActionEffectReceipt = store.edit { state ->
        val current = state.requireReceipt(invocationId)
        require(current.state == ActionEffectState.UNKNOWN) { "只有 UNKNOWN 可以进入效果核对" }
        val reconciliation = ActionReconciliation(resolution, evidence, at, reasonCode)
        val next = when (resolution) {
            ActionEffectState.STARTED -> throw ActionEffectTransitionException()
            ActionEffectState.UNKNOWN -> current.copy(
                finishedAt = at,
                reasonCode = requireNotNull(reasonCode?.takeIf { it.isNotBlank() }) { "仍未确认时必须带原因码" },
                reconciliation = reconciliation,
            )
            ActionEffectState.APPLIED, ActionEffectState.NOT_APPLIED -> current.copy(
                state = resolution,
                finishedAt = at,
                reasonCode = null,
                evidence = evidence,
                reconciliation = reconciliation,
            )
        }.also(DataActionContract::validate)
        state.replace(next) to next
    }

    fun get(invocationId: String): ActionEffectReceipt? = store.read { state ->
        state.receipts.firstOrNull { it.invocationId == invocationId }
    }

    fun unresolved(): List<ActionEffectReceipt> = store.read { state ->
        state.receipts.filterNot { DataActionContract.isTerminal(it.state) }
    }

    fun history(): List<ActionEffectReceipt> = store.read { state -> state.receipts }

    private fun finish(
        invocationId: String,
        at: Long,
        state: ActionEffectState,
        evidence: ActionEffectEvidence,
    ): ActionEffectReceipt = store.edit { current ->
        val receipt = current.requireReceipt(invocationId)
        require(receipt.state == ActionEffectState.STARTED) { "只有 STARTED 可以落效果终态" }
        val next = receipt.copy(
            state = state,
            finishedAt = at,
            reasonCode = null,
            evidence = evidence,
        ).also(DataActionContract::validate)
        current.replace(next) to next
    }

    companion object {
        const val DEFAULT_CAPACITY = 64
        const val PROCESS_INTERRUPTED = "PROCESS_INTERRUPTED"

        /**
         * 进程被打断（STARTED 遗留）时**可以直接判未生效**的动词：它们不写数据集，重跑只多一次调用。
         * 数据集写动作一律仍转 UNKNOWN、等带证据核对；名单只许收窄，加动词要同批改决定与判据。
         */
        val AUTO_SETTLE_ON_INTERRUPT: Set<DataActionVerb> = setOf(DataActionVerb.MODEL_CALL)
    }
}

/**
 * 中断自动收口的回执：证据摘要由 policy + 原因码 + invocation **确定性导出**
 * （不是外部读回，也不冒充读回），只作"这条为何被判未生效"的审计标签。
 */
private fun settleInterrupted(receipt: ActionEffectReceipt, at: Long): ActionEffectReceipt = receipt.copy(
    state = ActionEffectState.NOT_APPLIED,
    finishedAt = at,
    reasonCode = ActionEffectLedger.PROCESS_INTERRUPTED,
    evidence = interruptedEvidence(receipt.invocationId, ActionEffectLedger.PROCESS_INTERRUPTED),
).also(DataActionContract::validate)

/**
 * 存量 UNKNOWN 的结算：**保留原原因码**（TIMEOUT / EXECUTION_FAILED / PROCESS_INTERRUPTED 各说各的），
 * 另在 reconciliation 里记下自动收口；证据用 FAILURE_OBSERVED 以区别于人工的 MANUAL_CONFIRMATION。
 */
private fun settleUnknown(receipt: ActionEffectReceipt, at: Long): ActionEffectReceipt = receipt.copy(
    state = ActionEffectState.NOT_APPLIED,
    finishedAt = at,
    evidence = interruptedEvidence(receipt.invocationId, receipt.reasonCode.orEmpty()),
    reconciliation = ActionReconciliation(
        resolution = ActionEffectState.NOT_APPLIED,
        evidence = interruptedEvidence(receipt.invocationId, receipt.reasonCode.orEmpty()),
        at = at,
        reasonCode = receipt.reasonCode,
    ),
).also(DataActionContract::validate)

private fun interruptedEvidence(invocationId: String, reason: String): ActionEffectEvidence = ActionEffectEvidence(
    ActionEffectEvidenceType.FAILURE_OBSERVED,
    sha256Hex("AUTO_SETTLE:$reason:$invocationId"),
)

private fun sha256Hex(value: String): String = MessageDigest.getInstance("SHA-256")
    .digest(value.toByteArray(Charsets.UTF_8))
    .joinToString("") { "%02x".format(it) }

private fun ActionEffectLedgerState.requireReceipt(invocationId: String): ActionEffectReceipt =
    receipts.firstOrNull { it.invocationId == invocationId } ?: throw NoSuchElementException("动作 invocation 不存在")

private fun ActionEffectLedgerState.replace(receipt: ActionEffectReceipt): ActionEffectLedgerState =
    copy(receipts = receipts.map { if (it.invocationId == receipt.invocationId) receipt else it })

private fun makeRoom(state: ActionEffectLedgerState, capacity: Int, fenceCapacity: Int): ActionEffectLedgerState {
    if (state.receipts.size < capacity) return state
    val needed = state.receipts.size - capacity + 1
    val removable = state.receipts.filter { DataActionContract.isTerminal(it.state) }
        .sortedWith(compareBy({ it.finishedAt }, { it.invocationId }))
        .take(needed)
    if (removable.size < needed) throw ActionEffectCapacityException()
    val retired = state.retiredInvocationIds + removable.map { it.invocationId }
    if (retired.size > fenceCapacity) throw ActionEffectCapacityException()
    val removed = removable.map { it.invocationId }.toSet()
    return state.copy(receipts = state.receipts.filterNot { it.invocationId in removed }, retiredInvocationIds = retired)
}

private fun <T> ActionEffectStore.edit(
    transform: (ActionEffectLedgerState) -> Pair<ActionEffectLedgerState, T>,
): T = transact { text ->
    val (next, value) = transform(ActionEffectLedgerCodec.read(text))
    ActionEffectStoreUpdate(ActionEffectLedgerCodec.write(next), value)
}

private fun <T> ActionEffectStore.read(transform: (ActionEffectLedgerState) -> T): T = transact { text ->
    ActionEffectStoreUpdate(text, transform(ActionEffectLedgerCodec.read(text)))
}
