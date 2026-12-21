package zcx.datainsight.platform.agent

import zcx.datainsight.platform.studio.StudioPrompt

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
    val blocks = messages.map { StudioPrompt.flatten(listOf(it)) }.filter { it.isNotEmpty() }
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
