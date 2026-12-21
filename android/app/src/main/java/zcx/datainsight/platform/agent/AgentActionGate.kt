package zcx.datainsight.platform.agent

import java.util.UUID

/** SAFE 不扩大；其余动作仍必须由用户发起并等待确认。 */
enum class ActionTier { SAFE, CONFIRM, DEEP }

/** 由可信 UI 发起路径登记，不得由模型输出构造；runId 是本轮来源，不是跨轮授权。 */
data class GateSource(val runId: String, val userTriggered: Boolean)

data class GateRequest(
    val id: String,
    val action: String,
    val tier: ActionTier,
    val summary: String,
    val at: Long,
    val deadline: Long?,
    val source: GateSource,
)

/** 仅检验外部租约；调用方必须在实际 AMOO 执行期间持有跨 app 独占租约。 */
fun interface AmooLeaseCheck {
    fun isHeldFor(runId: String): Boolean
}

/** 执行前消费；仅匹配 action/runId 的首次成功消费授权，不能将 Allowed 当可重复执行指令。 */
class ActionAuthorization internal constructor(
    val action: String,
    val runId: String,
    val source: GateSource,
    private val consumePermit: (String, String, AmooLeaseCheck?) -> Boolean,
) {
    fun consume(action: String, runId: String, lease: AmooLeaseCheck? = null): Boolean =
        consumePermit(action, runId, lease)
}

sealed class GateOutcome {
    class Allowed internal constructor(val token: ActionAuthorization) : GateOutcome()
    data class Denied(val reason: String) : GateOutcome()
}

private enum class GateDecision { APPROVED, DENIED, TIMED_OUT }

private class GateSlot(val request: GateRequest, var firstDecision: GateDecision? = null)

/**
 * 进程内闸门：所有状态共享同一把锁，UI/通知第一次决定获准，结果只取一次。
 * clock 必须注入单调毫秒时钟（Android 使用 SystemClock.elapsedRealtime），不可传墙钟。
 * 到 deadline（包括恰好 40 秒）即拒绝；已确认但未取走/消费的过期授权也不能执行。
 * 审计仅含已注册动作、档位、结论与时刻，不记录 summary、参数、来源凭据或正文。
 */
