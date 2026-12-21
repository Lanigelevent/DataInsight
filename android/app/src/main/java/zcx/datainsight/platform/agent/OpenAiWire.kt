package zcx.datainsight.platform.agent

import org.json.JSONArray
import org.json.JSONObject

/** 原始文本与可选用量；null 表示服务商没有交用量，不表示零消耗。 */
internal data class OpenAiReply(
    val text: String,
    val tokens: Int?,
    val truncated: Boolean,
    /** provider 返回的 reasoning/reasoning_content；没有返回就是空串，不伪造。 */
    val reasoning: String = "",
)

/** JSON 协议形状依据本仓 real-model.js 的已观察回执；服务端错误正文不作为异常文案。 */
internal object OpenAiWire {
    fun requestBody(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        stream: Boolean,
    ): String {
        require(model.isNotBlank() && maxTokens > 0 && temperature.isFinite()) { "模型参数无效" }
        val list = JSONArray()
        for ((role, content) in messages) list.put(JSONObject().put("role", role).put("content", content))
        val root = JSONObject().put("model", model).put("messages", list).put("temperature", temperature)
            .put("max_tokens", maxTokens).put("stream", stream)
        return root.toString()
    }

    fun reply(text: String): OpenAiReply {
        val root = json(text)
        val choice = root.optJSONArray("choices")?.optJSONObject(0) ?: bad("模型通道回执缺 choices")
        val finish = choice.optString("finish_reason")
        // 推理模型可能把预算全花在 reasoning_content 上：length + content=null 视为"空且截断"，
        // 交给客户端放大预算重试，而不是当成协议坏回执。
        val message = choice.optJSONObject("message")
        val content = contentText(message?.opt("content"))
            ?: if (finish == "length") "" else bad("模型通道回执缺 message.content")
        return OpenAiReply(content, tokenUsage(root), finish == "length", reasoningText(message))
    }

    private fun reasoningText(message: JSONObject?): String {
        if (message == null) return ""
        val value = message.opt("reasoning_content") ?: message.opt("reasoning") ?: return ""
        return contentText(value) ?: if (value is JSONObject) contentText(value.opt("content")).orEmpty() else ""
    }

    /** 连接测试只问端点/认证/协议是否已通，不要求 max_tokens=1 一定产出正文。 */
    fun hasReplyShape(text: String): Boolean = runCatching {
        val root = json(text)
        !root.has("error") && root.optJSONArray("choices")?.optJSONObject(0) != null
    }.getOrDefault(false)

    private fun contentText(value: Any?): String? = when (value) {
        is String -> value
        is JSONArray -> textOfParts(value)
        else -> null
    }

    private fun textOfParts(parts: JSONArray): String? {
        if (parts.length() == 0) return ""
        val texts = (0 until parts.length()).mapNotNull { index ->
            val part = parts.optJSONObject(index) ?: return@mapNotNull null
            part.opt("text") as? String
        }
        return if (texts.isEmpty()) null else texts.joinToString("")
    }

    fun json(text: String): JSONObject = try {
        JSONObject(text)
    } catch (e: org.json.JSONException) {
        // JSONException 可带整段响应；不串到异常 cause 中。
        bad("模型通道回执不是合法 JSON（${e.javaClass.simpleName}）")
    }

    fun tokenUsage(root: JSONObject): Int? {
        val value = root.optJSONObject("usage")?.opt("total_tokens") as? Number ?: return null
        val number = value.toDouble()
        if (!number.isFinite() || number < 0) return null
        if (number > Int.MAX_VALUE || number % 1.0 != 0.0) return null
        return number.toInt()
    }

    fun bad(message: String): Nothing = throw LlmTransportException(message)
}

/** 增量只拼接、不 trim；传回的正文与 onToken 逐字一致。没有结束帧时只能交未完成结果。 */
internal class OpenAiStream(
    private val onToken: (String) -> Unit,
    private val onReasoning: ((String) -> Unit)? = null,
) {
    private val text = StringBuilder()
    private val reasoning = StringBuilder()
    private var tokens: Int? = null
    private var sawChoice = false
    private var finishReason: String? = null
    var done: Boolean = false
        private set

    fun accept(data: String) {
        if (data == "[DONE]") {
            done = true
            return
        }
        val root = OpenAiWire.json(data)
        if (root.has("error")) OpenAiWire.bad("模型通道事件流返回错误")
        OpenAiWire.tokenUsage(root)?.let { tokens = it }
        val choices = root.optJSONArray("choices") ?: OpenAiWire.bad("模型通道事件缺 choices")
        if (choices.length() == 0 && root.has("usage")) return
        val choice = choices.optJSONObject(0) ?: OpenAiWire.bad("模型通道事件 choices 为空")
        sawChoice = true
        val finish = choice.opt("finish_reason") as? String
        if (finish != null) finishReason = finish
        val delta = choice.optJSONObject("delta")
        val reasoningDelta = reasoningText(delta)
        if (reasoningDelta.isNotEmpty()) {
            reasoning.append(reasoningDelta)
            onReasoning?.invoke(reasoningDelta)
        }
        val content = delta?.opt("content") as? String ?: return
        text.append(content)
        onToken(content)
    }

    fun result(): OpenAiReply {
        if (!sawChoice) OpenAiWire.bad("模型通道事件流没有回复")
        return OpenAiReply(text.toString(), tokens, !done || finishReason == "length", reasoning.toString())
    }

    private fun reasoningText(delta: JSONObject?): String {
        if (delta == null) return ""
        val value = delta.opt("reasoning_content") ?: delta.opt("reasoning") ?: return ""
        return when (value) {
            is String -> value
            is JSONArray -> (0 until value.length()).joinToString("") { index ->
                (value.optJSONObject(index)?.opt("text") as? String) ?: ""
            }
            is JSONObject -> (value.opt("content") as? String) ?: ""
            else -> ""
        }
    }
}
