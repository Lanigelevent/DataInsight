package zcx.datainsight.platform

/**
 * 引擎侧契约层的数据形状（纯 Kotlin，不 import 任何 Android 类）。
 *
 * 界面层只消费这些类型：判据住在这一层，界面只负责画（D3-D-032 口径 6）。
 */

/**
 * 存储实况（/health 的 store 段）。
 *
 * **缺键 = 没说，不是"关"也不是 0**（挂账批 B 第一条）：这一层过去把缺省折成
 * `persist=false / max=0 / datasets=0 / unreadable=0`，于是引擎没带 store 段时首页照样写
 * 「落盘已关（仅内存，重启即丢）」——那是凭空断言的一次降级。现在 `null` 只表示没说，
 * 界面必须给它第三种说法（`reported` 用来分辨"整段没读到"与"读到一段但少了某个键"）。
 */
data class StoreStatus(
    val dir: String,
    val persist: Boolean?,
    val max: Int?,
    val datasets: Int?,
    val unreadable: Int?,
    val lastWriteError: String?,
) {
    /** 这一段里**至少有一个键读到了**吗？false ⇒ 引擎根本没带 store 段。 */
    val reported: Boolean
        get() = dir.isNotBlank() || persist != null || max != null || datasets != null ||
            unreadable != null || lastWriteError != null

    /**
     * 有没有需要用户知道的降级（关落盘 / 有读不出的文件 / 最近一次写盘失败）。
     *
     * 三态：`true` 只由**观测到**的降级成立；`false` 要求 persist 与 unreadable 都真读到了；
     * 其余（没说落盘、没说文件数）一律 `null`＝不判。`== true` 的调用点因此不会把"没读到"
     * 画成"已降级"，也不会把"没读到"画成"一切正常"。
     */
    val degraded: Boolean?
        get() = when {
            persist == false -> true
            (unreadable ?: 0) > 0 -> true
            lastWriteError != null -> true
            persist == null || unreadable == null -> null
            else -> false
        }

    /** 落盘那一格给人看的三句话之一（缺省不许冒充"关"）。 */
    val persistLabel: String
        get() = when (persist) {
            true -> "开（重启后仍在）"
            false -> "关（仅内存，重启即丢）"
            null -> if (reported) "未标注（这一段没回 persist）" else "未标注（引擎没回 store 段）"
        }
}

/** 引擎健康实况（/health 的 result 段）。 */
data class EngineHealth(
    val service: String,
    val abilities: Int,
    val pid: Int,
    val startedAt: String,
    val dataDir: String,
    val store: StoreStatus,
    /** 模型后端实况（旧引擎没有这段就为 null——按"未开启"显示，不猜）。 */
    val modelBackend: ModelBackendStatus? = null,
    /** 调用指标（旧引擎没有这段就为 null——界面说"未知"，不编一个零当事实）。 */
    val calls: CallStats? = null,
    /** 审计实况（同上：没有就是未知，不是"审计关着"）。 */
    val audit: AuditStatus? = null,
    /** 模型用量台账自身状况（批 L-1）；旧引擎没有这段就是"没说"，不是"台账关着"。 */
    val usage: UsageStatus? = null,
    /** 今日模型用量读数（批 L-1）；同样：缺段＝未知，不拿零当事实。 */
    val modelUsage: ModelUsage? = null,
)

/**
 * 调用指标（/health 的 calls 段，T-DIAG-1）。
 *
 * 与审计是**同一份事实**：从当天的审计文件读出来，进程重启不清零，
 * 审计关了才是四个零/空——界面不自己攒计数器（那会和审计分叉）。
 */
data class CallStats(
    val today: Int,
    val failed: Int,
    val lastMethod: String,
    val lastCode: String,
) {
    /** 最近一条的展示：方法名 + （错误码）；没有调用记录就是「—」。 */
    val lastLabel: String
        get() = when {
            lastMethod.isEmpty() -> "—"
            lastCode.isEmpty() -> lastMethod
            else -> "$lastMethod（$lastCode）"
        }
}

/** 审计实况（/health 的 audit 段）：开没开、写不写得动、今天多少条。 */
data class AuditStatus(
    val enabled: Boolean,
    val dir: String,
    val today: Int,
    /** null = 引擎没判（审计关着时不试写，不冒充"可写"）。 */
    val writable: Boolean?,
    val lastError: String?,
)

/**
 * 模型用量台账自身状况（/health 的 usage 段，批 L-1）。
 *
 * 与 [AuditStatus] 同一条纪律：台账是旁路观测，写不进去不能把模型调用带崩，
 * 但必须让界面说得出"最近一次写失败是什么"。
 */
