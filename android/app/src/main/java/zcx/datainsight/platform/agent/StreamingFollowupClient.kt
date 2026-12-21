package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import com.stragent.core.ports.ToolTurn
import com.stragent.core.ports.TurnMessage
import com.stragent.core.ports.ToolSpec

/**
 * 追问那一路的流式装饰器（批 CT-1-f 前置 · 关闭退役账最后一格 `followup-stream`）。
 *
 * 为什么需要它：core 的 `chatStep` **本来就**走 `client.streamChat(..., onToken = onToken)`，
 * 但追问那一路（`Followup.kt` 的 `askFollowupText` / `askFollowupClassic`）调 `chatStep` 时**没传 onToken**，
 * 于是增量无处可去。上游那句「onToken == null = 调用方明确不要流式，实现应直接走 chat」约束的是
 * *实现侧不许偷偷改请求形态*；这里**本机就是要求流式的那一方**（界面要逐字亮），
 * 所以由本机的客户端装饰器把回调补上，是调用方的选择，不是替上游改语义。
 *
 * 三条口径：
 *  1. **不吞上游回调**：上游若哪天自己传了 `onToken`，先调它再调 [sink]，两个消费方都拿得到；
 *  2. **只包追问那一路**：分析那一路已经有 `bodyListener` → `ChapterStream` → `agentStreamText`，
 *     再包一层会双写同一格（正文重复）；
 *  3. **返回值与取消语义零差异**：`chat` / `chatTools` / `supportsNativeTools` 原样委托，
 *     `cancelActive` 转给被包的那个客户端 ⇒ token 账与「停止」那一键的行为不变。
 *
 * 🔴 落地时以 `ChatResult.text` 为准：增量拼接与最终值若有差（上游允许 trim 只发生在最终值上），
 * 界面在落地那一刻清空流式正文、改显权威答案，不留"屏上一份、库里另一份"的假账。
 */
class StreamingFollowupClient(
    private val delegate: LlmClient,
    private val sink: (String) -> Unit,
) : LlmClient, CancellableLlmClient {

    override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult =
        delegate.chat(model, messages, temperature, maxTokens)

    override fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): ChatResult = delegate.streamChat(model, messages, temperature, maxTokens) { token ->
        // 先上游后本机：吞掉别人的回调就是让上游的增量消费方静默失效。
        onToken?.invoke(token)
        sink(token)
    }

    override fun supportsNativeTools(model: String): Boolean = delegate.supportsNativeTools(model)

    override fun chatTools(
        model: String,
        messages: List<TurnMessage>,
        temperature: Double,
        maxTokens: Int,
        tools: List<ToolSpec>,
        toolChoice: String,
        responseFormat: String?,
    ): ToolTurn = delegate.chatTools(model, messages, temperature, maxTokens, tools, toolChoice, responseFormat)

    override fun cancelActive() {
        (delegate as? CancellableLlmClient)?.cancelActive()
    }
}
