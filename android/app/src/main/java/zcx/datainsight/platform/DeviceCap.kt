package zcx.datainsight.platform

/**
 * 设备能力层纯契约（D-060/D-061，T-DEVICE-CAP-1 DC-1/2）。
 *
 * 供给面而非控制面：这些动词服务于主功能（导入/导出/报告投递），不做事关全局的输入注入或 settings 写。
 * 纯/执分离照 [OcrRetention]↔[OcrImages]：本文件只做**决策**（路由/三态判定），JVM 可测、detekt 自动覆盖；
 * Android 薄执行在 `cap/device/`。动词词汇与 harness 判据对齐（device-guard 的 SKIP_CAUSES）。
 *
 * 三态纪律（C-040/C-079）：读不到/没权限/没基准 各成一档，**不折成"空"也不折成"成功"**。
 */
object DeviceCap {

    /** 供给动词。跨 App 感知（CAPTURE_SCREEN/READ_SCREEN）属 DC-4，Stage 3 后才启用。 */
    enum class Verb { READ_CLIPBOARD, RECEIVE_SHARE, CAPTURE_CAMERA, NOTIFY_REPORT, CAPTURE_SCREEN, READ_SCREEN }

    /** 缺口原因，键与 device-guard.mjs SKIP_CAUSES 对齐（capture/not-run/no-permission/no-basis）。 */
    enum class Cause(val key: String) {
        CAPTURE("capture"), NOT_RUN("not-run"), NO_PERMISSION("no-permission"), NO_BASIS("no-basis");
    }

    /** 三态回执：读到值 / 空（确实没有）/ 缺口（带原因）。空与缺口绝不混同。 */
    sealed class Receipt {
        data class Value(val text: String) : Receipt()
        object Empty : Receipt()
        data class Gap(val cause: Cause) : Receipt()
    }

    /** 分享接收路由：按 MIME 决定喂哪条现有导入链。 */
    enum class ShareRoute { TABLE, IMAGE, TEXT, UNSUPPORTED }

    /** 外部应用可经 ACTION_SEND 递来的只有系统授权过的 content:// URI；file:// 等本地路径一律不收。 */
    fun shareUriAllowed(scheme: String?): Boolean = scheme == "content"

    /** 纯路由决策：表格 MIME→文件导入（本机解析）；图片→OCR 预览确认链；纯文本→粘贴导入；其余拒。 */
    fun routeShare(mime: String?, fileName: String?): ShareRoute =
        mimeRoute((mime ?: "").lowercase())
            ?: nameRoute((fileName ?: "").lowercase())
            ?: ShareRoute.UNSUPPORTED

    private fun mimeRoute(m: String): ShareRoute? = when {
        m.startsWith("image/") -> ShareRoute.IMAGE
        m == "text/csv" || m == "text/tab-separated-values" || m == "application/csv" -> ShareRoute.TABLE
        m.startsWith("text/") -> ShareRoute.TEXT
        else -> null
    }

    private fun nameRoute(n: String): ShareRoute? = when {
        n.endsWith(".png") || n.endsWith(".jpg") || n.endsWith(".jpeg") || n.endsWith(".webp") -> ShareRoute.IMAGE
        n.endsWith(".csv") || n.endsWith(".tsv") || n.endsWith(".xlsx") || n.endsWith(".xls") || n.endsWith(".ods") -> ShareRoute.TABLE
        n.endsWith(".txt") || n.endsWith(".md") -> ShareRoute.TEXT
        else -> null
    }

    /**
     * 剪贴板读三态判定（Android 10+ 后台读受限）：只有**用户点按/聚焦**才许读。
     * 没聚焦⇒NO_PERMISSION（不读）；聚焦但系统拒⇒NO_PERMISSION；聚焦且无内容⇒Empty；有内容⇒Value。
     */
    fun clipboardReceipt(focused: Boolean, denied: Boolean, clip: String?): Receipt = when {
        !focused -> Receipt.Gap(Cause.NO_PERMISSION)
        denied -> Receipt.Gap(Cause.NO_PERMISSION)
        clip == null -> Receipt.Empty
        else -> Receipt.Value(clip)
    }

    /** 通知决策：只在长跑收口且 App 后台时发；收场码同源，cancelled/liveness_lost 不编成成功。 */
    fun notifyDecision(background: Boolean, outcome: String): Boolean =
        background && (outcome == "done" || outcome == "partial")

