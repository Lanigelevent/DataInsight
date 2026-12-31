package zcx.datainsight.cap.device

import android.util.Log

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import zcx.datainsight.platform.amoo.AmooFallback
import zcx.datainsight.platform.amoo.FallbackSignals

/**
 * D-064 兜底检测的现读来源（组件名即 `ModelAccess.A11Y_COMPONENT` 指向的
 * `zcx.datainsight.cap.device.ScreenDigestService`）。**只读**：不点击、不注入、不写设置。
 *
 * 三个信号对应协议 §5：前台包名 / AMOO 输入框是否已有草稿 / 屏上有没有外来的无障碍遮罩。
 * 读不到的字段交 null，由 [AmooFallback] 判成 Unknown 并拒跑——"读不到"不等于"没有占用"。
 */
class ScreenDigestService : AccessibilityService() {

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

    /** 现读兜底信号；服务没连上时调用方拿不到实例（>= 交 null，按 Unknown 处理）。 */
    fun readSignals(): FallbackSignals {
        val root = rootInActiveWindow
        val foreground = root?.packageName?.toString()
        val draft = when {
            foreground == null -> null
            foreground == AmooFallback.AMOO_PKG -> amooDraftNonEmpty(root)
            else -> false
        }
        return FallbackSignals(foregroundPkg = foreground, amooDraftNonEmpty = draft, foreignOverlay = foreignOverlay())
    }

    private fun amooDraftNonEmpty(root: AccessibilityNodeInfo?): Boolean? {
        if (root == null) return null
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < MAX_NODES) {
            val node = queue.removeFirst()
            visited++
            if (node.className?.toString().orEmpty().contains("EditText") &&
                !node.text?.toString().isNullOrBlank()
            ) {
                return true
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return false
    }

    /** 本服务自己不画遮罩 ⇒ 屏上任何 TYPE_ACCESSIBILITY_OVERLAY 都属于别的应用。 */
    private fun foreignOverlay(): Boolean? = try {
        windows.orEmpty().any { it.type == AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY }
    } catch (e: Exception) {
        Log.w("DataInsight", "ScreenDigest foreignOverlay 读不到", e)
        null
    }

    companion object {
        private const val MAX_NODES = 200

        @Volatile
        var instance: ScreenDigestService? = null
            private set
    }
}