data class UsageStatus(
    val enabled: Boolean,
    val dir: String,
    val retainDays: Int,
    val lastError: String,
)

/** 模型榜上的一格（批 L-1）。 */
data class ModelUsageEntry(
    val model: String,
    val calls: Int,
    /** null = 这几笔里服务商一次都没报 usage。 */
    val tokens: Int?,
    val tokensUnknown: Int,
)

/**
 * 今日模型用量（/health 的 modelUsage 段，批 L-1）。
 *
 * 两条纪律直接决定这里的类型形状：
 *   1) 数字由引擎**从当天的台账文件算出来**，界面不自己攒计数器（与 [CallStats] 同因）；
 *   2) **`null` 与 `0` 是两句不同的话**——`tokens=null` 是服务商没报用量，
 *      `tokens=0` 是真花了 0；把前者显示成后者，就等于替用户把"没测到"说成"没花钱"。
 *
 * 这里只有计数、耗时与模型名：正文与凭据从来不出引擎的台账，也就不会到这里来。
 */
data class ModelUsage(
    val day: String,
    val calls: Int,
    val ok: Int,
    val failed: Int,
    val tokens: Int?,
    val tokensUnknown: Int,
    /** 第一次可见反馈的平均等待；一次都没观测到＝null（不是 0 毫秒）。 */
    val ttftAvg: Int?,
    val msAvg: Int?,
    val studio: Int,
    val real: Int,
    val models: List<ModelUsageEntry>,
) {
    /** 顶部那行的说法：没有调用、有调用、调用全失败，是三种不同的实话。 */
    val summaryLabel: String
        get() = when {
            calls == 0 -> if (day.isEmpty()) "未知（引擎没给当天日期）" else "今天还没有模型调用"
            else -> "$calls 次（成 $ok / 败 $failed）"
        }

    /** token 那行：报了才算，没报就说没报。 */
    val tokensLabel: String
        get() = when {
            calls == 0 -> "—"
            tokens == null -> if (tokensUnknown > 0) "服务商未报（$tokensUnknown 笔）" else "—"
            tokensUnknown > 0 -> "$tokens（另有 $tokensUnknown 笔未报）"
            else -> "$tokens"
        }

    /** 首字等待：只在真有读数时给毫秒。 */
    val ttftLabel: String
        get() = if (ttftAvg == null) "未观测" else "${ttftAvg}ms"

    /** 整次耗时：同上。 */
    val msLabel: String
        get() = if (msAvg == null) "未观测" else "${msAvg}ms"

    /** 通道分账的说法。 */
    val channelLabel: String
        get() = when {
            calls == 0 -> "—"
            studio == 0 && real == 0 -> "$calls 次（通道未标注）"
            else -> "智能体站点 $studio ／ 真服务商 $real"
        }
}

/**
 * 一份诊断包的回执（POST /diagnostics 的 result 段，T-DIAG-1）。
 *
 * 只是回执：包已经由引擎**先脱敏后落盘**在应用私有目录。界面负责如实显示
 * 打了什么、抹掉了几条凭据、哪些来源读不到（notes），不自称"已清理干净"。
 */
data class DiagnosticsReport(
    val file: String,
    val name: String,
    val bytes: Long,
    /** 包内条目数：来路不同条数不同（引擎那一路白名单七项；进程内那一路四项 + 三条具名缺席，批 CT-1-e）。 */
    val entries: Int,
    /** 引擎交代的"读不到"与"截断"说明；空表 = 没有异常。 */
    val notes: List<String>,
    val redacted: Boolean,
    val secretsRedacted: Int,
    /** 因保留上限被删掉的旧包数量。 */
    val pruned: Int,
) {
    val sizeLabel: String
        get() = if (bytes < 1024) "$bytes B" else String.format(java.util.Locale.US, "%.1f KB", bytes / 1024.0)
}

/** 导出诊断包的结果：契约失败也是一种结果（HTTP 200 + ok:false）。 */
sealed class DiagnosticsOutcome {
    data class Success(val report: DiagnosticsReport) : DiagnosticsOutcome()

    data class Failure(val error: String) : DiagnosticsOutcome()
}

/**
 * 真模型通道（`STEPX_REAL_MODEL_BACKEND`）的实况（批 E-4，`/health.modelBackend.real` 四键）。
 *
 * `state` 是三态**字符串**不是布尔：`on` / `off` / `invalid`。最后那个是"开关写了但值认不出"，
 * 与"没写"是两件事——把它折成 `off`，界面就会替用户宣布一次"你关掉了"，而实际是"我读不出来"。
 * `written` 是环境变量到底写没写（空白值折成没写）；`ready` 只答"凭据与地址齐不齐"，
 * Key 的值、地址、缺的是哪一格都不在这里（`/health` 免鉴权）。
 */
