package zcx.datainsight.cap.amoo

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.graphics.Path
import android.graphics.Rect
import android.util.Log
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import zcx.datainsight.platform.amoo.AmooUiNode

/**
 * AMOO 屏幕驱动（D3-D-063 ⑤ 的执行半）：打开对话、读控件树、点按、写文本。
 *
 * 与只读的 `ScreenDigestService` 分开：那一支只读前台/草稿/遮罩（兜底检测），这一支
 * 才做**动作**，且只在 AMOO 实验功能开关开着、用户显式选 AMOO 通道并点下分析时被调用。
 * 动作面与 Plutrol 的 `uia.dump/tap/text/paste` 同形（其笔记见 amoo-channel-notes.md §2）。
 */
class AmooAccessService : AccessibilityService() {

    override fun onServiceConnected() {
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

    override fun onInterrupt() = Unit

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    /** 一次控件树快照。 */
    data class Dump(val pkg: String, val nodes: List<AmooUiNode>)

    /** 读一次控件树；[targetPkg] 非空时优先读该应用的窗口（遮罩在上也读得到它自己的树）。 */
    fun dump(targetPkg: String?, limit: Int = 120): Dump {
        val roots = (windows ?: emptyList()).mapNotNull { w -> w.root?.let { it to w } }
        val chosen = if (targetPkg.isNullOrEmpty()) {
            roots.firstOrNull()
        } else {
            roots.firstOrNull { (r, _) -> r.packageName?.toString() == targetPkg } ?: roots.firstOrNull()
        } ?: return Dump("", emptyList())
        val root = chosen.first
        val out = ArrayList<AmooUiNode>()
        collect(root, out, limit)
        return Dump(root.packageName?.toString() ?: "", out)
    }

    private fun collect(n: AccessibilityNodeInfo, out: MutableList<AmooUiNode>, limit: Int) {
        if (out.size >= limit) return
        val rect = Rect()
        n.getBoundsInScreen(rect)
        val text = n.text?.toString().orEmpty()
        val desc = n.contentDescription?.toString().orEmpty()
        val isEdit = n.isEditable || n.className?.toString().orEmpty().contains("EditText")
        val hasLabel = text.isNotEmpty() || desc.isNotEmpty()
        val interactive = n.isClickable || isEdit
        if (hasLabel || interactive) {
            out.add(AmooUiNode(text, desc, n.isClickable, isEdit, intArrayOf(rect.left, rect.top, rect.right, rect.bottom)))
        }
        for (i in 0 until n.childCount) {
            n.getChild(i)?.let { collect(it, out, limit) }
        }
    }

    /** 点一下（短按手势）。 */
    fun tap(x: Int, y: Int): Boolean {
        val path = Path().apply { moveTo(x.toFloat(), y.toFloat()) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 60))
            .build()
        return dispatchGesture(gesture, null, null)
    }

    /** 对当前焦点输入框设置文本（ACTION_SET_TEXT）。 */
    fun setText(value: String): Boolean {
        val target = findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            ?: rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            ?: return false
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value) }
        return target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    /**
     * SET_TEXT 不生效时的粘贴兜底（只读输入法场景）。
     * 提示词只在本调用内临时写入剪贴板：Android 13+ 标记为敏感内容隐藏预览，
     * 无论粘贴是否成功都在 finally 清空；服务从不读取剪贴板正文。
     */
    fun paste(value: String): Boolean {
        val cm = getSystemService(ClipboardManager::class.java) ?: return false
        val target = findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        val clip = ClipData.newPlainText("datainsight", value)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            clip.description.extras = PersistableBundle().apply {
                putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
            }
        }
        cm.setPrimaryClip(clip)
        return try {
            target.performAction(AccessibilityNodeInfo.ACTION_PASTE)
        } finally {
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    cm.clearPrimaryClip()
                } else {
                    cm.setPrimaryClip(ClipData.newPlainText("datainsight", ""))
                }
            }
        }
    }

    /** 当前活动窗口包名（读不到给 null，不猜）。 */
    fun foregroundPkg(): String? = rootInActiveWindow?.packageName?.toString()

    /** 当前焦点输入框里的文本；没有输入框给空串，读不到给 null。 */
    fun editDraft(): String? {
        val root = rootInActiveWindow ?: return null
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 200) {
            val n = queue.removeFirst()
            visited++
            if (n.isEditable) return n.text?.toString().orEmpty()
            for (i in 0 until n.childCount) n.getChild(i)?.let { queue.add(it) }
        }
        return ""
    }

    /** 屏上有没有别的应用画的无障碍遮罩（本服务不画遮罩，所以任何一层都算外来的）。 */
    fun foreignOverlay(): Boolean? = try {
        (windows ?: emptyList()).any { it.type == android.view.accessibility.AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY }
    } catch (e: Exception) {
        Log.w("DataInsight", "AMOO foreignOverlay 读不到", e)
        null
    }

    companion object {
        @Volatile
        var instance: AmooAccessService? = null
            private set
    }
}
