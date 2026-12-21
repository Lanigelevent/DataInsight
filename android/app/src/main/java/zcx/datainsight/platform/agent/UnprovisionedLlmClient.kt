package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient

/**
 * 确定性那一档的模型端口占位（批 CO-2 · 决策 S1；批 CW-2 交付接入面后语义收窄）。
 *
 * 为什么要有它，而不是随手塞一个 `OpenAiCompatLlmClient`：`ChannelPlan.Deterministic` 这一档
 * **本来就不该打模型**。给它一个真客户端反而危险：万一有人为了"看到模型输出"把 `readiness`
 * 硬编成 true，调用会真的发出去（拿着空 BaseUrl 失败），症状长得像"模型通道坏了"，
 * 而实际是"这一轮压根没有通道在用"——这正是归因污染。
 *
 * 所以这里**大声失败并说出真实成因**。文案不再写「配置面还没接上（缺 Key 输入面与就绪度生产者）」：
 * 那四格批 CW-2 就交付了（现读：设置页有 Key 输入面、`readinessOf` 汇合四个生产者），
 * 继续那么写就是把用户引去修一个早已修好的东西（2026-11-12 设备取证抓到的陈旧归因）。
 *
 * 它也不该被删：只要确定性档还在，就需要一个"谁把 readiness 硬编成 true 就当场说话"的端口。
 * 无模型时的追问**不走这里**——那一档由 [FactFollowup] 从事实账本取材作答。
 */
class UnprovisionedLlmClient : LlmClient {
    /**
     * 两个入口收在**同一个失败点**上：这样"不再大声失败"在源码里只有一处可改，
     * 判据也只钉一处——钉两个相同字面量的话，删掉其中一个还照样绿，那是恒绿马甲。
     */
    private fun die(): Nothing = throw LlmTransportException(MESSAGE)

    override fun chat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
    ): ChatResult = die()

    override fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult = chat(model, messages, temperature, maxTokens)

    companion object {
        const val MESSAGE = "这一轮没有模型通道在用（通道没选或没就绪），所以没有可打的模型端口；这不是模型坏了，也不是接入配置面没接上"
    }
}