data class RealModelStatus(
    val state: String,
    val written: Boolean,
    val ready: Boolean,
    val model: String,
) {
    val label: String
        get() = when (state) {
            "on" -> when {
                ready && model.isNotBlank() -> "真模型 · $model"
                ready -> "真模型"
                else -> "真模型已开 · 缺凭据"
            }
            "invalid" -> "真模型开关读不出"
            else -> "未开启"
        }
}

/**
 * 模型通道实况（/health 的 modelBackend 段）。
 *
 * 批 E-4 之前只有四个键（Studio 的 mode/enabled/ready/model）；现在多两个**可选**的：
 * `real`（真模型通道四键）与 `active`（能力此刻会选哪条：real / studio / rule）。
 * 后两个缺省为空/`null` 时**逐字走旧口径**——旧引擎没有这两段，界面就不许替它说"真模型没开"。
 *
 * /health 免鉴权，所以这里**永远不会有会话内容**；界面只需要知道
 * 「哪条通道生效、开没开、就绪没就绪、用的哪个模型」就能诚实地标注由谁生成（T-AGENT-4）。
 *
 * 两个布尔是**非空**的：段里读不到 enabled/ready 时解析层直接不给这个对象（整段为 null，
 * 界面走「未知（引擎未回报）」那一支），而不是折成 false 冒充一次「已关」（挂账批 B）。
 * [mode] 目前没有消费方，因此原样交出、缺键为空串——空串是「没说」，"off" 是一个结论。
 */
data class ModelBackendStatus(
    val mode: String,
    val enabled: Boolean,
    val ready: Boolean,
    val model: String,
    val real: RealModelStatus? = null,
    val active: String = "",
) {
    /** 这一轮能力会选哪条通道：`real` / `studio` / `rule`。
     *  旧引擎没有 active 段时按 Studio 开关推断——那是批 E-4 之前唯一存在过的口径。 */
    val channel: String
        get() = when {
            active.isNotBlank() -> active
            enabled -> "studio"
            else -> "rule"
        }

    /** 还没跑过任何分析时，界面上的由谁生成提示。 */
    val label: String
        get() = when {
            /* 「写了但认不出」优先说：这时候 active 可能是 studio 或 rule，但真正的新闻是开关读不出。 */
            real?.state == "invalid" ->
                "真模型开关读不出（本轮按${if (active == "studio") " Studio " else "不使用 AI 模型"}执行）"
            active == "real" ->
                real?.let { if (it.ready) it.label else "真模型已开 · 缺凭据（暂按不使用 AI 模型执行）" } ?: "真模型通道"
            active == "studio" && enabled -> if (ready) {
                if (model.isNotBlank()) "模型智能体 · $model" else "模型智能体"
            } else "模型后端已开 · 未登录（暂按不使用 AI 模型执行）"
            active.isNotBlank() -> "不使用 AI 模型（固定规则）"
            /* 旧引擎（没有 active/real 两段）走这里，与批 E-4 之前逐字等价。 */
            !enabled -> "不使用 AI 模型（固定规则）"
            ready -> if (model.isNotBlank()) "模型智能体 · $model" else "模型智能体"
            else -> "模型后端已开 · 未登录（暂按不使用 AI 模型执行）"
        }
}

/**
 * 一次登录动作的验证结论（引擎实测两条通路后的原样回报）。
 *
 * studio 有**三种**取值，不是布尔：true / false / unknown（站点这次没回话）。
 * 把 unknown 压成 false 或 true 都是编事实——界面必须按字符串如实摆。
 */
data class StudioVerification(
    val loginHost: Boolean,
    /** true / false / unknown 的字符串原样。 */
    val studio: String,
) {
    val studioAccepted: Boolean?
        get() = when (studio) {
            "true" -> true
            "false" -> false
            else -> null
        }

    val studioLabel: String
        get() = when (studioAccepted) {
            true -> "Studio 接口已接受"
            false -> "Studio 接口不接受（401）"
            null -> "Studio 这次没回话（未知）"
        }

    val loginHostLabel: String
        get() = if (loginHost) "登录服务承认这枚会话" else "登录服务未确认"
}

/**
 * Studio 登录组件的实况（POST /studio/status 的 result 段，D3-D-041）。
 *
 * **开关与登录态是两件事**：enabled 说模型后端会不会被使用，ready 说有没有
 * 一枚可用的会话；两个都摆出来，界面不许把「关了开关」说成「掉线了」。
 * 这里没有 cookie、没有文件路径——引擎只交出这四个判断所需的摘要。
 */
