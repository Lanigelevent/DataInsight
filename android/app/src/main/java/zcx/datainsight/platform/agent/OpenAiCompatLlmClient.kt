package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import zcx.datainsight.platform.AppRuntimeLog
import zcx.datainsight.platform.SseParser

/** 用户注入的服务商配置；凭据不进 toString，地址在发送前由 ModelUrl 检查。 */
class ModelEndpoint(val baseUrl: String, val model: String, internal val apiKey: String) {
    override fun toString(): String = "ModelEndpoint(model=$model, apiKey=***, address=已配置)"
}

class LlmTransportException(message: String, cause: Throwable? = null) : IOException(message, cause)

/**
 * 「停止」那一半的能力位（批 CW-2）：core 的 cancelSignal 只能拦**计算**，
 * 拦不住一次已经在飞的 HTTPS 流——不掐连接，用户按了停止还要等它自己写完。
 * 两条能发请求的通道各自实现，调用侧只认这一个形状。
 */
interface CancellableLlmClient {
    fun cancelActive()
}

/**
 * OpenAI 兼容请求与 SSE。关闭自动重定向/连接重试：凭据不随 Location 出访，重试由 agent 的策略层决定。
 * 单次调用硬上限 [DEFAULT_CALL_TIMEOUT_MS]（callTimeout）：远端挂起连接不再无限悬挂，到点必以
 * LlmTransportException 失败，由上层保留断点后重试/续跑；读超时仍为 0（非流式推理完成前没有字节可读）。
 * 阻塞调用必须在 IO 线程执行；停止须同时交 core cancelSignal 与 cancelActive。
 */
