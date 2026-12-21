package zcx.datainsight.platform.agent

/**
 * 三条模型通道（D3-D-062 / D-063）的选择与能力画像。纯函数。
 *
 * 纪律：① 用户**显式选**哪条就只用哪条，三条互不冒充、互不作对方回落目标——通道失败只回落确定性叙述；
 * ② 选了但没就绪（没 Key / 没登录 / 无障碍没开）＝不调用、如实说哪一样没就绪，不悄悄换通道；
 * ③ 能力画像决定"这条通道吃不吃得下 classic"：AMOO 的上限（Plutrol `Inference` 现取 7600 / 2600）装不下 classic（批 CK 尺寸读数），走事实叙述。
 */
enum class Channel(val slug: String, val label: String) {
    OPENAI("openai", "API Key"),
    STUDIO("studio", "Step Studio"),
    AMOO("amoo", "手机系统助手 AMOO"),
    LOCAL("local", "本机模型"),
}

data class ChannelProfile(
    val maxTotalChars: Int?,
    val maxMessageChars: Int?,
    val streaming: Boolean,
    val tokenCountExact: Boolean,
    val concurrency: Int,
    val foregroundOnly: Boolean,
    val carriesClassic: Boolean,
)

data class ChannelReadiness(
    val keyConfigured: Boolean,
    val studioLoggedIn: Boolean,
    val accessibilityOn: Boolean,
    val amooInstalled: Boolean,
    /** 用户有没有把 AMOO 这一路打开。装了、无障碍也开了，但开关关着 ⇒ 仍然不算就绪。 */
    val amooEnabled: Boolean = true,
    /** 5.3 实验功能开关：关着时通道仍可选，但不驱动屏幕（只报 BLOCKED/NOT_RUN）。 */
    val amooBridgeEnabled: Boolean = false,
    /** 5.2 本机模型：清单逐文件 sha 通过且 `.ready` 标记在场。 */
    val localModelReady: Boolean = false,
    /** OpenAI 兼容通道是否真的可用：需要 Key 时看 Key，不需要 Key 的本机服务直接就绪。 */
    val openAiReady: Boolean = keyConfigured,
)

sealed class ChannelPlan {
    /** 走 classic 流水线。 */
    data class Classic(val channel: Channel) : ChannelPlan()

    /** 走事实叙述（AMOO 装不下 classic）。 */
    data class FactNarration(val channel: Channel) : ChannelPlan()

    /** 不调模型：确定性叙述；[reason] 为 null = 用户本来就没选模型通道。 */
    data class Deterministic(val reason: String?) : ChannelPlan()
}

object ModelChannels {
    /**
     * 通道选择那一排的短名（措辞仍住纯层）。
     *
     * 为什么要有短名：专用模拟器上实测——三颗按钮横排平分宽度时，
     * 整名「手机系统助手 AMOO」被压成一列四字、第三颗比另两颗高一倍
     * （帧 `android/build/cw2-settings-access.png`）。选中态靠短名 + 前缀勾来表意，
     * 完整名继续用在报告与回执里，两处各司其职而不是互相顶位。
     */
    fun shortLabel(channel: Channel): String = when (channel) {
        Channel.OPENAI -> "服务商 API"
        Channel.STUDIO -> "Studio"
        Channel.AMOO -> "AMOO"
        Channel.LOCAL -> "本机"
    }

    val PROFILES: Map<Channel, ChannelProfile> = mapOf(
        Channel.OPENAI to ChannelProfile(
            null, null, streaming = true, tokenCountExact = true, concurrency = 3, foregroundOnly = false, carriesClassic = true,
        ),
        Channel.STUDIO to ChannelProfile(
            null, null, streaming = true, tokenCountExact = false, concurrency = 1, foregroundOnly = false, carriesClassic = true,
        ),
        Channel.AMOO to ChannelProfile(
            AMOO_TOTAL_CHARS, AMOO_MESSAGE_CHARS,
            streaming = false, tokenCountExact = false, concurrency = 1, foregroundOnly = true, carriesClassic = false,
        ),
        Channel.LOCAL to ChannelProfile(
            null, null,
            streaming = true, tokenCountExact = false, concurrency = 1, foregroundOnly = false, carriesClassic = true,
        ),
    )

    const val AMOO_TOTAL_CHARS = 7600
    const val AMOO_MESSAGE_CHARS = 2600

    /** [chosen] = 用户在设置里选的通道；null = 没选（只用确定性叙述）。 */
    fun plan(chosen: Channel?, r: ChannelReadiness): ChannelPlan {
        if (chosen == null) return ChannelPlan.Deterministic(null)
        notReady(chosen, r)?.let { return ChannelPlan.Deterministic(it) }
        return if (PROFILES.getValue(chosen).carriesClassic) ChannelPlan.Classic(chosen) else ChannelPlan.FactNarration(chosen)
    }

    /**
     * "选了但没就绪"到底缺哪一样。措辞要贴着**生产者的读数**：
     * Studio 那一格批 CT-1-b 起读的是**本地会话文件**（files/studio/session.json 里有没有
     * 一枚可用的 cookie）——说"没登录"时指的确实是本机没有登录态，不再是引擎侧那份。
     */
    private fun notReady(c: Channel, r: ChannelReadiness): String? = when (c) {
        Channel.OPENAI -> if (r.openAiReady) null else "选了 API Key 通道但还没填 Key"
        Channel.STUDIO -> if (r.studioLoggedIn) null else "选了 Step Studio 通道但还没有可用的登录态：请先在设置里登录或粘贴登录态"
        Channel.AMOO -> AmooBridgeGate.evaluate(
            flagEnabled = r.amooBridgeEnabled,
            installed = r.amooInstalled,
            accessibilityOn = r.accessibilityOn,
            switchOn = r.amooEnabled,
        ).reason
        Channel.LOCAL -> if (r.localModelReady) null else "本机模型未下载或未校验：去设置页「本机模型」下载并校验"
    }
}