data class StudioStatus(
    val enabled: Boolean,
    val ready: Boolean,
    val mode: String,
    val model: String,
    val source: String,
    val savedAt: Long,
    /** 会话被 Studio 接口接受过没有；null = 保存时站点没回话（未验证）。 */
    val verifiedStudio: Boolean?,
    val configProblem: String,
    val sessionProblem: String,
    /** 引擎有没有拿到会话文件路径（拿不到就登录不了，只能看）。 */
    val canPersist: Boolean,
) {
    val sourceLabel: String
        get() = when (source) {
            "sms" -> "短信验证码"
            "paste" -> "粘贴登录态"
            "" -> "—"
            else -> source
        }

    val verifiedLabel: String
        get() = when {
            !ready -> "—"
            verifiedStudio == true -> "Studio 接口已接受"
            verifiedStudio == false -> "Studio 接口曾拒绝（401）"
            else -> "未验证（站点这次没回话）"
        }

    /** 配置或会话文件读不出时的可读原因；空串 = 没有异常。 */
    val problem: String
        get() = configProblem.ifBlank { sessionProblem }
}

/** 发验证码的回执（账号已打码，不含完整号码）。 */
data class StudioSendResult(
    val sent: Boolean,
    val account: String,
    val cooldownMs: Int,
    val note: String,
)

/** 登录/粘贴登录态的回执：最新实况 + 两条通路的验证结论 + 一句诚实话。 */
data class StudioLoginResult(
    val status: StudioStatus,
    val verification: StudioVerification?,
    val note: String,
)

/** 站点模型目录的一项。 */
data class StudioModel(val id: String, val name: String, val isDefault: Boolean)

/** 模型目录：source=site 是站点列的；fallback 是内置兜底（界面不许冒充站点清单）。 */
data class StudioModels(val models: List<StudioModel>, val source: String, val note: String) {
    val fromSite: Boolean
        get() = source == "site"
}

/** Studio 组件的一次调用：契约失败是**结果**（HTTP 200 + ok:false），不是异常。 */
sealed class StudioOutcome<out T> {
    data class Success<T>(val value: T) : StudioOutcome<T>()

    data class Failure(val error: String) : StudioOutcome<Nothing>()
}

/**
 * 一次分析/追问的由谁生成（结果的 engine 段，T-AGENT-4）。
 *
 * 四种说法互不冒充：不使用 AI 模型（固定规则）/ Step Studio 模型 / OpenAI 兼容的真模型 / 真实插件。
 * 回落时 transport 仍是 local（真的由不使用 AI 模型跑的），同时带 fallbackReason——
 * 界面必须把「不使用 AI 模型」与「已回落：原因」一起显示，只说其一都是半句真话。
 *
 * 批 E-1 起，能力侧的模型循环也能由真模型驱动（engine.transport=openai_compatible）。
 * 这一支必须同时进 [label] 与 [isModel]：只加其一，界面就会把"模型自己挑的能力"
 * 说成"按预设顺序调用的"——那是措辞层冒充，不是行为错，但用户读到的是同一句假话。
 */
data class ExecutionEngine(
    val transport: String,
    val backend: String,
    val model: String,
    val fallbackReason: String,
    val note: String,
    val reportEngineId: String = "",
) {
    val label: String
        get() {
            val base = when {
                transport == "openai_compatible" -> if (model.isNotBlank()) "真模型 · $model" else "真模型（OpenAI 兼容）"
                transport == "studio" -> if (model.isNotBlank()) "模型智能体 · $model" else "模型智能体"
                transport == "local" -> "不使用 AI 模型（固定规则）"
                transport == "amoo_screen" -> "手机系统助手 AMOO（屏幕）"
                transport.isBlank() -> "未标注由谁生成"
                else -> "智能体插件（$transport）"
            }
            val engine = zcx.datainsight.platform.agent.ReportMaterialPolicy.label(reportEngineId)
            return if (engine.isBlank()) base else "$base · $engine"
        }

    /** 回落原因的中文说法；没有回落就是空串（界面不摆空标签）。 */
    val fallbackLabel: String
        get() = when (fallbackReason) {
            "" -> ""
            "needs_login" -> "已回落：未登录 Step Studio"
            "chat-failed" -> "已回落：模型通道失败"
            "timeout" -> "已回落：模型分析超时"
            "no_tools" -> "已回落：没有可调用的分析能力"
            "studio-not-ready" -> "已回落：模型通道未就绪"
            "model-invalid-report" -> "已回落：模型正文未形成可交付报告"
            zcx.datainsight.platform.agent.ReportMaterialPolicy.REASON -> "已切换：正文材料使用经典综述"
            // 真模型通道（批 E-1）的 slug 带 real- 前缀：缺的东西与 Studio 那条不同，
            // 共用的 "needs_login" 会把"环境变量里没凭据"说成"未登录 Step Studio"。
            "real-needs_login" -> "已回落：真模型凭据缺失"
            "real-invalid_params" -> "已回落：真模型配置读不出"
            else -> "已回落：$fallbackReason"
        }

    /** 这段产出是否真的由模型驱动（决定「自己挑能力」还是「按预设顺序调用」的文案）。 */
    val isModel: Boolean
        get() = transport == "studio" || transport == "openai_compatible"
}

