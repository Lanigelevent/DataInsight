package zcx.datainsight.cap.device

import android.content.ClipboardManager
import android.content.Context
import android.util.Log
import zcx.datainsight.platform.DeviceCap

/**
 * 标准通道执行半（D-061 DC-1）：只做薄 IO，决策在纯层 [DeviceCap]。
 * 剪贴板**只用户点按/聚焦读**（focused 由 UI 传入），Android 10+ 后台读被系统拒时回 NO_PERMISSION，不偷读。
 */
object StandardChannel {

    fun readClipboard(context: Context, focused: Boolean): DeviceCap.Receipt {
        if (!focused) return DeviceCap.Receipt.Gap(DeviceCap.Cause.NO_PERMISSION)
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            ?: return DeviceCap.Receipt.Gap(DeviceCap.Cause.NO_PERMISSION)
        return try {
            val clip = cm.primaryClip
            if (clip == null || clip.itemCount == 0) DeviceCap.Receipt.Empty
            else DeviceCap.Receipt.Value(clip.getItemAt(0).coerceToText(context).toString())
        } catch (e: SecurityException) {
            Log.w("DataInsight", "clipboard read denied", e)
            DeviceCap.Receipt.Gap(DeviceCap.Cause.NO_PERMISSION)
        }
    }
}
