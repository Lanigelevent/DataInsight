package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient

/**
 * 云客户端前的出站内容脱敏层：先脱敏再委托，**不改变**通道选择、重试与取消语义。
 *
 * 为什么包在客户端而不是在构造 brief 的上游：同一个客户端既收报告请求也收追问请求，
 * 若只在一处拼 brief 时脱敏，另一条路会漏；包在唯一发请求的入口处，两条路共用一把尺子。
 * 命中数交给调用方（报告抬头显示），原文不写日志、不落盘。
 */
class RedactingLlmClient(
    private val inner: LlmClient,
    private val customTerms: List<String> = emptyList(),
    private val onRedacted: (RedactionSummary) -> Unit = {},
) : LlmClient, CancellableLlmClient {

    @Volatile
    var lastSummary: RedactionSummary = RedactionSummary(0, emptyMap())
        private set

    override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult =
        send(messages) { inner.chat(model, it, temperature, maxTokens) }

    override fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult = send(messages) { inner.streamChat(model, it, temperature, maxTokens, onToken) }

    override fun cancelActive() {
        (inner as? CancellableLlmClient)?.cancelActive()
    }

    private fun send(messages: List<Pair<String, String>>, call: (List<Pair<String, String>>) -> ChatResult): ChatResult {
        val (redacted, summary) = EgressRedaction.redactMessages(messages, customTerms)
        lastSummary = summary
        if (summary.hits > 0) onRedacted(summary)
        return call(redacted)
    }
}