/**
 * 能力在界面里的落位（引擎声明的 surface 字段）。
 *
 * - catalog：进能力目录，用户逐条点得开；
 * - builtin：收进系统内置功能（数据进出类四条），不再单独摆卡片，减少界面冗余；
 * - agent：智能体自己用的工具（出报告 / 追问），由智能体在分析过程中自动调用。
 */
object Surfaces {
    const val CATALOG = "catalog"
    const val BUILTIN = "builtin"
    const val AGENT = "agent"
}

/**
 * 参数说明：契约里参数描述是「作用 / 缺省处理 / 例值」三段式，
 * 这里按段解析出来，界面分层显示——原文照抄读起来是一坨。
 */
data class ParamDoc(
    val purpose: String,
    val fallback: String,
    val example: String,
)

/** 一条能力声明（/search 的一项）。 */
data class AbilityDescriptor(
    val method: String,
    val description: String,
    val keywords: List<String>,
    val params: List<ParamSpec>,
    val timeoutSeconds: Int,
    val execType: String,
    val confirmRequired: Boolean,
    /** 能力自己声明的中文名（界面卡片标题）；引擎没声明就退回方法名。 */
    val displayName: String = "",
    /** 能力在界面里的落位（catalog / builtin / agent）；引擎没声明就当目录能力。 */
    val surface: String = Surfaces.CATALOG,
    /**
     * 风险等级（D5-T-197，从 dsh-go 引进的三级体系）：low / medium / high。
     * 引擎没声明时从 confirmRequired 推：true → "medium"，false → "low"。
     * low=不需确认；medium=需 confirm=true；high=需 confirm=true 且 confirmId 匹配资源编号。
     */
    val riskLevel: String = "low",
) {
    /** 命名空间：insight / stragent / ……，用来给目录分组。 */
    val namespace: String
        get() = method.substringBefore('_')

    /** 卡片标题：优先用引擎声明的中文名，没有就退回方法名（不编名字）。 */
    val title: String
        get() = displayName.ifBlank { method }

    /** 这条能力是否需要某种程度的确认（medium 或 high 都算）。 */
    val needsConfirmation: Boolean
        get() = riskLevel == "medium" || riskLevel == "high" || confirmRequired

    /** 高危操作（riskLevel=high）需要用户亲手写出资源编号才放行。 */
    val isHighRisk: Boolean
        get() = riskLevel == "high"

    /** 描述里的第一句（到句号为止）——卡片上给一行人话。 */
    val summary: String
        get() {
            val cut = description.indexOf('。')
            return if (cut > 0) description.substring(0, cut + 1) else description
        }

    /**
     * 首句之外的正文（详情页展开后看的就是它）。
     *
     * 首句已经当标题用了，正文再从首句开头就重复一遍——所以这里扣掉。
     */
    val detail: String
        get() = description.removePrefix(summary).trim()
}

/** 一个参数（由能力的 inputSchema 自动生成，界面据此画表单）。 */
data class ParamSpec(
    val name: String,
    val type: String,
    val required: Boolean,
    val doc: ParamDoc,
    val enumValues: List<String>,
    /** 上游 enumTitles：「值 → 中文名」，只给界面显示用；值仍是 enumValues 里的 id。 */
    val enumTitles: Map<String, String> = emptyMap(),
    /** 引擎声明的中文名（inputSchema 的 title）；没有就留空，界面不编名字。 */
    val title: String = "",
    /** 引擎声明的默认值（inputSchema 的 default）；没有就留空。 */
    val defaultValue: String = "",
) {
    /** 是否是"贴一段长文本"的参数（表格文本、CSV 这类）。 */
    val isLongText: Boolean
        get() = name == "csv" || type == "array" || type == "object"

    /** 界面标签：优先用引擎声明的中文名，没有就退回参数名。 */
    val label: String
        get() = title.ifBlank { name }
}

