package zcx.datainsight.platform.agent

/**
 * 接入配置（base / 模型名 / 用户选的通道）的键位与汇合口径（批 CW-2）。
 *
 * 三条纪律：
 * ① **Key 不在这一层**——它只走 `CredentialStore`，这一层连字段名都不许出现，
 *    免得"顺手把 Key 也存进 prefs"变成第二条落盘路径（同一件事两处实现＝`D5-T-230` 那一族）。
 * ② **认不出就是没选**：通道原样读，值对不上任何一档 ⇒ null ⇒ 只用确定性叙述，
 *    绝不"猜一个最像的"（与分析路径那条 `of()` 同方向：默认关）。
 * ③ **汇合层不猜**：四个生产者各自交 true/false，"读不到"由各自的出处负责——
 *    `ModelChannels.notReady` 会点名到底缺哪一样，界面不许只说"没就绪"。
 */
object ModelAccess {
    const val KEY_BASE = "access.base"
    const val KEY_MODEL = "access.model"
    const val KEY_CHANNEL = "access.channel"

    /** AMOO 的包名：只用来判"这台手机装没装"，不拿去调任何东西（DC-4 / CY 另批）。 */
    const val AMOO_PACKAGE = "com.stepos.ailauncher"

    /**
     * 无障碍那一档只认**我方组件**在不在启用清单里。
     * 拿"这台手机开过任何无障碍服务"当就绪是撒谎：TalkBack 开着不代表 AMOO 通道能走，
     * 而这条读数一旦被判为 true，通道就真的会被选中（今天组件还不存在 ⇒ 恒 false，
     * 那个服务类由批 CX 建，建出来必须正好是这个组件名，否则这一格继续红着）。
     */
    const val A11Y_COMPONENT = "zcx.datainsight/zcx.datainsight.cap.device.ScreenDigestService"

    fun channel(raw: String?): Channel? = Channel.values().firstOrNull { it.slug == raw?.trim()?.lowercase() }

    fun channelRaw(chosen: Channel?): String = chosen?.slug ?: ""

    fun readiness(
        key: KeyReceipt,
        studioReady: Boolean,
        accessibilityOn: Boolean,
        amooInstalled: Boolean,
        amooEnabled: Boolean = true,
    ): ChannelReadiness =
        ChannelReadiness(
            keyConfigured = key is KeyReceipt.Present,
            studioLoggedIn = studioReady,
            accessibilityOn = accessibilityOn,
            amooInstalled = amooInstalled,
            amooEnabled = amooEnabled,
        )
}
