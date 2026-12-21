package zcx.datainsight.ui.screens

import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements

/**
 * 只为了让 Robolectric 4.18 + SDK34 能起得来（测试基建，不是产品件）。
 *
 * 现取：本机 `android-all-instrumented-14-robolectric-10818077-i7.jar` 里没有
 * `android/companion/virtual/VirtualDeviceManager$VirtualDeviceListener`（jar tf 逐条数过），
 * 而内建 `ShadowVirtualDeviceManager` 的方法签名引用了它 ⇒ `Class.getDeclaredMethods` 当场
 * NoClassDefFoundError。触发点是 `ContextImpl.updateDeviceIdInfo` 无条件取一次这个系统服务。
 *
 * 自定义影子优先于内建影子，于是那份坏签名不再被加载。这里只实现取设备号那条路要用的几个方法，
 * 一律交回"本机不是虚拟设备"的默认值——不改任何产品行为，也不往 APK 清单里塞测试 Activity。
 */
@Implements(className = "android.companion.virtual.VirtualDeviceManager")
class VirtualDeviceManagerCompatShadow {
    @Implementation
    fun getDeviceIdForDisplayId(displayId: Int): Int = 0

    @Implementation
    fun isValidVirtualDeviceId(deviceId: Int): Boolean = false

    @Implementation
    fun getVirtualDevices(): List<Any> = emptyList()

    @Implementation
    fun getDevicePolicy(deviceId: Int, policyType: Int): Int = 0

    @Implementation
    fun getAudioPlaybackSessionId(deviceId: Int): Int = 0

    @Implementation
    fun getAudioRecordingSessionId(deviceId: Int): Int = 0

    @Implementation
    fun playSoundEffect(deviceId: Int, effectType: Int) {
    }
}