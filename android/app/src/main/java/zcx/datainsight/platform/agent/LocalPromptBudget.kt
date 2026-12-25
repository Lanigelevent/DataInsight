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
    return dedupeAnalystView(withoutQuotes)
}

/* 2026-12-24 晚回退第二刀 B（capLocalMapOutput：map system 追加「本地精简纪律：points≤8 / keyNumbers≤15」）：
 * 真机定因——1.2.9 DOCX 全链 1 次 map 穷举撞 16K 上限的触发点就是这句追加（同一提示词去掉该句 1,171 token 正常收尾，
 * 带该句 1,024 就退化成重复英文乱码）；且该句并未实际压住条数（去句输出 9 points / 18 keyNumbers）。
 * 证据 records/evidence/local-llm-map-runaway-2026-12-24/。 */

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

/* 2026-12-25 可选优化（用户决定全做）：map 提示词再压。
 * map 调用的 <output_requirements> 整块（报告写作口径 ~556 字符）对「从文本块提 JSON 要点」冗余，
 * 收成一句 JSON 约束；同时去掉 dedupe 留下的「分析视角：同上方 <output_requirements>」指代行。
 * 仅当存在 map 系统块（含「从给定文本块中提取要点」）时生效；普通章节/总览提示词原样不动。
 * 按 12-24 dump 实测 5363 → 约 4820 字符/次（~−540）。改动过 map 提示词，真机需复验是否诱发穷举。 */
private object MapPromptCompression {
    const val REQUIREMENTS = "<output_requirements>只输出约定 JSON；要点与数字必须来自原文，不编造。</output_requirements>"
    const val ANALYST_VIEW_POINTER = "\n分析视角：同上方 <output_requirements>"
    val REQUIREMENTS_BLOCK = Regex("<output_requirements>[\\s\\S]*?</output_requirements>")
}

private fun compressMapRequirements(blocks: List<String>): List<String> {
    if (blocks.none { it.contains("从给定文本块中提取要点") }) return blocks
    return blocks.map { block ->
        if (block.indexOf("<output_requirements>") < 0) block
        else MapPromptCompression.REQUIREMENTS_BLOCK.replace(block, MapPromptCompression.REQUIREMENTS)
            .replace(MapPromptCompression.ANALYST_VIEW_POINTER, "")
    }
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
    val compressed = messages.map { compressLocalBrief(StudioPrompt.flatten(listOf(it))) }.filter { it.isNotEmpty() }
    val blocks = compressMapRequirements(compressed)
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
