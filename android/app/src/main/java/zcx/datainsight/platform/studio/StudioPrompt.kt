package zcx.datainsight.platform.studio

import java.security.MessageDigest

/**
 * Studio 回合的提示词摊平（批 T-STUDIO-LLM-PROTO-1）。
 *
 * 逐字照搬引擎 `stepx/lib/model-studio.js` 的 `defuseMarkers` / `contentToText` / `flatten` /
 * `projectKey`：同一段历史每次必须得到逐字相同的文本（增量续接靠前缀比对，抖动一个字就会把
 * 整段历史重发），项目指纹取「头部（system + 第一条 user）+ 模型」。
 */
object StudioPrompt {

    /** 把工具调用/结果标记"去势"：数据里出现标记也撑不破协议（不删内容，只换形）。 */
    fun defuseMarkers(text: String): String {
        val angle = Regex("<\\s*/?\\s*(fn[\\s_:-]*invoke|tool[\\s_:-]*calls?)[^>\\n]{0,16}>", RegexOption.IGNORE_CASE)
        val bracket = Regex("\\[\\s*(?:end[\\s_-]{1,2}\\s*|/?\\s*)?(fn[\\s_:-]*invoke|tool[\\s_:-]*calls?)\\s*\\]", RegexOption.IGNORE_CASE)
        return text
            .replace(angle) { m -> m.value.replace('<', '\u2039').replace('>', '\u203a') }
            .replace(bracket) { m -> m.value.replace('[', '\uff3b').replace(']', '\uff3d') }
    }

    /** 单条消息内容转纯文本（本通道只收纯文本；图片在入口已被替换为占位）。 */
    private fun contentToText(content: String): String = defuseMarkers(content)

    /**
     * 把对话确定性摊平：system/developer → `[system]`，user → `[user]`，assistant → `[assistant]`，
     * tool → `[tool]`，其余原样；空正文跳过；段间 `\n\n`。
     */
    fun flatten(messages: List<Pair<String, String>>): String {
        val out = mutableListOf<String>()
        for ((roleRaw, content) in messages) {
            val text = contentToText(content).trim()
            if (text.isEmpty()) continue
            val role = roleRaw.ifBlank { "unknown" }
            when (role) {
                "system", "developer" -> out += "[system]\n$text"
                "user" -> out += "[user]\n$text"
                "assistant" -> out += "[assistant]\n$text"
                "tool" -> out += "[tool]\n$text"
                else -> out += "[$role]\n$text"
            }
        }
        return out.joinToString("\n\n")
    }

    /** 会话指纹：头部（system + 第一条 user）+ 模型；头部变了就是另一段对话（新项目）。 */
    fun projectKey(flat: String, model: String): String {
        val blocks = flat.split("\n\n")
        val head = mutableListOf<String>()
        var sawUser = false
        for (block in blocks) {
            head += block
            if (block.startsWith("[user")) {
                sawUser = true
                break
            }
        }
        if (!sawUser) {
            head.clear()
            if (blocks.isNotEmpty()) head += blocks.first()
        }
        val digest = MessageDigest.getInstance("SHA-256")
            .digest((model.ifEmpty { "auto" } + "\u0000" + head.joinToString("\n\n")).toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}
