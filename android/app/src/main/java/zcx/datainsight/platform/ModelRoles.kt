package zcx.datainsight.platform

/**
 * 模型三档的逐档实况（批 CT-1-e）：引擎 `stepx/lib/model-roles.js` 那份判定树的本机同形件。
 *
 * 为什么要搬：自证卡的候选来自这三档，而引擎那份读的是 `STEPX_MODEL_*` 环境变量——
 * 设备上根本没有这一层。今天界面点「接入自证」量到的是**引擎那一路的通道配置**，
 * 不是 app 实跑的那条腿（与批 CT-1-pre 的 A1「模型闸量的是引擎而不是 app 实跑路径」同族）。
 *
 * 🔴 判定形状与引擎逐字同形（三档的中文名、`hasConsumer`、`pending` 那两句长话都在金标里对账），
 * **供给方换成调用方交进来的一张表**：键仍是那三个变量名，值从哪来由各条路的适配器负责——
 * 这一层不猜、不读盘、不看别的进程（`ModelChannels.notReady` 点名缺哪一样的同一条纪律）。
 */

/** 一档的声明（引擎 `MODEL_ROLES` 的一个元素）。 */
data class ModelRoleSpec(
    val role: String,
    val id: String,
    val env: String,
    /** 只有「主」能吃通道模型名回落；另两档回落了就会把"没配"说成"配了"。 */
    val channelFallback: Boolean,
    val hasConsumer: Boolean,
    val consumer: String,
    val pending: String,
)

/** 一档的实况（引擎 `roleStatuses()` 返回元素十字段的同形件）。 */
data class ModelRoleStatus(
    val role: String,
    val id: String,
    val env: String,
    /** 写了没有：键在场且值 trim 后非空。空白值是「没决定」，不是「决定用空名」。 */
    val written: Boolean,
    val configured: String?,
    val effective: String?,
    /** `role` = 这一档自己配的；`channel` = 主档回落通道模型名；`none` = 没配出来。 */
    val source: String,
    val hasConsumer: Boolean,
    val consumer: String,
    val pending: String,
)

object ModelRoles {

    /** 三档声明的唯一一份写法（顺序就是候选优先级：主 → 看图 → 轻量）。 */
    val SPECS: List<ModelRoleSpec> = listOf(
        ModelRoleSpec(
            role = "主",
            id = "primary",
            env = "STEPX_MODEL_PRIMARY",
            channelFallback = true,
            hasConsumer = true,
            consumer = "出报告与追问（`stragent_generate_report` / `stragent_ask_followup` 走的就是这一档）",
            pending = "",
        ),
        ModelRoleSpec(
            role = "看图",
            id = "vision",
            env = "STEPX_MODEL_VISION",
            channelFallback = false,
            hasConsumer = false,
            consumer = "",
            pending = "T-MIKA-2（图片 / 截图表格导入）——在这一条动线接上模型之前，这一档没有任何调用点",
        ),
        ModelRoleSpec(
            role = "轻量",
            id = "light",
            env = "STEPX_MODEL_LIGHT",
            channelFallback = false,
            hasConsumer = false,
            consumer = "",
            pending = "尚未立项（候选消费者：把本轮小结改写成人话的那一步）——没有调用点，配了也不会有人用",
        ),
    )

    /** 变量名清单的唯一出处（界面与判据从这里取，不各自抄一份）。 */
    val ENV_NAMES: List<String> = SPECS.map { it.env }

    /**
     * 逐档实况。`configured` 是「档位变量名 → 值」的表：**缺键与空串都算没写**，
     * 但两者在 `written` 上不同（引擎 `isWritten` 同口径：键在而值为空白 = 写了个空，仍按没配处理）。
     *
     * 本仓的调用方交什么：
     *  - 进程内那一路 ⇒ 只有「主」有出处（`access.model` 那一格），另两档交**缺键**（今天确实没有这一层设定）；
     *  - Node 那一路 ⇒ 继续由引擎自己读 env，本件不参与。
     */
    fun statuses(configured: Map<String, String>, channelModel: String = ""): List<ModelRoleStatus> {
        val channel = channelModel.trim()
        return SPECS.map { spec ->
            val raw = configured[spec.env]
            val value = (raw ?: "").trim()
            val written = raw != null && value.isNotEmpty()
            val fallback = if (value.isEmpty() && spec.channelFallback && channel.isNotEmpty()) channel else null
            ModelRoleStatus(
                role = spec.role,
                id = spec.id,
                env = spec.env,
                written = written,
                configured = value.ifEmpty { null },
                effective = value.ifEmpty { fallback },
                source = when {
                    value.isNotEmpty() -> "role"
                    fallback != null -> "channel"
                    else -> "none"
                },
                hasConsumer = spec.hasConsumer,
                consumer = spec.consumer,
                pending = spec.pending,
            )
        }
    }
}
