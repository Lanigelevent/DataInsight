package zcx.datainsight.platform

import zcx.datainsight.platform.agent.Channel

/**
 * 「模型通道」这张卡的本机行（2026-11-12 设备现场立案，D5 `T-398`）。
 *
 * 立案现场：引擎整轮起不来时这张卡五行现读 `未知（引擎未回报）` / `未知` / `—`，那颗键写
 * 「打开模型后端（引擎未就绪）」——而 CT-1-b 起会话与开关的**写侧与读侧都在本机**
 * （`platform/studio/StudioClient` 读写 `files/studio/`），CT-1-e 起通道与就绪度也汇在本机
 * （`ModelChannels.plan` + 四个生产者）。所以这里不是"给进程内那一路新造一套说法"，
 * 而是**把已经存在的那一份出处接上**。
 *
 * 三条口径：
 * ① **只有一个真值出处**：批 CT-1-f 之后引擎运行面已退役，这张卡只有本机行——
 *    同一个事实两处念、漂移时没人能判哪句是真的（C-036），所以不许再长出第二侧；
 * ② **真模型那一行不假装本机有**：它此前是引擎进程的 `REAL_*` 环境变量（`modelBackend.real` 段），
 *    本机没有对应物。所以只在"用户选了 API Key 通道"时按接入面说话，
 *    其余情况如实写"这一行没有本机出处"，不折成「开」/「关」；
 * ③ 措辞与历史那句**同名同义**（`已开启` / `关` / `Step Studio`），不另发明一套中文。
 */
object ModelChannelRows {

    const val ENABLED = "已开启"
    const val OFF = "关"
    const val STUDIO = "Step Studio"
    const val RULE = "不使用 AI 模型"
    const val UNKNOWN_LOCAL = "登录状态读取中…"

    /** 生效通道那一行的真值来源：通道选择（接入面）+ Key 有没有填；不读引擎、不从别的进程倒推。 */
    private fun effectiveChannel(chosen: Channel?, keyReady: Boolean): String = when {
        chosen == Channel.STUDIO -> STUDIO
        chosen == Channel.OPENAI && keyReady -> "真模型（openai_compatible）"
        chosen == Channel.OPENAI -> "不使用 AI 模型（选了 API Key 但还没填 Key）"
        chosen == Channel.AMOO -> "不使用 AI 模型（AMOO 的通道是屏幕，不在这张卡的模型口上）"
        else -> RULE
    }

    /**
     * 本机四行。`chosen == null` 是"用户没选通道"，那一条真值就是 `不使用 AI 模型`——
     * 它**不等于**"Studio 没登录"：开关、登录态与模型名各读各的，不许由生效通道那一行倒推
     * （就绪度不许从别的进程倒推，这条口径 11-10 记过一次）。
     */
    fun local(
        chosen: Channel?,
        studio: StudioStatus?,
        keyReady: Boolean,
    ): List<Pair<String, String>> = buildList {
        add("生效通道" to effectiveChannel(chosen, keyReady))
        add("Studio 开关" to (studio?.let { if (it.enabled) ENABLED else OFF } ?: UNKNOWN_LOCAL))
        add(
            "Studio 登录态" to when {
                studio == null -> UNKNOWN_LOCAL
                studio.ready -> if (studio.enabled) "已登录" else "已登录（开关关着，登录态保留）"
                else -> "未登录"
            },
        )
        add("Studio 模型" to (studio?.model?.ifBlank { "—" } ?: "—"))
    }

    /**
     * 卡右上角那颗徽标的**类别**（界面只把它翻成颜色，不在界面里再判一次"这一轮是什么通道"）。
     * 五个类别与引擎侧那句 `backendLabel` 的分支一一对得上，区别只在出处：这里读本机件。
     */
    fun badgeKind(chosen: Channel?, studio: StudioStatus?, keyReady: Boolean): String = when {
        chosen == Channel.OPENAI && keyReady -> "model"
        chosen == Channel.OPENAI -> "missing"
        chosen == Channel.STUDIO && studio?.ready == true -> "studio-ready"
        chosen == Channel.STUDIO -> "studio-off"
        studio == null -> "unknown"
        else -> "rule"
    }

    /**
     * 整张卡的行序（生效通道 → 真模型那行（只有选了 API Key 通道才有）→ Studio 三行）。
     * 顺序也住这一处：界面排顺序就等于把"哪一行属于哪一格"又写了一遍。
     */
    fun localAll(
        chosen: Channel?,
        studio: StudioStatus?,
        keyReady: Boolean,
        accessModel: String,
    ): List<Pair<String, String>> {
        val rows = local(chosen, studio, keyReady).toMutableList()
        localRealRow(chosen, keyReady, accessModel)?.let { rows.add(1, it) }
        return rows
    }

    /**
     * 那颗键的本机说法。`studio == null`（本机件还没回话）**不是**"引擎未就绪"——
     * 点下去走的是本机登录流程，所以这里给的是动作，不是等待状态。
     */
    fun localButtonLabel(studio: StudioStatus?): String = when {
        studio == null -> "登录 Step Studio"
        !studio.enabled -> "打开模型后端并管理登录"
        !studio.ready -> "登录 Step Studio"
        else -> "管理登录与开关"
    }

    /** 徽标那三个字：类别由上面给出，说法复用行里的常量，不留第二套中文。 */
    fun badgeLabel(kind: String): String = when (kind) {
        "model" -> "真模型"
        "missing" -> "缺凭据"
        "studio-ready" -> "已登录"
        "studio-off" -> OFF
        "rule" -> RULE
        else -> UNKNOWN_LOCAL
    }

    /**
     * 真模型那一行的本机说法。**只在用户选了 API Key 通道时**由接入面给出；
     * 其余情况明写出处在哪一侧，不替引擎那段的 `REAL_*` 环境变量编一个本机读数。
     */
    fun localRealRow(chosen: Channel?, keyReady: Boolean, accessModel: String): Pair<String, String>? {
        if (chosen != Channel.OPENAI) return null
        val state = if (keyReady) "已开启 · 就绪" else "已开启 · 缺凭据"
        return "真模型" to if (keyReady && accessModel.isNotBlank()) "$state（$accessModel）" else state
    }
}
