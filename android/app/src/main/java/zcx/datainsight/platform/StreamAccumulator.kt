package zcx.datainsight.platform

/**
 * 流式正文的累计器（D5-T-206，T-FLOW-1 的判据层）。
 *
 * 为什么单独成类：客户端要的两件事——"现在该画什么"与"这条流可不可信"——都是**纯状态机**，
 * 放在 ViewModel 里就只能上真机看。拆出来之后，"跳号 / 重复 / 重叠 / 缺 preview" 四种帧形态
 * 都能在 JVM 里逐条喂。
 *
 * 口径：
 *   · [text] 是**渲染用文本**：有 `preview` 就用它（引擎已经对累计原文修过：补闭合标记），
 *     没有 `preview` 才退到累计原文——那是"引擎没给修复版"，不是"原样是对的"；
 *   · `offset` 是原文下标。`offset == 已收长度` 才算接上；
 *   · 同一块重发（offset 落在已收文本里且内容逐字相同）**不算损伤**：网络重试不该被说成丢字；
 *   · 重叠但内容不同 / 跳号（offset 越过了没收到的部分）**必须留损伤标记**：
 *     这时屏幕上的字是缺的，但引擎最终交出的 result 仍然完整——界面对用户说清"以最终结果为准"。
 */
class StreamAccumulator {

    private val raw = StringBuilder()
    private var preview: String? = null
    private var damagedFlag = false

    /** 已收到的原文长度（帧的 offset 以它为准）。 */
    val received: Int
        get() = raw.length

    /** 这一条流出现过跳号或内容冲突（重复帧不算）。 */
    val damaged: Boolean
        get() = damagedFlag

    /** 现在该画的文本：preview 优先，缺了才用累计原文。 */
    val text: String
        get() = preview ?: raw.toString()

    /**
     * 收一帧。返回收完之后该画的文本（调用方直接写进界面状态）。
     *
     * @param content 原文切片（引擎保证拼接后逐字等于正文）
     * @param offset  这一片在全文里的下标
     * @param preview 引擎对**累计原文**做完修复后的可渲染文本；老引擎没有就是 null
     */
    fun onChunk(content: String, offset: Int, preview: String?): String {
        when {
            offset == raw.length -> raw.append(content)
            offset > raw.length -> {
                /* 跳号：中间那一段没收到。把这一段接上，但必须留痕——不许让屏幕上的
                 * 缺字看起来像引擎就这么写的。 */
                damagedFlag = true
                raw.append(content)
            }
            content.isEmpty() -> Unit
            isDuplicate(content, offset) -> Unit
            else -> {
                /* 落在已收文本里、内容还对不上：两帧讲的是不同的东西，不能靠"再拼一遍"
                 * 蒙混过去。保持原文不动，留损伤标记。 */
                damagedFlag = true
            }
        }
        if (preview != null) this.preview = preview
        return text
    }

    /** 这一段是否只是把已收到的内容原样又说了一遍（重试 / 幂等重发）。 */
    private fun isDuplicate(content: String, offset: Int): Boolean {
        if (offset + content.length > raw.length) return false
        return raw.regionMatches(offset, content, 0, content.length)
    }
}
