package zcx.datainsight.cap.device

import android.content.Context
import android.content.pm.PackageManager
import android.provider.Settings
import android.util.Log
import zcx.datainsight.platform.agent.ModelAccess

/**
 * 两个必须**问系统**才能得知的读数（批 CW-2 · 任务 #27 的后两格）。
 * 都是只读查询，不写设备、不开服务——供给面而非控制面（D-061 DC-1）。
 *
 * 读不到一律落 false：这一档的语义是"能不能走这条通道"，
 * 把"查询失败"演成"能走"会让通道真被选中然后在使用点炸，症状长得像模型坏了。
 */
object DeviceReadiness {

    /** 无障碍：只认我方组件在不在启用清单里（口径与理由见 `ModelAccess.A11Y_COMPONENT`）。 */
    fun accessibilityOn(context: Context): Boolean = try {
        val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
        enabled.orEmpty().split(':').any { it.equals(ModelAccess.A11Y_COMPONENT, ignoreCase = true) }
    } catch (e: Exception) {
        Log.w("DataInsight", "无障碍启用状态读不到", e)
        false
    }

    fun amooInstalled(context: Context): Boolean = try {
        context.packageManager.getPackageInfo(ModelAccess.AMOO_PACKAGE, 0)
        true
    } catch (e: PackageManager.NameNotFoundException) {
        Log.d("DataInsight", "AMOO 未安装：${e.javaClass.simpleName}")
        false
    } catch (e: Exception) {
        Log.w("DataInsight", "AMOO 安装状态读不到", e)
        false
    }
}
