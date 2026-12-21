package zcx.datainsight.platform.agent

/** 一轮分析的阶段/模型调用/推理轨迹；只在本机内存与报告诊断区使用，不写正文或运行日志。 */
data class StageTrace(
    val phase: String,
    val done: Int = 0,
    val total: Int = 0,
    val title: String = "",
    val atMs: Long = 0,
)

data class CallTrace(
    val id: Int,
    val model: String,
    val stage: String = "",
    val promptChars: Int = 0,
    val maxTokens: Int = 0,
    val messages: Int = 0,
    val startedAt: Long = 0,
    val elapsedMs: Long = 0,
    val tokens: Int? = null,
    val ok: Boolean = true,
    val code: String? = null,
    val attempts: Int = 1,
    val reasoning: String = "",
)

data class RunTrace(
    val runId: String = "",
    val stage: String = "",
    val done: Int = 0,
    val total: Int = 0,
    val title: String = "",
    val stages: List<StageTrace> = emptyList(),
    val calls: List<CallTrace> = emptyList(),
) {
    val totalTokens: Int get() = calls.sumOf { it.tokens ?: 0 }
    val retryCount: Int get() = calls.sumOf { (it.attempts - 1).coerceAtLeast(0) }
    val reasoning: String get() = calls.mapNotNull { it.reasoning.takeIf(String::isNotBlank) }.joinToString("\n\n")

    /** 默认折叠时显示的一行概括：阶段、进度、调用/重试、首段推理摘录。 */
    fun summaryLine(): String = buildString {
        append(if (stage.isNotBlank()) stage else "准备")
        if (total > 0 && title.isNotBlank()) append(" · 第 $done/$total · $title")
        append(" · ${calls.size} 次调用")
        if (retryCount > 0) append(" / $retryCount 次重试")
        val excerpt = reasoning.takeIf { it.isNotBlank() }?.lineSequence()?.firstOrNull { it.isNotBlank() }?.trim()?.take(80)
        if (!excerpt.isNullOrBlank()) append(" · 思考摘录：$excerpt")
    }

    /** 报告“过程与调试信息”里的可折叠推理文本；没有推理内容时明确说没有。 */
    fun reasoningText(): String = buildString {
        val captured = calls.count { it.reasoning.isNotBlank() }
        if (reasoning.isBlank()) {
            appendLine("推理过程：该通道未返回推理内容（不代表没有推理）")
        } else {
            appendLine("推理过程：捕获 $captured 次调用 / ${reasoning.length} 字（默认折叠，展开看全文）")
            appendLine()
            calls.forEachIndexed { index, call ->
                if (call.reasoning.isNotBlank()) {
                    appendLine("── 调用 ${index + 1} · ${call.stage.ifBlank { "模型调用" }} · ${call.model} ──")
                    appendLine(call.reasoning)
                }
            }
        }
    }.trimEnd()
}

/**
 * 进程内分析的总线：模型客户端与阶段回调写入，协调器订阅同一份快照。
 * 只保存内存轨迹；不记录正文或凭据，reasoning 仅给本机界面展开查看。
 */
object RunTraceStore {
    private val lock = Any()
    private var current = RunTrace()
    private var listener: ((RunTrace) -> Unit)? = null
    private var active = false
    private var nextCallId = 1
    private var lastPublishAt = 0L

    fun begin(runId: String, onUpdate: ((RunTrace) -> Unit)? = null) {
        val snapshot = synchronized(lock) {
            current = RunTrace(runId = runId)
            nextCallId = 1
            listener = onUpdate
            active = true
            lastPublishAt = System.currentTimeMillis()
            current
        }
        onUpdate?.invoke(snapshot)
    }

    fun end() {
        synchronized(lock) {
            active = false
            listener = null
        }
    }

    fun snapshot(): RunTrace = synchronized(lock) { current }

    fun currentStage(): String = synchronized(lock) { if (active) current.stage else "" }

    fun stage(phase: String, done: Int = 0, total: Int = 0, title: String = "") {
        val at = System.currentTimeMillis()
        val snapshot = synchronized(lock) {
            if (!active) return
            val nextStage = StageTrace(phase, done, total, title, at)
            current = current.copy(
                stage = phase,
                done = done,
                total = total,
                title = title,
                stages = (current.stages + nextStage).takeLast(120),
            )
            current
        }
        publish(snapshot, force = true)
    }

    fun callStarted(model: String, promptChars: Int, maxTokens: Int, messages: Int = 0): Int {
        val at = System.currentTimeMillis()
        var id = 0
        val snapshot = synchronized(lock) {
            if (!active) return 0
            id = nextCallId++
            val stage = current.stage
            val call = CallTrace(
                id = id,
                model = model,
                stage = stage,
                promptChars = promptChars,
                maxTokens = maxTokens,
                messages = messages,
                startedAt = at,
            )
            current = current.copy(calls = current.calls + call)
            current
        }
        if (id == 0) return 0
        publish(snapshot, force = true)
        return id
    }

    fun callReasoning(id: Int, delta: String) {
        if (delta.isEmpty() || id <= 0) return
        val snapshot = synchronized(lock) {
            if (!active) return@synchronized null
            val index = current.calls.indexOfFirst { it.id == id }
            if (index < 0) return@synchronized null
            val call = current.calls[index]
            val updated = call.copy(reasoning = call.reasoning + delta)
            current = current.copy(calls = current.calls.toMutableList().also { it[index] = updated })
            current
        }
        if (snapshot != null) publish(snapshot, force = false)
    }

    @Suppress("LongParameterList") // 轨迹字段与界面调用明细逐项对应，拆对象会隐藏展示契约。
    fun callFinished(
        id: Int,
        tokens: Int?,
        elapsedMs: Long,
        ok: Boolean,
        code: String? = null,
        attempts: Int = 1,
    ) {
        if (id <= 0) return
        val snapshot = synchronized(lock) {
            if (!active) return@synchronized null
            val index = current.calls.indexOfFirst { it.id == id }
            if (index < 0) return@synchronized null
            val call = current.calls[index].copy(
                elapsedMs = elapsedMs,
                tokens = tokens,
                ok = ok,
                code = code,
                attempts = attempts.coerceAtLeast(1),
            )
            current = current.copy(calls = current.calls.toMutableList().also { it[index] = call })
            current
        }
        if (snapshot != null) publish(snapshot, force = true)
    }

    private fun publish(snapshot: RunTrace, force: Boolean) {
        val target = synchronized(lock) {
            val now = System.currentTimeMillis()
            if (!force && now - lastPublishAt < 250) return
            lastPublishAt = now
            listener
        }
        target?.invoke(snapshot)
    }

    /** 测试用：清空总线，避免用例之间串 trace。 */
    internal fun resetForTest() {
        synchronized(lock) {
            current = RunTrace()
            listener = null
            active = false
            nextCallId = 1
            lastPublishAt = 0L
        }
    }
}
