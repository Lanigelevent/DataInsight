package zcx.datainsight.platform.studio

import org.json.JSONArray
import org.json.JSONObject

/**
 * Studio 模型回合的纯协议（批 T-STUDIO-LLM-PROTO-1）。
 *
 * 形状逐字取自引擎 `stepx/lib/model-studio.js`（`turn` / `handleFrame`）：
 * WS 打开 → `project.switch` →（ACK 后）`chat.send` → 收 `message.append` 直到 `turn.completed`。
 * 本件零 I/O、零 Android 依赖：帧构造与累积器可直接 JVM 求值；WS/HTTP 传输在别的件里。
 */
object StudioChatProtocol {
    const val WS_URL = "wss://studio-api.stepx.com/ws"
    const val USER_LOCALE = "zh"
    const val ACK_MS = 400L
    const val IDLE_MS = 40_000L
    const val TURN_MS = 90_000L
    const val PING_MS = 25_000L
    const val MAX_PROJECTS = 8

    fun projectSwitch(projectId: String): String = JSONObject()
        .put("type", "project.switch")
        .put("projectId", projectId)
        .put("payload", JSONObject().put("projectSwitch", JSONObject().put("resumeSeq", JSONObject())))
        .toString()

    fun chatSend(projectId: String, sessionId: String?, turnId: String, text: String, model: String): String {
        val chatSend = JSONObject().put(
            "doc",
            JSONObject().put("blocks", JSONArray().put(JSONObject().put("text", text))),
        )
        if (model.isNotEmpty() && model != "auto") chatSend.put("model", model)
        val root = JSONObject()
            .put("type", "chat.send")
            .put("projectId", projectId)
            .put("turnId", turnId)
        if (!sessionId.isNullOrEmpty()) root.put("sessionId", sessionId)
        return root.put("payload", JSONObject().put("chatSend", chatSend))
            .put("userLocale", USER_LOCALE)
            .toString()
    }

    fun interrupt(projectId: String, sessionId: String?): String {
        val root = JSONObject().put("type", "chat.interrupt").put("projectId", projectId)
        if (!sessionId.isNullOrEmpty()) root.put("sessionId", sessionId)
        return root.toString()
    }

    fun ping(): String = JSONObject().put("type", "ping").toString()
}

/** 一回合的最终读数；[ctxFull] 是站点报的上下文水位（不是 finish_reason=length）。 */
data class StudioTurnResult(
    val text: String,
    val thinking: String,
    val totalTokens: Int,
    val tokensReported: Boolean,
    val ctxFull: Boolean,
    val sessionId: String?,
    val turnId: String,
)

/**
 * 帧累积器：与引擎 `handleFrame` 同口径——`message.append` 按 `sessionId:seq` 去重、
 * 外来 `turnId` 一律忽略、`context.update` 只认带数值的 `totalTokens`、终态帧返回 true。
 */
class StudioTurnAccumulator(
    turnId: String,
    private val onText: ((String) -> Unit)? = null,
) {
    private val seen = HashSet<String>()
    private val textBuf = StringBuilder()
    private val thinkingBuf = StringBuilder()

    var sessionId: String? = null
        private set
    var currentTurnId: String = turnId
        private set
    var totalTokens: Int = 0
        private set
    var tokensReported: Boolean = false
        private set
    var ctxFull: Boolean = false
        private set
    var completed: Boolean = false
        private set
    var failed: String? = null
        private set

    fun result(): StudioTurnResult = StudioTurnResult(
        text = textBuf.toString(),
        thinking = thinkingBuf.toString(),
        totalTokens = totalTokens,
        tokensReported = tokensReported,
        ctxFull = ctxFull,
        sessionId = sessionId,
        turnId = currentTurnId,
    )

    /** 返回 true = 本回合已终结（completed 或 failed）。 */
    fun accept(frame: JSONObject): Boolean {
        val frameSid = frame.optString("sessionId", "")
        if (frameSid.isNotEmpty() && sessionId == null) sessionId = frameSid
        return when (frame.optString("type", "")) {
            "pong", "chat.queued" -> false
            "ack" -> {
                acceptAck(frame)
                false
            }
            "message.append" -> {
                acceptAppend(frame)
                false
            }
            "context.update" -> {
                acceptContext(frame)
                false
            }
            "turn.completed" -> finish(frame) { completed = true }
            "turn.failed" -> finish(frame) { failed = failureReason(frame) }
            "error" -> finish(frame) { failed = "Step Studio 错误：${payloadText(frame).take(300)}" }
            "user.banned" -> finish(frame) { failed = "该 Step Studio 账号已被封禁" }
            else -> false
        }
    }

    private inline fun finish(frame: JSONObject, block: () -> Unit): Boolean {
        if (foreignTurn(frame)) return false
        block()
        return true
    }

    private fun acceptAck(frame: JSONObject) {
        val t = frame.optString("turnId", "")
        if (t.isNotEmpty()) currentTurnId = t
    }

    private fun failureReason(frame: JSONObject): String {
        val why = frame.optJSONObject("payload")?.optJSONObject("turnFailed")
        val reason = why?.optString("reason", "").orEmpty()
        if (reason.isNotEmpty()) return reason
        val message = why?.optString("message", "").orEmpty()
        if (message.isNotEmpty()) return message
        return why?.toString()?.take(200) ?: "Step Studio 回合失败"
    }

    private fun payloadText(frame: JSONObject): String =
        (if (frame.has("payload")) frame.opt("payload") else frame).toString()

    private fun foreignTurn(frame: JSONObject): Boolean =
        frame.has("turnId") && frame.optString("turnId", "") != currentTurnId

    private fun acceptAppend(frame: JSONObject) {
        if (foreignTurn(frame)) return
        val frameSid = frame.optString("sessionId", "")
        val seq = if (frame.has("seq")) frame.optInt("seq", -1) else -1
        if (seq >= 0 && frameSid.isNotEmpty()) {
            if (!seen.add("$frameSid:$seq")) return
        }
        val append = frame.optJSONObject("payload")?.optJSONObject("messageAppend") ?: return
        val kind = append.optString("kind", "other")
        val delta = append.optString("delta", "")
        when (kind) {
            "text" -> {
                textBuf.append(delta)
                if (delta.isNotEmpty()) onText?.invoke(delta)
            }
            "thinking" -> thinkingBuf.append(delta)
        }
    }

    private fun acceptContext(frame: JSONObject) {
        val context = frame.optJSONObject("payload")?.optJSONObject("contextUpdate") ?: return
        if (context.has("totalTokens") && !context.isNull("totalTokens")) {
            val total = context.optInt("totalTokens", -1)
            if (total >= 0) {
                totalTokens = total
                tokensReported = true
            }
        }
        val percentage = context.optDouble("percentage", 0.0)
        val max = context.optInt("maxTokens", 0)
        if (percentage >= 95.0 || (max > 0 && totalTokens.toDouble() / max >= 0.95)) ctxFull = true
    }
}