class OpenAiCompatLlmClient(
    private val endpoint: ModelEndpoint,
    connectTimeoutMs: Int = 10_000,
    private val callTimeoutMs: Int = DEFAULT_CALL_TIMEOUT_MS,
    /** 用量落账：model / tokens（没报为 null）/ ok / code / 起止毫秒。 */
    private val onUsage: ((String, Int?, Boolean, String?, Long, Long) -> Unit)? = null,
) : LlmClient, CancellableLlmClient {
    private val transport = OkHttpClient.Builder()
        .connectTimeout(connectTimeoutMs.toLong(), TimeUnit.MILLISECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .callTimeout(callTimeoutMs.toLong(), TimeUnit.MILLISECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .build()
    private val active = ConcurrentHashMap<Long, Call>()
    private val callCounter = AtomicLong()
    /** 同一客户端实例 = 同一对话会话；OpenCode Go 用它做路由与缓存。 */
    private val sessionId = java.util.UUID.randomUUID().toString()
    private val tokenUsage = ThreadLocal<Int?>()

    /** usage 缺字段时 null，不把端口被迫返回的 0 当成真实 token 用量。 */
    var lastTokenUsage: Int?
        get() = tokenUsage.get()
        private set(value) {
            if (value == null) tokenUsage.remove() else tokenUsage.set(value)
        }

    override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult =
        invoke(model, messages, temperature, maxTokens, null)

    override fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult = invoke(model, messages, temperature, maxTokens, onToken)

    override fun cancelActive() { active.values.forEach { it.cancel() } }

    private data class CallOutcome(val reply: OpenAiReply, val retry: Boolean)

    private fun invoke(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult {
        val selected = model.takeUnless { it.isBlank() || it == "default" } ?: endpoint.model
        val startedAt = System.currentTimeMillis()
        val initialLimit = maxOf(maxTokens, budgetHintFor(selected), learnedBudgetFor(selected)).coerceAtLeast(1)
        var limit = initialLimit
        var totalTokens = 0
        var attempts = 0
        val traceId = RunTraceStore.callStarted(
            model = selected,
            promptChars = messages.sumOf { it.second.length },
            maxTokens = initialLimit,
            messages = messages.size,
        )
        try {
            while (true) {
                attempts += 1
                val outcome = executeCall(selected, messages, temperature, limit, onToken, traceId, attempts)
                totalTokens += outcome.reply.tokens ?: 0
                if (!outcome.retry) {
                    val elapsed = System.currentTimeMillis() - startedAt
                    val reportedTokens = totalTokens.takeIf { it > 0 || outcome.reply.tokens != null }
                    onUsage?.invoke(selected, reportedTokens, true, null, startedAt, System.currentTimeMillis())
                    RunTraceStore.callFinished(traceId, reportedTokens, elapsed, true, null, attempts)
                    return ChatResult(outcome.reply.text, totalTokens, outcome.reply.truncated)
                }
                val next = (limit * 4).coerceAtMost(MAX_BUDGET)
                rememberBudget(selected, next)
                limit = next
            }
        } catch (e: IOException) {
            val elapsed = System.currentTimeMillis() - startedAt
            val reportedTokens = totalTokens.takeIf { it > 0 }
            onUsage?.invoke(selected, reportedTokens, false, "model_unavailable", startedAt, System.currentTimeMillis())
            RunTraceStore.callFinished(traceId, reportedTokens, elapsed, false, traceCode(e), attempts)
            throw e
        }
    }

    @Suppress("LongParameterList") // 运输调用参数与运行日志字段逐项对应。
    private fun executeCall(
        selected: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        limit: Int,
        onToken: ((String) -> Unit)?,
        traceId: Int = 0,
        attempt: Int = 1,
    ): CallOutcome {
        val key = endpoint.apiKey
        val chatUrl = ModelUrl.chatUrl(endpoint.baseUrl).toString()
        val body = OpenAiWire.requestBody(selected, messages, temperature, limit, onToken != null)
        val request = Request.Builder().url(chatUrl)
            .header("Accept", if (onToken == null) "application/json" else "text/event-stream")
            .apply { if (key.isNotBlank()) header("Authorization", "Bearer $key") }
            .apply { ProviderHeaders.apply(this, chatUrl, sessionId) }
            .post(body.toRequestBody("application/json; charset=utf-8".toMediaType())).build()
        val call = transport.newCall(request)
        val callId = callCounter.incrementAndGet()
        active[callId] = call
        lastTokenUsage = null
        val startedAt = System.currentTimeMillis()
        AppRuntimeLog.log(
            "remote_model_started",
            fields = mapOf(
                "model" to selected,
                "messages" to messages.size,
                "promptChars" to messages.sumOf { it.second.length },
                "stream" to (onToken != null),
                "maxTokens" to limit,
                "attempt" to attempt,
                "stage" to RunTraceStore.currentStage(),
            ),
        )
        try {
            call.execute().use { response ->
                if (!response.isSuccessful) OpenAiWire.bad("模型通道返回 HTTP ${response.code}")
                val result = readReply(response, onToken, traceId)
                lastTokenUsage = result.tokens
                val elapsed = System.currentTimeMillis() - startedAt
                // 推理模型把预算花在 reasoning 上：空正文 + 截断 ⇒ 放大预算重试一次（上限 32K）。
                val emptyTruncated = result.text.isBlank() && result.truncated
                val canRetry = onToken == null && limit < MAX_BUDGET
                val retry = emptyTruncated && canRetry
                if (retry) {
                    val next = (limit * 4).coerceAtMost(MAX_BUDGET)
                    AppRuntimeLog.log(
                        "remote_model_retry",
                        fields = mapOf(
                            "model" to selected,
                            "fromMaxTokens" to limit,
                            "toMaxTokens" to next,
                            "attempt" to attempt,
                            "tokens" to result.tokens,
                            "elapsedMs" to elapsed,
                            "reasoningChars" to result.reasoning.length,
                        ),
                    )
                } else {
                    AppRuntimeLog.log(
                        "remote_model_finished",
                        fields = mapOf(
                            "model" to selected,
                            "attempt" to attempt,
                            "tokens" to result.tokens,
                            "chars" to result.text.length,
                            "elapsedMs" to System.currentTimeMillis() - startedAt,
                        ),
                    )
                }
                return CallOutcome(result, retry)
            }
        } catch (e: LlmTransportException) {
            logFailure(selected, startedAt, call, e, attempt)
            throw e
        } catch (e: IOException) {
            throw transportFailure(e, call, selected, startedAt, attempt)
        } finally {
            active.remove(callId)
        }
    }

    private fun transportFailure(
        e: IOException,
        call: Call,
        selected: String,
        startedAt: Long,
        attempt: Int,
    ): LlmTransportException {
        val reason = when {
            e is InterruptedIOException ->
                "模型调用超时（超过 ${if (callTimeoutMs >= 60_000) "${callTimeoutMs / 60_000} 分钟" else "${callTimeoutMs} 毫秒"}未返回）"
            call.isCanceled() -> "调用已取消"
            else -> "模型连接失败（${e.javaClass.simpleName}）"
        }
        return LlmTransportException(reason).also { logFailure(selected, startedAt, call, it, attempt) }
    }

    private fun logFailure(
        selected: String,
        startedAt: Long,
        call: Call,
        error: LlmTransportException,
        attempt: Int,
    ) {
        AppRuntimeLog.log(
            "remote_model_failed",
            level = if (call.isCanceled()) "INFO" else "ERROR",
            fields = mapOf(
                "model" to selected,
                "attempt" to attempt,
                "stage" to RunTraceStore.currentStage(),
                "elapsedMs" to System.currentTimeMillis() - startedAt,
                "cancelled" to call.isCanceled(),
            ),
            error = error,
        )
    }

    private fun readReply(response: Response, onToken: ((String) -> Unit)?, traceId: Int): OpenAiReply {
        val body = response.body
        val onReasoning: ((String) -> Unit)? = if (traceId > 0) { delta -> RunTraceStore.callReasoning(traceId, delta) } else null
        if (onToken == null) {
            val result = OpenAiWire.reply(body.string())
            result.reasoning.takeIf { it.isNotEmpty() }?.let { onReasoning?.invoke(it) }
            return result
        }
        val contentType = response.header("Content-Type").orEmpty()
        if (!contentType.contains("application/json", ignoreCase = true)) return readStream(body.charStream(), onToken, onReasoning)
        val result = OpenAiWire.reply(body.string())
        result.reasoning.takeIf { it.isNotEmpty() }?.let { onReasoning?.invoke(it) }
        if (result.text.isNotEmpty()) onToken(result.text)
        return result
    }

    private fun readStream(reader: java.io.Reader?, onToken: (String) -> Unit, onReasoning: ((String) -> Unit)? = null): OpenAiReply {
        val input = reader ?: throw LlmTransportException("模型通道缺少事件流")
        val parser = SseParser()
        val stream = OpenAiStream(onToken, onReasoning)
        input.buffered().use { lines ->
            while (!stream.done) {
                val line = lines.readLine() ?: break
                parser.feed(line)?.let { stream.accept(it.data) }
            }
            if (!stream.done) parser.flush()?.let { stream.accept(it.data) }
        }
        return stream.result()
    }

    private fun traceCode(e: IOException): String = when {
        e is InterruptedIOException -> "TIMEOUT"
        e is LlmTransportException && e.message?.contains("取消") == true -> "CANCELLED"
        e is LlmTransportException && e.message?.contains("HTTP 401") == true -> "AUTH"
        e is LlmTransportException && e.message?.contains("HTTP 403") == true -> "AUTH"
        e is LlmTransportException && e.message?.contains("HTTP 429") == true -> "RATE_LIMIT"
        e is LlmTransportException && Regex("HTTP 5[0-9][0-9]").containsMatchIn(e.message.orEmpty()) -> "SERVER"
        else -> "NETWORK"
    }

    companion object {
        /** 单次远端调用硬上限：挂起连接从"无限等待"变成"限定时间内诚实失败"，可续跑。 */
        const val DEFAULT_CALL_TIMEOUT_MS = 15 * 60 * 1000
        private const val MAX_BUDGET = 32768

        /** 推理模型的已知起步预算；未知模型通过一次 retry 学习并记忆，避免后续每个分块重复撞 4K/16K。 */
        private val REASONING_MODEL_HINTS =
            Regex("(?i)(reasoning|thinking|savant|hy4|qwq|deepseek-r1|(^|[/:._-])o[134]($|[/:._-]))")
        private val learnedBudgets = ConcurrentHashMap<String, Int>()

        internal fun budgetHintFor(model: String): Int =
            if (REASONING_MODEL_HINTS.containsMatchIn(model)) MAX_BUDGET else 0

        internal fun learnedBudgetFor(model: String): Int = learnedBudgets[model] ?: 0

        private fun rememberBudget(model: String, budget: Int) {
            if (budget > learnedBudgetFor(model)) learnedBudgets[model] = budget
        }

        internal fun resetBudgetLearningForTest() = learnedBudgets.clear()

        internal fun requestBody(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): String =
            OpenAiWire.requestBody(model, messages, temperature, maxTokens, false)

        internal fun parseChatResult(text: String): ChatResult = OpenAiWire.reply(text).let {
            ChatResult(it.text, it.tokens ?: 0, it.truncated)
        }
    }
}
