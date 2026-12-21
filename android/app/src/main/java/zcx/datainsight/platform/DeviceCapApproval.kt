package zcx.datainsight.platform

/** 审批三档：低风险直接放行，中/高风险先问，未接通的直接拒。 */
enum class ApprovalDecision { ALLOW, ASK, DENY }

data class ApprovalRequest(
    val id: String,
    val verb: DeviceCap.Verb,
    val decision: ApprovalDecision,
    val needsTypedConfirm: Boolean,
    val note: String,
)

data class ApprovalResult(val id: String, val ok: Boolean, val note: String)

/**
 * 设备能力的审批策略（DC-3）：策略住在纯层，队列只负责"谁在等、谁被允许"。
 *
 * 三档：
 *  - 没生产者（producer=null）⇒ DENY：不排队、不执行（与 [DeviceCap.receiptFor] 的总闸同向）；
 *  - riskLevel=low ⇒ ALLOW：不打断用户；
 *  - medium/high ⇒ ASK：high 另标 needsTypedConfirm（引擎那侧要手写资源编号）。
 */
object DeviceCapApproval {
    fun decide(verb: DeviceCap.Verb): ApprovalDecision {
        val declaration = DeviceCap.declaration(verb)
        return when {
            !declaration.bindable -> ApprovalDecision.DENY
            declaration.riskLevel == DeviceCap.Risk.LOW -> ApprovalDecision.ALLOW
            else -> ApprovalDecision.ASK
        }
    }

    fun request(verb: DeviceCap.Verb, sequence: Int): ApprovalRequest {
        val declaration = DeviceCap.declaration(verb)
        val decision = decide(verb)
        val typed = declaration.bindable && declaration.riskLevel == DeviceCap.Risk.HIGH
        val note = when (decision) {
            ApprovalDecision.DENY -> "这个能力还没接通：不排队，也不能执行"
            ApprovalDecision.ALLOW -> "低风险能力：直接执行"
            ApprovalDecision.ASK -> if (typed) "高风险：需要你确认，并手写目标编号" else "需要你确认后再执行"
        }
        return ApprovalRequest(
            id = "${verb.name}#$sequence",
            verb = verb,
            decision = decision,
            needsTypedConfirm = typed,
            note = note,
        )
    }
}

/** 审批队列（纯 Kotlin）：只存待批与已允许的请求；不读盘、不弹窗、不依赖 Android。 */
class ApprovalQueue {
    private var sequence = 0
    private val waiting = LinkedHashMap<String, ApprovalRequest>()
    private val approved = LinkedHashSet<String>()

    /** 发一条请求：ASK 进待批；ALLOW/DENY 不进队（前者可直接执行，后者本就不能执行）。 */
    fun request(verb: DeviceCap.Verb): ApprovalRequest {
        sequence += 1
        val request = DeviceCapApproval.request(verb, sequence)
        if (request.decision == ApprovalDecision.ASK) waiting[request.id] = request
        return request
    }

    fun pending(): List<ApprovalRequest> = waiting.values.toList()

    /** 对一条待批请求做决定；找不到（没发过 / 已决过）如实返回 false。 */
    fun decide(id: String, allow: Boolean): ApprovalResult {
        val request = waiting.remove(id) ?: return ApprovalResult(id, false, "没有这条待批请求（或已经决过）")
        if (allow) approved.add(id)
        return ApprovalResult(id, true, if (allow) "已允许：${request.verb.name}" else "已拒绝：${request.verb.name}")
    }

    /** 是否可执行：ALLOW 不需要请求；ASK 必须有一条同 id 的允许；DENY 永远不可执行。 */
    fun mayRun(verb: DeviceCap.Verb, id: String = ""): Boolean = when (DeviceCapApproval.decide(verb)) {
        ApprovalDecision.ALLOW -> true
        ApprovalDecision.DENY -> false
        ApprovalDecision.ASK -> id.isNotBlank() && approved.contains(id)
    }

    fun clear() {
        waiting.clear()
        approved.clear()
        sequence = 0
    }
}
