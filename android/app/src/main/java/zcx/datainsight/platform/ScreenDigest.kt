package zcx.datainsight.platform

/** 无障碍节点的一格：文本、角色与（可选）边界；只读，不触发任何系统调用。 */
data class ScreenNode(val text: String, val role: String = "", val bounds: String = "")

/**
 * 屏幕摘要（DC-4 的纯层形状）：把一屏可见文本压成一段短句，供审批队列/诊断说明"当时看到什么"。
 *
 * 只做确定性去重与截断；真正取节点由无障碍服务在设备侧完成（归 4.4），这一层不碰 Android。
 */
object ScreenDigest {
    const val MAX_NODES = 24
    const val MAX_CHARS = 300

    fun digest(nodes: List<ScreenNode>, maxChars: Int = MAX_CHARS): String =
        nodes.asSequence()
            .map { it.text.trim() }
            .filter { it.isNotBlank() }
            .distinct()
            .take(MAX_NODES)
            .joinToString(" ｜ ")
            .take(maxChars)
}
