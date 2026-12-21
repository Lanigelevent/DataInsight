package zcx.datainsight.platform.amoo

/**
 * AMOO 侧栏的纯规则（D3-D-063 ⑤）：找「新聊天」标签、认侧栏是否展开、认侧栏触发按钮。
 *
 * 厂商没给这些控件无障碍标签，只能按文案与几何位置认。规则单独放一处，才能对着真机快照单测。
 * 移植自 Plutrol `platform/AmooChatScope.kt` 的 `AmooChatUi`（同源笔记见 amoo-channel-notes.md §2）。
 */
object AmooChatUi {
    const val NEW_CHAT_LABEL = "新聊天"
    const val HISTORY_LABEL = "历史会话"

    fun findLabelNode(nodes: List<AmooUiNode>, label: String): AmooUiNode? {
        val want = label.trim()
        return nodes.firstOrNull { it.text.trim() == want }
    }

    fun drawerOpen(nodes: List<AmooUiNode>): Boolean =
        findLabelNode(nodes, NEW_CHAT_LABEL) != null || findLabelNode(nodes, HISTORY_LABEL) != null

    /** 左上角那个没有无障碍标签的小方块。 */
    fun pickDrawerTrigger(nodes: List<AmooUiNode>): AmooUiNode? =
        nodes.filter { isDrawerTrigger(it) }
            .sortedWith(compareBy({ it.b[1] }, { it.b[0] }))
            .firstOrNull()

    private fun isDrawerTrigger(n: AmooUiNode): Boolean {
        if (!n.click || n.edit) return false
        if (n.text.isNotEmpty() || n.desc.isNotEmpty()) return false
        val w = n.b[2] - n.b[0]
        val h = n.b[3] - n.b[1]
        if (n.b[0] < 0 || n.b[1] < 60 || n.b[1] > 420) return false
        if (n.b[0] > 340 || n.b[2] > 420) return false
        if (w < 60 || w > 280) return false
        if (h < 60 || h > 280) return false
        return w * h in 4_000..70_000
    }
}