/** 一次 /exec 的结果：契约失败也是 HTTP 200，所以失败是**一种结果**而不是异常。 */
sealed class ExecOutcome {
    data class Success(val result: org.json.JSONObject) : ExecOutcome()

    data class Failure(val error: String) : ExecOutcome()
}

/** 引擎调用失败：连不上、响应不是 JSON、或形状不对。 */
class EngineException(message: String, cause: Throwable? = null) : Exception(message, cause)

/** 数据集摘要（insight_list_datasets 的一项）。 */
enum class DatasetContentKind(val label: String) {
    TABLE("表格"),
    PROSE("正文"),
    MIXED("混合材料"),
}

data class DatasetSummary(
    val datasetId: String,
    val name: String,
    val rows: Int,
    val columns: Int,
    val importedAt: Long,
    val hasTime: Boolean,
    /** 导入时的源格式（csv / xlsx / docx…）；旧引擎没有就留空，界面不标注。 */
    val format: String = "",
    /** 源文件名（只记文件名，不记路径）；旧引擎没有就留空。 */
    val sourceName: String = "",
    /** T1b：正文记录的字数；0 = 表格记录。界面据此分流到文本阅读页，不靠"0 行"猜。 */
    val proseChars: Int = 0,
    /** 源文件里的表格张数（上传文件时有值；旧记录/粘贴为 0 → 界面回退旧口径）。 */
    val tableCount: Int = 0,
    /** 源文件里的图片张数（光栅 + 矢量）；0 = 无图片或旧记录。 */
    val imageCount: Int = 0,
    /** 交给 OCR 的图片张数（光栅图，受上限约束）。 */
    val ocrImageCount: Int = 0,
) {
    val contentKind: DatasetContentKind
        get() = when {
            proseChars > 0 && rows > 0 -> DatasetContentKind.MIXED
            proseChars > 0 -> DatasetContentKind.PROSE
            else -> DatasetContentKind.TABLE
        }
}

/**
 * 一个智能体档案（/search 的 agents 段）。
 *
 * 档案由**插件清单声明**，宿主与客户端都不写死「有哪些智能体」——
 * 插件换了档案，这里自动跟着变（一切皆插件的第一层落法）。
 *
 * 工具面口径（D3-D-047）：`tools` 是**唯一权威**，`focus` 是引擎出口上由它派生的展示字段
 * （老清单没声明 tools 时引擎才把 focus 当权威）。客户端一律读 [toolFace]，
 * 不再直接读 focus——否则清单同时写两个字段时，界面会和引擎的执行序列读出两个答案。
 *
 * `kind` 用来分组/标注类别；`systemPrompt`/`model`/`temperature`/`maxSteps` 客户端**不解析**：
 * 界面上没有要显示它们的地方，解析了就是「客户端也存了一份没人用的权威」。
 * （model/temperature 是**声明位不是实况**，显示出来反而会误导「这一轮跑了某个模型」——
 * 由谁生成实况只由 engine 字段说话，见 AgentReport。）
 */
data class AgentProfile(
    val id: String,
    val name: String,
    val summary: String,
    /** 【兼容位】引擎派生的展示列表；新清单里它逐字等于 tools。 */
    val focus: List<String>,
    /** 出报告的能力方法名。 */
    val reportMethod: String,
    /** 继续追问的能力方法名。 */
    val followupMethod: String,
    val pluginId: String,
    val pluginName: String,
    val transport: String,
    /** 工具面唯一权威（档案声明的 tools）；空表示这档案没升级，退回 focus。 */
    val tools: List<String> = emptyList(),
    /** 类别（report / followup / review / editorial），来自清单声明，不在客户端猜。 */
    val kind: String = "",
) {
    /** 有没有可用的报告入口（没有就不该在界面上给「开始分析」）。 */
    val canReport: Boolean
        get() = reportMethod.isNotEmpty()

    /** 界面唯一该读的工具面：tools 优先，没声明才退回 focus（与引擎 agentTools() 同一条规则）。 */
    val toolFace: List<String>
        get() = if (tools.isNotEmpty()) tools else focus

    /** 类别的中文标签；未登记的类别原样显示声明值，空则不显示（不硬归类、不编标签）。 */
    val kindLabel: String
        get() = when (kind) {
            "report" -> "报告类"
            "followup" -> "追问答疑"
            "review" -> "语义审查"
            "editorial" -> "编辑部"
            "" -> ""
            else -> kind
        }
}

