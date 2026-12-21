package zcx.datainsight.platform.amoo

/**
 * AMOO 一轮问答的错误码（照搬 Plutrol `platform/ErrorBrief.kt` 的码表，D3-D-063）+ 本仓新增两条。
 * 每条带一句给用户看的中文与"下一步"，界面只显示这里的话，不自己拼（同一件事只有一处说法）。
 */
enum class AmooError(val code: String, val brief: String, val next: String) {
    AMOO_UNAVAILABLE("AMOO_UNAVAILABLE", "这台手机上没有 AMOO", "换用 API Key 或 Step Studio 通道"),
    NEEDS_ACCESSIBILITY("NEEDS_ACCESSIBILITY", "无障碍服务没有开启", "到系统设置里开启 DataInsight 的无障碍服务"),
    A11Y_RECONNECTING("A11Y_RECONNECTING", "无障碍服务正在重连", "稍等几秒再试"),
    DEVICE_BUSY("DEVICE_BUSY", "手机正被别的应用使用（或另一个应用正在驱动 AMOO）", "等对方用完再试"),
    INPUT_BUSY("INPUT_BUSY", "AMOO 输入框里有没发出去的内容", "先处理 AMOO 里的草稿，本 App 不会覆盖它"),
    NO_WINDOW("NO_WINDOW", "读不到 AMOO 的界面", "确认手机已解锁、AMOO 能正常打开"),
    AMOO_NOT_VISIBLE("AMOO_NOT_VISIBLE", "AMOO 没有出现在前台", "确认手机已解锁"),
    NO_INPUT("NO_INPUT", "找不到 AMOO 的输入框", "AMOO 可能更新了界面，先换用其他通道"),
    NO_SEND_BUTTON("NO_SEND_BUTTON", "找不到 AMOO 的发送键", "AMOO 可能更新了界面，先换用其他通道"),
    NO_DRAWER_TRIGGER("NO_DRAWER_TRIGGER", "找不到 AMOO 的会话侧栏", "AMOO 可能更新了界面"),
    DRAWER_NOT_OPEN("DRAWER_NOT_OPEN", "AMOO 的会话侧栏没打开", "稍后再试"),
    NO_NEW_CHAT("NO_NEW_CHAT", "找不到「新聊天」", "AMOO 可能更新了界面"),
    NEW_CHAT_NOT_READY("NEW_CHAT_NOT_READY", "新对话没准备好", "稍后再试"),
    TYPE_FAILED("TYPE_FAILED", "提示词没能写进 AMOO", "稍后再试"),
    TAP_FAILED("TAP_FAILED", "点不动 AMOO 的按钮", "确认手机已解锁"),
    SEND_NOT_CONFIRMED("SEND_NOT_CONFIRMED", "没看到提示词发出去", "稍后再试"),
    ANSWER_TIMEOUT("ANSWER_TIMEOUT", "AMOO 在时限内没答完", "已读到的部分标为未完成；可以重试"),
    AMOO_BUSY("AMOO_BUSY", "上一轮 AMOO 还没结束", "等上一轮结束"),

    /** 本仓新增：发送前就知道超了 AMOO 的输入上限，一个字都不发。 */
    PROMPT_TOO_LONG("PROMPT_TOO_LONG", "这次要交给 AMOO 的内容超过它的长度上限", "改用简要档，或换用 API Key / Step Studio"),

    /** 本仓新增：租约裁决读不到对方状态且兜底检测也没法排除占用。 */
    LEASE_UNKNOWN("LEASE_UNKNOWN", "确认不了别的应用是否正在用 AMOO", "稍后再试");

    companion object {
        fun of(code: String): AmooError? = entries.firstOrNull { it.code == code }
    }
}
