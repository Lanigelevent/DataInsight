package zcx.datainsight.platform.agent

import zcx.datainsight.platform.studio.StudioPrompt

/**
 * brief 压缩（2026-12-23）：本地 prompt 的要点清单每条都带 `（quote：<原文引用>；段 N）`，
 * quote 最长 50 字 × 几十条是 brief 里最大的一块；模型只需要段号锚点做引用，把 quote 去掉
 * 压成 `（段 N）`——brief 约 −30~40%，同样 8K 预算能装下更多要点。
 * 只压发给模型的 prompt；core 门禁 brief 不动（数字校验仍对完整 brief）。
 *
 * 2026-12-24 追加：map 提示词里同一段 requirements 出现两次（`<output_requirements>` 块里一次、
 * `分析视角：` 行里又一次，正文逐字相同）——本地 prompt 把重复的那行收成指代（见 [dedupeAnalystView]）。
 */
internal fun compressLocalBrief(text: String): String {
    val withoutQuotes = if (text.indexOf("（quote：") < 0) text else compressQuotes(text)
    return capLocalMapOutput(dedupeAnalystView(withoutQuotes))
}

/**
 * 2026-12-24 第二刀（用户拍板 B，app 层不改 pin）：本地 map 提示词加输出条数上限。
 * 实测 12 次 map decode 645s / 10,257 token（均 855）→ 限 points≤8 / keyNumbers≤15 估算 −25~35% decode；
 * 只改发给本地模型的 prompt；core 解析与非本地模型不受影响。
 */
private fun capLocalMapOutput(text: String): String {
    if (!text.contains("从给定文本块中提取要点") || text.contains("本地精简纪律")) return text
    return text + "\n本地精简纪律：points 最多 8 条（只留含关键结论/数字/风险的要点，同义合并）；keyNumbers 最多 15 个（去重、只留关键值）。"
}

private fun compressQuotes(text: String): String {
    val out = StringBuilder(text.length)
    for (line in text.lineSequence()) {
        if (out.isNotEmpty()) out.append('\n')
        val start = line.indexOf("（quote：")
        val segAt = if (start >= 0) line.lastIndexOf("；段 ") else -1
        val close = if (segAt > start) line.lastIndexOf("）") else -1
        if (start >= 0 && segAt > start && close > segAt) {
            out.append(line, 0, start).append('（').append(line, segAt + 1, line.length)
        } else {
            out.append(line)
        }
    }
    return out.toString().replace("要点清单（quote 逐字摘自原文）：", "要点清单（含段号）：")
}

/**
 * map 提示词的 `分析视角：<正文>` 若在前面已原样出现过（requirements 同时在
 * `<output_requirements>` 块里），把那行收成指代——同一段几百字不再重复 prefill。
 * 没重复（自带独立 focus）或正文很短时原样保留，不改写内容。
 */
private fun dedupeAnalystView(text: String): String {
    val prefix = "分析视角："
    if (text.indexOf(prefix) < 0) return text
    val lines = text.split("\n")
    var offset = 0
    var changed = false
    val out = ArrayList<String>(lines.size)
    for (line in lines) {
        val at = line.indexOf(prefix)
        val payload = if (at >= 0) line.substring(at + prefix.length).trim() else ""
        val duplicated = payload.length >= 80 && text.indexOf(payload) in 0 until offset
        if (duplicated) {
            out.add(line.substring(0, at) + "分析视角：同上方 <output_requirements>")
            changed = true
        } else {
            out.add(line)
        }
        offset += line.length + 1
    }
    return if (changed) out.joinToString("\n") else text
}

/**
 * 5.2 本机提示词预算（2026-12-04 实测修复）。
 *
 * 旧写法是「整段摊平后 `take(8000)`」：classic 首轮实测 **system 9,006 + user 1,174 字符**，
 * 一刀切会先切掉 system 尾巴、再把整条 user 任务（数据与指令）一起丢掉——1.7B 实际只看到
 * 系统提示前缀，报告是在"看不见任务"的情况下生成的。
 *
 * 新口径：按消息**从新到旧**装箱。最新的 user 任务整段保留；剩余预算给更早的消息，
 * 更早的整条放不下时只留头部（system 契约头）；若最新一条自己就超预算，保留头尾并
 * 用 `…` 如实标记中间被截。
 */
internal fun budgetedLocalPrompt(messages: List<Pair<String, String>>, budget: Int = 8000): String {
    if (budget <= 0) return ""
    val blocks = messages.map { compressLocalBrief(StudioPrompt.flatten(listOf(it))) }.filter { it.isNotEmpty() }
    if (blocks.isEmpty()) return ""
    val flat = blocks.joinToString("\n\n")
    if (flat.length <= budget) return flat

    val kept = ArrayDeque<String>()
    var remaining = budget
    var index = blocks.lastIndex
    while (index >= 0 && remaining > 0) {
        val block = blocks[index]
        val cost = block.length + if (kept.isEmpty()) 0 else 2
        if (cost <= remaining) {
            kept.addFirst(block)
            remaining -= cost
            index -= 1
        } else {
            /* 已装箱的块之间还要加 2 字节分隔符；这里先扣掉，保证最终长度不越过预算。 */
            val room = remaining - if (kept.isEmpty()) 0 else 2
            val head = (room * 3) / 5
            val tail = room - head - 3
            val fitted = if (kept.isEmpty()) {
                block.take(head) + "…" + block.takeLast(tail.coerceAtLeast(0))
            } else if (room > 32) {
                block.take(room)
            } else {
                ""
            }
            if (fitted.isNotEmpty()) kept.addFirst(fitted)
            remaining = 0
        }
    }
    return kept.joinToString("\n\n")
}
