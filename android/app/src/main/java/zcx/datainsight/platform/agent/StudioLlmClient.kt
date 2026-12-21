package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import zcx.datainsight.platform.studio.StudioChatException
import zcx.datainsight.platform.studio.StudioChatPort
import zcx.datainsight.platform.studio.StudioPrompt

/**
 * Step Studio 通道（T-STUDIO-LLM-PROTO-1）：走站点自己的 `/api/projects` + WS 回合，
 * 不再把 Studio 当 OpenAI 兼容端点（2026-12-02 真机轮：后者被站点 404 拒绝）。
 *
 * 登录态失效时**不调用**、如实抛错（不悄悄换通道，D3-D-062 纪律②）。
 * 本层只做「消息 → 提示词摊平」与「回合结果 → ChatResult」的映射；HTTP/WS 由 [StudioChatPort] 供给。
 */
class StudioLlmClient(
    private val endpoint: ModelEndpoint,
    private val chat: StudioChatPort,
    private val loggedIn: () -> Boolean,
    /** 用量落账（D5-T-425 写侧）：model / tokens（没报为 null）/ ok / code / 起止毫秒。 */
    private val onUsage: ((String, Int?, Boolean, String?, Long, Long) -> Unit)? = null,
) : LlmClient, CancellableLlmClient {

    override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult =
        invoke(model, messages, null)

    override fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult = invoke(model, messages, onToken)

    override fun cancelActive() = chat.cancelActive()

    private fun invoke(
        model: String,
        messages: List<Pair<String, String>>,
        onToken: ((String) -> Unit)?,
    ): ChatResult {
        guard()
        val selected = model.takeUnless { it.isBlank() || it == "default" } ?: endpoint.model
        val text = StudioPrompt.flatten(messages)
        val startedAt = System.currentTimeMillis()
        val result = try {
            chat.chatTurn(selected, text, onToken)
        } catch (e: StudioChatException) {
            onUsage?.invoke(selected, null, false, "model_unavailable", startedAt, System.currentTimeMillis())
            throw LlmTransportException(e.message ?: "Step Studio 回合失败", e)
        }
        onUsage?.invoke(selected, result.totalTokens.takeIf { it > 0 }, true, null, startedAt, System.currentTimeMillis())
        return ChatResult(result.text, result.totalTokens, truncated = false, model = selected)
    }

    private fun guard() {
        if (!loggedIn()) throw LlmTransportException("选了 Step Studio 但登录态已失效，不调用（不悄悄换通道）")
    }
}
