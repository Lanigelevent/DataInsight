package zcx.datainsight.platform

/**
 * 模型后端那一页列表里每一格的**稳定身份**。
 *
 * 立案形状（用户报的缺陷：填好手机号 → 点「发送验证码」→ 号码栏自己空了，得再填一次才登得上）：
 * 这一页的 `LazyColumn` 原先每一格都是裸 `item { }`，身份由**位置**临时决定；而页顶那两条横幅
 * （出错 / 回执）是**条件格**——发码成功会写 `studioNotice`，于是凭空多插一格，后面所有格的位置
 * 集体后移一位。`rememberSaveable` 是按格的身份寄存的，身份一换，寄存的手机号就被当成"另一格的
 * 旧状态"丢掉，输入框回到初值空串。用户看到的正是"点一下发码，号码没了"。
 *
 * 与 [ReportSlots] 同一条口径：身份是常量，位置只是它此刻排第几。条件格出现或消失都不许
 * 改变别的格的身份——这一条由 `StudioSlotsTest` 在 JVM 侧逐格钉住（含"每一格都真挂了 key"）。
 */
object StudioSlots {
    /** 出错横幅：只在有错时占一格。 */
    const val ERROR_BANNER: String = "studio-error-banner"

    /** 回执横幅：发码 / 登录 / 开关成功后占一格——正是它把后面所有格推后一位。 */
    const val NOTICE_BANNER: String = "studio-notice-banner"

    /** 实况与开关卡。 */
    const val STATUS_CARD: String = "studio-status-card"

    /** 未登录时的单一登录入口；点开后才展开短信与粘贴两卡。 */
    const val LOGIN_ENTRY: String = "studio-login-entry"

    /** 短信登录卡：手机号与验证码的寄存处，身份必须稳定。 */
    const val SMS_LOGIN: String = "studio-sms-login"

    /** 粘贴登录态卡（兜底通道）。 */
    const val PASTE_SESSION: String = "studio-paste-session"

    /** 已登录摘要卡：与短信/粘贴两卡互斥占同一位。 */
    const val SIGNED_IN: String = "studio-signed-in"

    /** 模型卡。 */
    const val MODEL_CARD: String = "studio-model-card"

    /** 口径与边界卡。 */
    const val HONESTY: String = "studio-honesty"

    /** 全部身份：测试按这一份数，不在测试里另抄一张名单。 */
    val ALL: List<String> = listOf(
        ERROR_BANNER, NOTICE_BANNER, STATUS_CARD, LOGIN_ENTRY, SMS_LOGIN, PASTE_SESSION, SIGNED_IN, MODEL_CARD, HONESTY,
    )
}
