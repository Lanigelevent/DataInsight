package zcx.datainsight.platform.agent

import com.stragent.core.ai.GenerationCancelled
import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import zcx.datainsight.platform.AppRuntimeLog

/**
 * 端侧本机模型客户端（5.2）：消息摊平成提示词后交 MNN LLM 生成。
 * 模型未就绪时不应构造本客户端（ModelChannels 会先拦截并点名原因）。
 *
 * 句柄走进程级常驻的 [residentLocalLlm]：分析、追问、重跑共用同一份权重；
 * 首 token 等读数由 JNI 回填，随用量回调落账。
 *
 * 5.3：流式不再是"跑完再整段交出去"——原生侧每切出一段完整 UTF-8 就回调一次，
 * 这里原样转给 `onToken`。整段仍是权威（ChatResult.text），增量只用于展示。
 */
@Suppress("TooManyFunctions")
internal class LocalLlmClient(
    private val modelDir: File,
    private val modelId: String = "qwen3-1.7b",
    private val runtime: ResidentLocalLlm = residentLocalLlm,
    private val onUsage: ((String, Int?, Boolean, String?, Long, Long, Long?) -> Unit)? = null,
) : LlmClient, CancellableLlmClient {
    override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult =
        invoke(messages, maxTokens, null)

    override fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult = invoke(messages, maxTokens, onToken)

    /** 停止在途本机生成：MNN 在 token 边界观察原子取消位，句柄与权重继续复用。 */
    override fun cancelActive() = runtime.cancelActive()

    /* Token 级前缀缓存（2026-12-24）：记住最近若干 prompt，新 prompt 与其中任一的最长公共前缀
     * 对齐到行边界后 ≥ 阈值才走前缀复用（章节共享 system / gateBrief；非相邻也能命中）。
     * 切分与对齐在原生侧按 chat 模板后的 token 做；这里只负责「找最长的公共前缀 + 稳定边界 + 缓存名」。 */
    private val recentPrompts = ArrayDeque<String>()
    private val recentLock = Any()

    private fun longestSharedPrefix(prompt: String): Int {
        synchronized(recentLock) {
            var best = 0
            for (prev in recentPrompts) {
                val n = minOf(prev.length, prompt.length)
                var i = 0
                while (i < n && prev[i] == prompt[i]) i++
                if (i > best) best = i
            }
            return best
        }
    }

    /** 公共前缀收到最后一个换行：调用间不因「同一行后半截偶然相同」切出各不相同的边界。 */
    private fun stablePrefixChars(prompt: String): Int {
        val common = longestSharedPrefix(prompt)
        if (common < PREFIX_CACHE_MIN_CHARS) return 0
        val cut = prompt.lastIndexOf('\n', common - 1) + 1
        return if (cut >= PREFIX_CACHE_MIN_CHARS) cut else 0
    }

    private fun rememberPrompt(prompt: String) {
        synchronized(recentLock) {
            recentPrompts.addLast(prompt)
            while (recentPrompts.size > PREFIX_HISTORY_SIZE) recentPrompts.removeFirst()
        }
    }

    /** 缓存名 = 前缀文本的哈希（同一前缀跨调用/跨进程同名；切分修正由原生侧追加 token 数后缀）。 */
    private fun prefixCacheName(prompt: String, prefixChars: Int): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(prompt.substring(0, prefixChars).toByteArray(Charsets.UTF_8))
        return "di-" + digest.joinToString("") { "%02x".format(it) }.take(20)
    }

    /** 命中 16K 安全上限 = 病态循环（正常输出最长实测 1,389 token，余量 >10×）：记 WARN；
     * 不把 truncated 报给 core——否则 chatStep 续写最多 3 轮、repairSection 再修，上限放大 4–5×。 */
    private fun logOutputCapped(tokens: Int) {
        AppRuntimeLog.log(
            "local_model_output_capped",
            level = "WARN",
            fields = mapOf("modelId" to modelId, "tokens" to tokens, "limit" to MAX_NEW_TOKENS),
        )
    }

    private fun invoke(
        messages: List<Pair<String, String>>,
        @Suppress("UNUSED_PARAMETER") maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult {
        /* 2026-12-24：prompt 全量送入（不截断）；输出不按调用方 maxTokens 限制（生成到 EOS 为止），
         * 只留 MAX_NEW_TOKENS=16K 安全上限挡病态循环（正常输出最长实测 1,389 token）。 */
        val prompt = budgetedLocalPrompt(messages, MAX_PROMPT_CHARS)
        val requestedMax = MAX_NEW_TOKENS
        val startedAt = System.currentTimeMillis()
        val mapWatcher = mapWatcherFor(messages)
        val earlyStop = AtomicBoolean(false)
        val nativeToken = mapTokenSink(mapWatcher, earlyStop, onToken)
        /* prefix cache（2026-12-24 token 级）：仅开 kvcache_mmap 才走；命中省前缀 prefill，缺失整段生成并写缓存。 */
        val prefixChars = if (runtime.prefixCacheEnabled) stablePrefixChars(prompt) else 0
        AppRuntimeLog.log(
            "local_model_started",
            fields = mapOf(
                "modelId" to modelId, "promptChars" to prompt.length,
                "maxTokens" to requestedMax, "prefixChars" to prefixChars,
            ),
        )
        val result = runCatching {
            generateWithPrefix(prompt, requestedMax, nativeToken, prefixChars)
        }.getOrElse { error ->
            throw logFailure(error, prompt.length, requestedMax, startedAt)
        }
        return finishInvoke(result, prompt, prefixChars, startedAt, mapWatcher, earlyStop)
    }

    /** 2026-12-28：本地 map 块在写出完整 JSON 后可能继续重写说明直到 16K 上限；只对 map 提示词收口。
     *  2027-01-01：本地简略精简 map（≤4 要点）用更紧的 1.2K 兜底，正常 JSON 仍由闭合结构提前收口。 */
    private fun mapWatcherFor(messages: List<Pair<String, String>>): MapJsonStopWatcher? {
        val system = messages.firstOrNull { it.first == "system" }?.second ?: messages.firstOrNull()?.second.orEmpty()
        if (!system.contains("从给定文本块中提取要点")) return null
        val compact = system.contains(MapJsonStopWatcher.COMPACT_MARKER)
        val maxChars = if (compact) MapJsonStopWatcher.COMPACT_MAX_CHARS else MapJsonStopWatcher.DEFAULT_MAX_CHARS
        return MapJsonStopWatcher(maxChars = maxChars)
    }

    private fun mapTokenSink(
        watcher: MapJsonStopWatcher?,
        earlyStop: AtomicBoolean,
        onToken: ((String) -> Unit)?,
    ): ((String) -> Unit)? {
        if (watcher == null) return onToken
        return { token ->
            if (!earlyStop.get()) {
                if (watcher.feed(token)) {
                    earlyStop.set(true)
                    runtime.cancelActive()
                } else {
                    onToken?.invoke(token)
                }
            }
        }
    }

    private fun generateWithPrefix(
        prompt: String,
        requestedMax: Int,
        nativeToken: ((String) -> Unit)?,
        prefixChars: Int,
    ): LocalGenResult =
        if (prefixChars > 0) {
            val spec = PrefixCacheSpec(prefixCacheName(prompt, prefixChars), prefixChars)
            runtime.generate(modelDir, prompt, requestedMax, nativeToken, spec)
        } else {
            runtime.generate(modelDir, prompt, requestedMax, nativeToken)
        }

    private fun logFailure(error: Throwable, promptChars: Int, requestedMax: Int, startedAt: Long): Throwable {
        val code = if (error is GenerationCancelled) "local_cancelled" else "local_error"
        AppRuntimeLog.log(
            "local_model_failed",
            level = if (error is GenerationCancelled) "INFO" else "ERROR",
            fields = mapOf(
                "modelId" to modelId,
                "promptChars" to promptChars,
                "maxTokens" to requestedMax,
                "elapsedMs" to System.currentTimeMillis() - startedAt,
                "code" to code,
            ),
            error = error,
        )
        /* 失败也落账（ok=false + code），把读不到的首 token/token 数留空，不折成零。 */
        onUsage?.invoke(modelId, null, false, code, startedAt, System.currentTimeMillis(), null)
        return when (error) {
            is GenerationCancelled -> error
            is LlmTransportException -> error
            else -> LlmTransportException("本机模型生成失败：${error.message ?: error.javaClass.simpleName}", error)
        }
    }

    @Suppress("LongParameterList")
    private fun finishInvoke(
        result: LocalGenResult,
        prompt: String,
        prefixChars: Int,
        startedAt: Long,
        watcher: MapJsonStopWatcher?,
        earlyStop: AtomicBoolean,
    ): ChatResult {
        val finishedAt = System.currentTimeMillis()
        val readings = result.readings
        val earlyJson = if (earlyStop.get()) watcher?.output else null
        if (result.cancelled && earlyJson == null) {
            AppRuntimeLog.log(
                "local_model_cancelled",
                fields = mapOf(
                    "modelId" to modelId,
                    "promptChars" to prompt.length,
                    "tokens" to readings.tokens,
                    "elapsedMs" to finishedAt - startedAt,
                ),
            )
            onUsage?.invoke(modelId, readings.tokens, false, "local_cancelled", startedAt, finishedAt, readings.ttftMs)
            throw GenerationCancelled("本机模型生成已取消")
        }
        val earlyStopChars = if (earlyStop.get()) watcher?.output?.length else null
        logFinished(prompt.length, prefixChars, readings, startedAt, finishedAt, watcher?.stopReason, earlyStopChars)
        onUsage?.invoke(modelId, readings.tokens, true, null, startedAt, finishedAt, readings.ttftMs)
        rememberPrompt(prompt)
        return ChatResult(earlyJson ?: result.text, readings.tokens, truncated = false, model = modelId)
    }

    @Suppress("LongParameterList")
    private fun logFinished(
        promptChars: Int,
        prefixChars: Int,
        readings: LocalGenReadings,
        startedAt: Long,
        finishedAt: Long,
        earlyStopReason: String?,
        earlyStopChars: Int?,
    ) {
        val earlyStopped = earlyStopReason != null
        val capped = readings.tokens >= MAX_NEW_TOKENS && !earlyStopped
        val fields = buildMap {
            put("modelId", modelId)
            put("promptChars", promptChars)
            put("prefixChars", prefixChars)
            put("tokens", readings.tokens)
            put("ttftMs", readings.ttftMs)
            put("prefillMs", readings.prefillMs)
            put("decodeMs", readings.decodeMs)
            put("elapsedMs", finishedAt - startedAt)
            put("capped", capped)
            if (earlyStopReason != null) {
                put("earlyStop", "map_$earlyStopReason")
                if (earlyStopChars != null) put("earlyStopChars", earlyStopChars)
            }
        }
        AppRuntimeLog.log("local_model_finished", fields = fields)
        if (capped) logOutputCapped(readings.tokens)
    }

    internal companion object {
        /* 2026-12-24：prompt 仍全量送入（不截断）；输出仍按「生成到 EOS 为止」自由发挥（忽略调用方 maxTokens），
         * 只留 16K 安全上限挡病态循环——用户 2026-12-24 拍板（6× 重复正文曾致 ≥6–10 分钟不吐 EOS；
         * 正常输出最长实测 1,389 token，16K 余量 >10×；命中即记 local_model_output_capped 并硬停，不触发续写）。
         * 此前 8000 字符 / 2048 token 的上限已取消（模型自由发挥；EOS 为止）。
         *
         * 读数口径（5.3 更正）：应用内 decode 90% 的时间带着数千 token 的 KV 在跑，而
         * `llm_bench -n/tg` 是「kv≈0 的理想值」（MNN 文档原话：通常明显偏高），两者不可比。
         * 基准一律取应用自己的 `prefill_ms` / `decode_ms`（JNI 回填，等价 llm_bench 的 `-pg`）。 */
        const val MAX_PROMPT_CHARS = Int.MAX_VALUE
        const val MAX_NEW_TOKENS = 16384

        /** prefix cache 触发阈值（token 级，2026-12-24）：与最近 prompt 的最长公共前缀（收到行边界后）
         *  ≥ 该字符数才走前缀复用（章节共享 system / gateBrief）。 */
        const val PREFIX_CACHE_MIN_CHARS = 1500

        /** 参与最长公共前缀比较的最近 prompt 数：覆盖 概述 → 10 个内容要点 → 关键事实/结论 的间隔。 */
        const val PREFIX_HISTORY_SIZE = 24
    }
}
