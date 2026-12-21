package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import java.util.concurrent.atomic.AtomicInteger

/**
 * T-MODEL-HEADER-SCOPE-2：进程内模型调用计数——与盘上台账（`ModelUsageLedger`）是**两本账**。
 *
 * 目的不是替代台账，而是给"本轮模型：N 次"那类读数一个**非同源复核面**：
 * 台账数的是"落了账的回调"，这里数的是"确实发起了的调用入口"，两者不等就是必须说出来的事实
 * （例如某通道还没接 usage 落账 ⇒ 台账恒 0 而计数不为 0）。
 *
 * 计数在 `chat` / `streamChat` 入口记一次（调用前记，失败也算发起过）；
 * 每轮入口（分析 / 追问 / 文本总结 / 自证）各自 `reset()`。
 */
object RunCallCounter {
    private val calls = AtomicInteger()

    fun reset() {
        calls.set(0)
    }

    fun hit() {
        calls.incrementAndGet()
    }

    fun count(): Int = calls.get()
}

/** 只计数、不改行为的包装：`chat`/`streamChat` 各记一次；取消能力透传给内层客户端。 */
class CountingLlmClient(private val inner: LlmClient) : LlmClient, CancellableLlmClient {

    override fun chat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
    ): ChatResult {
        RunCallCounter.hit()
        return inner.chat(model, messages, temperature, maxTokens)
    }

    override fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult {
        /* 内层若是默认实现（chat + 一次回调），这里只算入口这一次——内层自己的 chat 不经过本包装。 */
        RunCallCounter.hit()
        return inner.streamChat(model, messages, temperature, maxTokens, onToken)
    }

    override fun cancelActive() {
        (inner as? CancellableLlmClient)?.cancelActive()
    }
}