    /**
     * 注册形状（批 CS-a · DC-3）。字段名与取值**逐字对齐引擎契约层**，本仓不另造一套词汇：
     * `surface` = catalog / builtin / agent（`stepx/contract/validate.js:171`）、
     * `execType` = LOCAL / REMOTE / CLOUD（`:46`）、`riskLevel` = low / medium / high
     * （运行时权威在 `stepx/lib/runtime-shared.js:56`）。
     *
     * `needsConfirmation` 在 stepx 全仓 **0 命中**——引擎那边只有一条派生规则
     * （`validate.js:97-104`：`effectiveRisk = riskLevel || (confirmRequired ? medium : low)`）。
     * 所以这里也**不声明**它、只从 riskLevel 派生：再声明一份"要不要确认"就是第三处真值，
     * 早晚和 `confirm` 参数那条分叉（`D5-T-230` 那一族）。
     */
    data class Declaration(
        val surface: String,
        val execType: String,
        val riskLevel: String,
        /** 谁在实现这个动词（`文件:符号`）；null = 今天没有生产者 ⇒ 不许绑给 agent。 */
        val producer: String?,
    ) {
        val needsConfirmation: Boolean get() = riskLevel != Risk.LOW
        val bindable: Boolean get() = producer != null
    }

    /** 三档取值与引擎 RISK_LEVELS 同字。 */
    object Risk {
        const val LOW = "low"
        const val MEDIUM = "medium"
        const val HIGH = "high"
    }

    /** 三档取值与引擎 surface 校验同字。 */
    object Surface {
        const val CATALOG = "catalog"
        const val BUILTIN = "builtin"
        const val AGENT = "agent"
    }

    const val EXEC_LOCAL = "LOCAL"

    /**
     * 六个动词的注册表，producer 是**现读**出来的出处：五个有，`CAPTURE_SCREEN` 没有。
     *
     * `READ_SCREEN` 的 producer 是批 CX 落地的只读无障碍服务（`ScreenDigestService`，只读前台/草稿/遮罩）；
     * `CAPTURE_SCREEN` 仍恒 null，直到 MediaProjection 真建出来为止——把它写成"能调"
     * 就是把没接通演成已接通（CO-2 真机那一段已经为这一族付过一次学费）。
     * 风险档按"是否可逆 + 是否跨 App"给，不按方便给：剪贴板要用户聚焦才读（medium，
     * 见 [clipboardReceipt]），屏幕感知是 D-063 窄例外且首次要 CONFIRM（high）。
     */
    private val DECLARATIONS = mapOf(
        Verb.READ_CLIPBOARD to Declaration(Surface.AGENT, EXEC_LOCAL, Risk.MEDIUM, "cap/device/StandardChannel.kt:readClipboard"),
        Verb.RECEIVE_SHARE to Declaration(Surface.AGENT, EXEC_LOCAL, Risk.LOW, "MainActivity.kt:extractShareUri"),
        Verb.CAPTURE_CAMERA to Declaration(Surface.AGENT, EXEC_LOCAL, Risk.LOW, "cap/device/CameraCaptureActivity.kt"),
        Verb.NOTIFY_REPORT to Declaration(Surface.BUILTIN, EXEC_LOCAL, Risk.LOW, "cap/device/ReportNotifier.kt:notifyReport"),
        Verb.CAPTURE_SCREEN to Declaration(Surface.AGENT, EXEC_LOCAL, Risk.HIGH, null),
        Verb.READ_SCREEN to Declaration(Surface.AGENT, EXEC_LOCAL, Risk.HIGH, "cap/device/ScreenDigestService.kt:ScreenDigestService"),
    )

    fun declaration(verb: Verb): Declaration = DECLARATIONS.getValue(verb)

    /**
     * 动词回执的**总闸**（fail-closed）：没生产者的动词一律给缺口，哪怕调用方递进来一段文本。
     *
     * 方向选"拒"不选"信"：`CAPTURE_SCREEN` 今天在本仓一个实现都没有（现读 0 命中），
     * 仍按缺口处理；`READ_SCREEN` 已由无障碍只读服务接通。任何没生产者的动词顺着这条出口
     * 冒出来的"读到了"都必须先过闸——把没接通演成已接通是 CO-2 真机那一段立过案的那一族。
     */
    fun receiptFor(verb: Verb, result: String?): Receipt = when {
        !declaration(verb).bindable -> Receipt.Gap(Cause.NOT_RUN)
        result == null -> Receipt.Empty
        else -> Receipt.Value(result)
    }
}