/** 智能体调用轨迹里的一步（它自己调的能力，用户没有手动触发）。 */
data class AgentStep(
    val index: Int,
    val method: String,
    /** 该能力的中文名（引擎声明的 displayName）。 */
    val label: String,
    val ok: Boolean,
    val ms: Int,
    val detail: String,
    val error: String,
)

/** 一次自动分析的产出：报告正文 + 调用轨迹 + 降级实况。 */
/**
 * 报告要点卡：先给结论、再给证据（D3-D-049）。
 *
 * 由引擎从**本轮已算出的能力返回**提炼（没有第二次能力调用），客户端只负责排版；
 * 引擎没算到的主题不会出现在这里，客户端也不许自己补一张"看起来正常"的卡。
 */
data class ReportHighlight(
    val title: String,
    val detail: String,
    /** info / warn / good / neutral；认不出的值按 neutral 画，不猜语义。 */
    val tone: String = "info",
)

/**
 * 一个质量维度的三态（P1-6，DAMA 口径的裁剪版）。
 *
 * - pass：本轮算出了证据，且没有缺口；
 * - gap：算出了缺口（缺失/重复），detail 说清是哪一列；
 * - unchecked：**没有证据**——没查就是没查，绝不当成"没问题"。
 *
 * 引擎只交这三种取值；认不出的值按 unchecked 画（不猜成通过）。
 */
data class QualityDimension(
    val key: String,
    val label: String,
    val status: String,
    val detail: String,
) {
    val statusLabel: String
        get() = when (status) {
            "pass" -> "通过"
            "gap" -> "有缺口"
            "unchecked" -> "未检查"
            else -> "未检查"
        }

    val checked: Boolean
        get() = status == "pass" || status == "gap"
}

/**
 * 报告内嵌图（P1-7）：引擎给点，客户端只画。
 *
 * points 与正文的数字同源（都来自本轮能力返回）；引擎没算出可画的点就不会有这个对象。
 */
data class ReportChart(
    val id: String,
    val title: String,
    val series: ChartSeries,
)

/** 一次追问可见的列画像（列角色确认用，P1-2）：只带界面要显示的字段。 */
data class ColumnChoice(
    val name: String,
    val type: String,
    val distinct: Int?,
    val missing: Int,
) {
    /** 类型的界面说法；认不出的原样显示（不硬归类）。 */
    val typeLabel: String
        get() = when (type) {
            "number" -> "数值"
            "text" -> "文本"
            else -> type.ifBlank { "未知" }
        }

    /** 一行补充说明：取值基数 / 缺失。 */
    val note: String
        get() {
            val parts = ArrayList<String>()
            distinct?.let { parts.add("取值 $it") }
            if (missing > 0) parts.add("缺失 $missing")
            return parts.joinToString("，")
        }
}

/** 模型循环的一轮形状（回合回痕，不含正文）：给 steps-exhausted 一类停因归因用。 */
data class LoopTurnShape(
    val steps: Int = 0,
    val maxSteps: Int = 0,
    val toolCalls: Int = 0,
    val failedCalls: Int = 0,
    val repairs: Int = 0,
    /** tool / repair / refused / finish / 空串（旧引擎）。 */
    val lastTurn: String = "",
    val lastTurnLabel: String = "",
)

/**
 * 模型路径的循环实况（T-AGENT-5）：停因、写作审计三态、步数预算与回合形状。
 *
 * 解析纪律同报告字段：**认不出就留空/留原值**——审计状态只认 passed/failed/skipped，
 * 引擎将来新增的值原样带回来，界面标注为"未知"，不替它猜成通过。
 */
data class ModelLoop(
    val stopReason: String = "",
    val auditStatus: String = "",
    val steps: Int = 0,
    val maxSteps: Int = 0,
    val repairs: Int = 0,
    /** 本机测得的这一轮耗时；0 = 没测（旧引擎/旧历史），界面不写成 0 ms。 */
    val elapsedMs: Long = 0,
    val qualityNotes: List<String> = emptyList(),
    val turnShape: LoopTurnShape? = null,
)

