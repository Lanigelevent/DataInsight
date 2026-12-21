package zcx.datainsight.platform.agent

import com.stragent.core.ai.GenerationCancelled
import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import java.io.File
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

    private fun invoke(
        messages: List<Pair<String, String>>,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult {
        val prompt = budgetedLocalPrompt(messages, MAX_PROMPT_CHARS)
        val requestedMax = maxTokens.coerceIn(1, MAX_NEW_TOKENS)
        val startedAt = System.currentTimeMillis()
        AppRuntimeLog.log(
            "local_model_started",
            fields = mapOf("modelId" to modelId, "promptChars" to prompt.length, "maxTokens" to requestedMax),
        )
        val result = runCatching {
            runtime.generate(modelDir, prompt, requestedMax, onToken)
        }.getOrElse { error ->
            val code = if (error is GenerationCancelled) "local_cancelled" else "local_error"
            AppRuntimeLog.log(
                "local_model_failed",
                level = if (error is GenerationCancelled) "INFO" else "ERROR",
                fields = mapOf(
                    "modelId" to modelId,
                    "promptChars" to prompt.length,
                    "maxTokens" to requestedMax,
                    "elapsedMs" to System.currentTimeMillis() - startedAt,
                    "code" to code,
                ),
                error = error,
            )
            /* 失败也落账（ok=false + code），把读不到的首 token/token 数留空，不折成零。 */
            onUsage?.invoke(modelId, null, false, code, startedAt, System.currentTimeMillis(), null)
            throw when (error) {
                is GenerationCancelled -> error
                is LlmTransportException -> error
                else -> LlmTransportException("本机模型生成失败：${error.message ?: error.javaClass.simpleName}", error)
            }
        }
        val finishedAt = System.currentTimeMillis()
        val readings = result.readings
        if (result.cancelled) {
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
        AppRuntimeLog.log(
            "local_model_finished",
            fields = mapOf(
                "modelId" to modelId,
                "promptChars" to prompt.length,
                "tokens" to readings.tokens,
                "ttftMs" to readings.ttftMs,
                "prefillMs" to readings.prefillMs,
                "decodeMs" to readings.decodeMs,
                "elapsedMs" to finishedAt - startedAt,
            ),
        )
        onUsage?.invoke(modelId, readings.tokens, true, null, startedAt, finishedAt, readings.ttftMs)
        return ChatResult(
            result.text,
            readings.tokens,
            truncated = readings.tokens >= requestedMax,
            model = modelId,
        )
    }

    internal companion object {
        /* 1.7B 端侧切片：整份 classic 提示词在真机 prefill 过慢，先截断到 8k 字符。
         * 新词上限 256→768（2026-12-04 真机 ed1517dc 读数）：256 让上游章节/归并调用（目标
         * ≥450 字）必然 truncated ⇒ chatStep 追加「从断点处继续写」续写提示 ⇒ 1.7B 把指令
         * 复述进正文（思维泄漏）。768 覆盖短材料章节与归并目标（≈400-500 汉字），截断不再
         * 普遍触发；仍截断的长材料由上游门禁如实标「未过（保留原稿）」兜底。
         *
         * 读数口径（5.3 更正）：应用内 decode 90% 的时间带着数千 token 的 KV 在跑，而
         * `llm_bench -n/tg` 是「kv≈0 的理想值」（MNN 文档原话：通常明显偏高），两者不可比。
         * 基准一律取应用自己的 `prefill_ms` / `decode_ms`（JNI 回填，等价 llm_bench 的 `-pg`）。 */
        const val MAX_PROMPT_CHARS = 8000
        const val MAX_NEW_TOKENS = 768
    }
}
