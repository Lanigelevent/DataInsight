package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import java.util.UUID
import zcx.datainsight.BuildConfig
import zcx.datainsight.platform.amoo.AmooError
import zcx.datainsight.platform.amoo.AmooFallback
import zcx.datainsight.platform.amoo.AmooLease
import zcx.datainsight.platform.amoo.AmooLeaseState
import zcx.datainsight.platform.amoo.AmooUiTree
import zcx.datainsight.platform.amoo.FallbackSignals
import zcx.datainsight.platform.amoo.FallbackVerdict
import zcx.datainsight.platform.amoo.Lease
import zcx.datainsight.platform.amoo.LeaseDecision

/** 一次屏幕驱动的结果：答案正文（已按标记清洗）与是否因超时截断。 */
data class AmooDriveOutcome(val answer: String, val truncated: Boolean)

/**
 * AMOO 屏幕通道的宿主端口（D3-D-063 ⑤）：对端租约、兜底信号与一轮 UI 驱动。
 * 纯层只定义契约；Android 实现在 `cap/amoo`，本包保持零 Android（JVM 可测）。
 */
interface AmooScreenPort {
    /** 对端 provider 的租约；null = 读不到（不许当成空闲）。 */
    fun peerLease(): Lease?

    /** 兜底三信号；读不到交 null（调用方按 Unknown 拒跑）。 */
    fun fallbackSignals(): FallbackSignals?

    /** 执行一轮：打开 AMOO → 新对话 → 写入（含标记）→ 发送 → 等答案。可抛 `LlmTransportException`。 */
    fun drive(promptWithMarker: String, marker: String): AmooDriveOutcome
}

/**
 * AMOO 屏幕通道的模型端口（D3-D-063 ⑤）：跨项目互斥 + 兜底 + 一轮问答。
 *
 * 三条纪律：
 * ① 旗标关着就**大声失败**（不是"模型坏了"）——这一档本来就不该打；
 * ② 先写本机租约、查 Plutrol 的 provider；对方先到 ⇒ 让行；对方读不到 ⇒ 兜底三条
 *    任一命中或读不到 ⇒ 拒跑，绝不抢；
 * ③ 答案只从"本轮标记之后、输入框之前"取；超时但有正文时如实标 truncated。
 */
class AmooScreenLlmClient(
    private val port: AmooScreenPort,
    private val flagEnabled: Boolean = BuildConfig.AMOO_BRIDGE_ENABLED,
    /** 两本账的盘上那一本：只在实际 drive 成功/失败时各报一行；让行/拒跑不报（没发起调用）。 */
    private val onUsage: (model: String, tokens: Int, ok: Boolean, code: String?, start: Long, end: Long) -> Unit =
        { _, _, _, _, _, _ -> },
) : LlmClient {

    override fun chat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
    ): ChatResult {
        if (!flagEnabled) {
            fail("AMOO 实验功能开关未启用（-PamooBridge=true 重出包才启用）")
        }
        val prompt = messages.lastOrNull { it.first == "user" }?.second
            ?: messages.joinToString("\n") { it.second }
        if (prompt.length > ModelChannels.AMOO_TOTAL_CHARS) {
            fail(AmooError.PROMPT_TOO_LONG.brief)
        }
        val now = System.currentTimeMillis()
        val lease = AmooLeaseState.acquire(now)
        try {
            when (val decision = AmooLease.decide(lease, port.peerLease(), now)) {
                is LeaseDecision.Yield -> fail("${AmooError.DEVICE_BUSY.brief}（Plutrol 持有租约：${decision.peer}）")
                LeaseDecision.Unknown -> when (val fallback = AmooFallback.evaluate(port.fallbackSignals())) {
                    is FallbackVerdict.Clear -> Unit
                    is FallbackVerdict.Blocked -> fail("${fallback.error.brief}（${fallback.detail}）")
                    FallbackVerdict.Unknown -> fail(AmooError.LEASE_UNKNOWN.brief)
                }
                LeaseDecision.Mine -> Unit
            }
            val marker = "DATINSIGHT:" + UUID.randomUUID().toString().replace("-", "").take(8)
            val body = AmooUiTree.defuse(prompt).trimEnd() + "\n\n" + marker
            val started = System.currentTimeMillis()
            val outcome = try {
                port.drive(body, marker)
            } catch (e: Exception) {
                onUsage("amoo", 0, false, e.message?.take(32), started, System.currentTimeMillis())
                throw e
            }
            onUsage("amoo", estimate(outcome.answer), true, null, started, System.currentTimeMillis())
            return ChatResult(
                text = outcome.answer,
                totalTokens = estimate(outcome.answer),
                truncated = outcome.truncated,
                model = "amoo",
            )
        } finally {
            AmooLeaseState.release()
        }
    }

    override fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult = chat(model, messages, temperature, maxTokens).also { result ->
        if (onToken != null && result.text.isNotEmpty()) onToken(result.text)
    }

    private fun estimate(text: String): Int = (text.length / 2).coerceAtLeast(1)

    /** 统一失败口：每条失败都带 `AmooError` 的措辞（同一件事只有一处说法）。 */
    private fun fail(message: String): Nothing = throw LlmTransportException(message)
}