data class AgentReport(
    val agentId: String,
    val agentName: String,
    val datasetId: String,
    val datasetName: String,
    val goal: String,
    val report: String,
    val steps: List<AgentStep>,
    val calls: Int,
    val failed: Int,
    val degraded: Boolean,
    val generatedAt: String,
    /**
     * 这轮分析用的设定（参数名 → 取值，如 industry=零售）。
     * 由报告能力声明、引擎回显；追问重跑时原样带回去，设定不丢。
     */
    val brief: Map<String, String> = emptyMap(),
    /** 引擎据此生成的提示词（交给智能体的原文）；旧引擎没有就留空。 */
    val prompt: String = "",
    /** 由谁生成说明（不使用 AI 模型 / 模型；回落时含原因）；旧引擎没有就为 null（界面如实说未标注）。 */
    val engine: ExecutionEngine? = null,
    /** 报告抬头（执行口径）；旧引擎没有就留空，界面退回用 report 全文。 */
    val reportHeader: String = "",
    /** 报告正文（结论与证据）；旧引擎没有就留空。 */
    val reportBody: String = "",
    /** 思考、推理、解析步骤、提示词与调试信息；只供折叠查看，不进入正文。 */
    val diagnostics: String = "",
    /** 结论要点卡；旧引擎或模型路径没有就给空列表（界面不摆要点区，不自行提炼）。 */
    val highlights: List<ReportHighlight> = emptyList(),
    /** 本轮实际使用的列角色（metric / dimension / secondDimension / dateColumn）。 */
    val roles: Map<String, String> = emptyMap(),
    /** auto（自动挑选）/ user（用户确认）；旧引擎为空串（界面不标注来源）。 */
    val rolesSource: String = "",
    /** 质量四维三态；旧引擎没有就给空列表（界面不摆质量区）。 */
    val quality: List<QualityDimension> = emptyList(),
    /** 报告内嵌图的数据；旧引擎没有就给空列表。 */
    val charts: List<ReportChart> = emptyList(),
    /** 模型循环实况；不使用 AI 模型路径与旧引擎为 null（界面如实说"审计未跑"）。 */
    val loop: ModelLoop? = null,
    /**
     * 本仓侧的数字回溯裁决（批 CO-2 加的第 23 格）：进程内那条路径由 `verifyReport` 现算，
     * `null` = 这条路径没交出裁决（Node 路径与旧历史都是 null）。
     *
     * 口径同 `ProvenanceVerdict`：**没有可核对的数 ⇒ SKIPPED，不许报 PASSED**；
     * 所以读侧不许把 null 与 skipped 折成"通过"，也不许把两者当同一件事。
     */
    val provenance: zcx.datainsight.platform.agent.ProvenanceVerdict? = null,
    /** 进程内报告的语义口径块；旧引擎/旧历史没有时为 null，生成闸只对进程内报告强制要求。 */
    val semanticContext: zcx.datainsight.platform.agent.SemanticContext? = null,
    /** 结构化数字证据状态；null = 旧路径未交出，不许读成通过。 */
    val evidence: zcx.datainsight.platform.evidence.ReportEvidenceSummary? = null,
) {
    /** 成功了几步。 */
    val succeeded: Int
        get() = (calls - failed).coerceAtLeast(0)

    /** 标题行：「智能体名 · 数据集名」。 */
    val headline: String
        get() = if (datasetName.isNotEmpty()) "$agentName · $datasetName" else "$agentName · $datasetId"
}

/** 一次追问的答复（接着上一轮分析，不额外调能力）。 */
data class AgentAnswer(
    val agentId: String,
    val agentName: String,
    val datasetId: String,
    val datasetName: String,
    val question: String,
    val answer: String,
    /** 是否复用了刚才那轮分析结果（true = 没重算）。 */
    val reused: Boolean,
    /** 是否重跑了一遍分析（缓存没有，重算了）。 */
    val rerun: Boolean,
    val calls: Int,
    val failed: Int,
    val generatedAt: String,
    /** 那次分析的由谁生成（追问复用的是分析结果，由谁生成随结果一起带出；旧引擎为 null）。 */
    val engine: ExecutionEngine? = null,
    /** 本答复的结构化证据状态；无法绑定数字时为 Insufficient，不冒充 Verified。 */
    val evidence: zcx.datainsight.platform.evidence.ReportEvidenceSummary? = null,
    /** 本回合的「本轮窗」行（T-MODEL-HEADER-SCOPE-2）：台账与进程内计数两本账现数；读不出为 null。 */
    val usageLine: String? = null,
    /** 模型原始稿或净化掉的过程内容；只供折叠查看，不进入回答正文。 */
    val diagnostics: String = "",
)

/** /search 的一次结果：能力清单 + 智能体档案（引擎一次交全，客户端不用再问一轮）。 */
data class SearchResult(
    val abilities: List<AbilityDescriptor>,
    val agents: List<AgentProfile>,
)

/** 内置功能「导出表格」的产出：表格文本 + 建议文件名。 */
data class ExportResult(
    val filename: String,
    val csv: String,
    val rows: Int,
    val columns: Int,
)