class AgentActionGate(
    registry: Map<String, ActionTier>,
    private val clock: () -> Long,
    private val timeoutMs: Long = TIMEOUT_MS,
) {
    private val registry = registry.toMap()
    private val lock = Any()
    private val sessionId = UUID.randomUUID().toString()
    private val waiting = LinkedHashMap<String, GateSlot>()
    private val grants = HashMap<String, GateRequest>()
    private val auditLines = mutableListOf<String>()
    private var seq = 0L

    init {
        require(timeoutMs > 0) { "确认等待时长必须为正" }
    }

    val head: GateRequest? get() = synchronized(lock) { waiting.values.firstOrNull()?.request }
    val audit: List<String> get() = synchronized(lock) { auditLines.toList() }

    /** 缺少来源只允许 SAFE；即使误把模型动作注册成 SAFE，仍不能省略用户发起凭据。 */
    fun request(action: String, summary: String, source: GateSource? = null): Pair<String, GateOutcome?> = synchronized(lock) {
        val tier = registry[action] ?: return@synchronized "" to deny("UNREGISTERED", null, "未登记的动作，一律拒绝")
        val reason = sourceProblem(action, tier, source)
        if (reason != null) return@synchronized "" to deny(action, tier, reason)
        val id = "$sessionId-g${++seq}"
        val at = clock()
        val deadline = if (tier == ActionTier.SAFE) null else Math.addExact(at, timeoutMs)
        val req = GateRequest(id, action, tier, summary, at, deadline, source ?: GateSource(id, false))
        if (tier == ActionTier.SAFE) id to allow(req) else {
            waiting[id] = GateSlot(req)
            id to null
        }
    }

    /** false 表示未知、已决定或到期；迟到通知绝不会影响另一个 session/run。 */
    fun resolve(id: String, approved: Boolean): Boolean = synchronized(lock) {
        val slot = waiting[id] ?: return@synchronized false
        when {
            slot.firstDecision != null -> false
            expired(slot.request) -> {
                slot.firstDecision = GateDecision.TIMED_OUT
                false
            }
            else -> {
                slot.firstDecision = if (approved) GateDecision.APPROVED else GateDecision.DENIED
                true
            }
        }
    }

    /** null 表示等待中或已取走/取消/未知；非 null 结果只交付一次。超时优先于批准。 */
    fun poll(id: String): GateOutcome? = synchronized(lock) {
        val slot = waiting[id] ?: return@synchronized null
        val decision = if (expired(slot.request)) GateDecision.TIMED_OUT else slot.firstDecision ?: return@synchronized null
        waiting.remove(id)
        when (decision) {
            GateDecision.APPROVED -> allow(slot.request)
            GateDecision.DENIED -> deny(slot.request.action, slot.request.tier, "用户拒绝")
            GateDecision.TIMED_OUT -> deny(slot.request.action, slot.request.tier, "${timeoutMs / MS_PER_S} 秒确认期限已过，按拒绝处理")
        }
    }

    /** 同时撤销待审请求和已交付但未消费的授权；不创建可供再次执行的结果。 */
    fun cancel(id: String): Boolean = synchronized(lock) {
        val req = waiting.remove(id)?.request ?: grants.remove(id) ?: return@synchronized false
        grants.remove(id)
        deny(req.action, req.tier, "已取消")
        true
    }

    private fun allow(req: GateRequest): GateOutcome {
        grants[req.id] = req
        auditLines += "${clock()}\t${req.action}\t${req.tier.name}\t放行"
        val token = ActionAuthorization(req.action, req.source.runId, req.source) { action, runId, lease ->
            consume(req.id, action, runId, lease)
        }
        return GateOutcome.Allowed(token)
    }

    private fun consume(id: String, action: String, runId: String, lease: AmooLeaseCheck?): Boolean = synchronized(lock) {
        val req = grants[id] ?: return@synchronized false
        when {
            expired(req) -> {
                grants.remove(id)
                deny(req.action, req.tier, "执行前授权已到期")
                false
            }
            req.action != action || req.source.runId != runId -> false
            action == "model.send.amoo" && lease?.isHeldFor(runId) != true -> false
            else -> grants.remove(id) === req && !expired(req)
        }
    }

    private fun sourceProblem(action: String, tier: ActionTier, source: GateSource?): String? = when {
        action.startsWith("model.send.") && tier == ActionTier.SAFE -> "模型外发动作不得登记为 SAFE"
        tier != ActionTier.SAFE && (source?.userTriggered != true || source.runId.isBlank()) -> "缺少本轮用户发起凭据"
        source != null && source.runId.isBlank() -> "本轮 runId 不能为空"
        else -> null
    }

    private fun expired(req: GateRequest): Boolean {
        val now = clock()
        return now < req.at || req.deadline?.let { now >= it } == true
    }

    private fun deny(action: String, tier: ActionTier?, reason: String): GateOutcome {
        auditLines += "${clock()}\t$action\t${tier?.name ?: "UNREGISTERED"}\t拒绝"
        return GateOutcome.Denied(reason)
    }

    companion object {
        const val TIMEOUT_MS = 40_000L
        private const val MS_PER_S = 1000

        val DEFAULT_REGISTRY: Map<String, ActionTier> = mapOf(
            "dataset.read" to ActionTier.SAFE,
            "report.deterministic" to ActionTier.SAFE,
            "model.send.openai" to ActionTier.CONFIRM,
            "model.send.studio" to ActionTier.CONFIRM,
            "model.send.amoo" to ActionTier.CONFIRM,
            "dataset.delete" to ActionTier.CONFIRM,
            "report.share" to ActionTier.CONFIRM,
        )
    }
}
