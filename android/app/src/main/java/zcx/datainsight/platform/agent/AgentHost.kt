package zcx.datainsight.platform.agent

import com.stragent.agent.plugin.PluginCapability
import com.stragent.agent.plugin.PluginRequest
import com.stragent.agent.plugin.PluginResponse
import com.stragent.agent.PluginRegistry
import com.stragent.agent.AgentEngine
import com.stragent.agent.plugin.StrAgentHost
import com.stragent.agent.plugin.StrAgentHostContext
import com.stragent.agent.plugin.StrAgentPlugin
import com.stragent.core.ai.BodyDelta
import com.stragent.core.ai.ChapterProgress
import com.stragent.core.ai.ChatResult
import com.stragent.core.ai.ChatTurn
import com.stragent.core.ai.askFollowup
import com.stragent.core.ai.InsightResult
import com.stragent.core.brief.buildReportEvidenceBrief
import com.stragent.core.csv.Csv
import com.stragent.core.dataset.Dataset
import com.stragent.core.dataset.datasetFromParsed
import com.stragent.core.ports.LlmClient
import com.stragent.core.report.ReportLib
import com.stragent.core.verify.VerificationResult
import com.stragent.core.verify.verifyReport
import kotlinx.serialization.json.JsonObject
import zcx.datainsight.platform.context.ContextEnvelope
import zcx.datainsight.platform.context.CoreContextMapper
import java.io.File

/**
 * 溯源裁决的三档（本仓口径，C-040）：没有可核对的数 ⇒ [SKIPPED]，不许报 [PASSED]。
 *
 * `words` 是给用户看的那句说法，**只在这里定义一份**：界面与归档都读它，
 * 免得两处各写一遍后"没核对过"与"核对通过"在某个界面上被说成同一句话。
 */
enum class ProvenanceVerdict(val key: String, val words: String) {
    PASSED("passed", "已逐条回溯：正文里的数字都能对回这张表"),
    FAILED("failed", "有对不上的数：以正文与本表为准，逐条核对下列位置"),
    SKIPPED("skipped", "没有可核对的数（不代表通过）"),
}

/**
 * 进程内跑一轮的产出：既给得出手工摘要的那几个字段，也给得出**报告卡视图**。
 *
 * `view` 必须在场才有理由：`ReportView` 是 InsightResult→报告卡的唯一映射处，如果这里只交出
 * `report` 字符串，编排层要拼出卡片就得**自己再折算一次**——那就是第二套权威（决策 D-11② 同纪律）。
 */
data class AgentRunResult(
    val datasetName: String,
    val rows: Int,
    val report: String,
    val engineId: String,
    val gateFailed: Boolean,
    val verification: VerificationResult,
    val view: ReportCardView,
    /** core 自报的逐 step 轨迹（只取计数与停因，不把 thought 原文摊到界面）。 */
    val agentTrace: List<JsonObject> = emptyList(),
    /** 本机测得的这一轮耗时；不参与任何预算决策。 */
    val elapsedMs: Long = 0,
    /** review 缝的确定性复核结果；模型路径生成后自动执行。 */
    val review: AgentReviewResult? = null,
) {
    val verdict: ProvenanceVerdict get() = provenanceVerdict(verification)
}

internal fun provenanceVerdict(v: VerificationResult): ProvenanceVerdict = when {
    v.checked == 0 -> ProvenanceVerdict.SKIPPED
    v.unsourced.isEmpty() && v.formula.isEmpty() && v.arithmetic.isEmpty() &&
        v.relations.isEmpty() && v.fields.isEmpty() -> ProvenanceVerdict.PASSED
    else -> ProvenanceVerdict.FAILED
}

data class AgentProgress(
    val phase: String,
    val done: Int = 0,
    val total: Int = 0,
    val title: String = "",
    val trace: RunTrace = RunTrace(),
) {
    fun wording(): String {
        val phaseLabel = when (phase) {
            "analyzing" -> "正在分析"
            "agent" -> "智能体执行"
            "tool" -> "工具调用"
            else -> phase
        }
        return if (total > 0 && title.isNotBlank()) "$phaseLabel · 第 $done/$total 章：$title" else phaseLabel
    }
}

/**
 * 进程内 str-agent 的宿主组装（T-AGENT-CORE-1 P0）：四端口 → [StrAgentHostContext] → 装载 [StrAgentPlugin]。
 *
 * 目录布局全部在 [root] 之下（应用私有目录）：`prefs/`、`kv/`、`plugins/`、`checkpoints/`。
 */
data class AgentFollowupRequest(
    val dataset: Dataset,
    val history: List<ChatTurn>,
    val question: String,
    val model: String,
    val cancelSignal: () -> Boolean = { false },
    val context: ContextEnvelope? = null,
)

/** review 缝的稳定宿主结果；字段与 str-agent 声明式 review 回执一一对应。 */
data class AgentReviewResult(
    val checked: Int,
    val briefNumbers: Int,
    val unsourced: List<String>,
    val formula: List<String>,
    val arithmetic: List<String>,
    val relations: List<String>,
    val fields: List<String>,
    val passed: Boolean,
)

class AgentHost(
    root: File,
    private val llm: LlmClient,
    onBody: ((BodyDelta) -> Unit)? = null,
    onProgress: ((String, ChapterProgress?) -> Unit)? = null,
) {
    private val plugin = StrAgentPlugin()
    internal val checkpointDir = File(root, "checkpoints").apply { mkdirs() }
    /** 提到属性上：追问要同一个 `PrefsStore`（CT-1-d）。原来它只在内联处出现一次，抄两遍就是两处权威（C-036）。 */
    private val prefsStore = FilePrefsStore(File(root, "prefs"))
    private val host = StrAgentHost(
        StrAgentHostContext(
            llm = llm,
            prefs = prefsStore,
            kv = FileDatasetStore(File(root, "kv")),
            pluginDir = File(root, "plugins").apply { mkdirs() },
            progressListener = onProgress,
            /* 正文增量（排期 §三② 第 6 步）：上游把流式挂在**宿主上下文**上而不是调用参数上，
             * 不交这一半就等于引擎走单次通道（`PluginContract.kt:52` 明写 null = 请求形态都不改），
             * `ChapterStream` 就成了没人喂的纯逻辑。回调在引擎线程上到，调用方自己保证攒串安全。 */
            bodyListener = onBody,
            checkpointDir = checkpointDir,
        ),
    )

    init { host.load(plugin) }

    /**
     * core 此刻声明的能力面（批 CT-1-e）：`id / kind / description` 三格都是上游清单里的原话。
     * 目录卡靠它现读，**不抄名单**；只交 id 的那一支保留给既有测试与调用方，两者同源不各读一遍。
     */
    fun capabilities(): List<PluginCapability> = host.capabilities()

    fun capabilityIds(): List<String> = capabilities().map { it.id }

    /** 当前可承接的报告引擎：单 Agent 与编辑部都从上游注册表现读，不写死名单。 */
    fun reportEngines(): List<String> = plugin.registryOf.list()
        .filter { it.kind == "report" || it.kind == "editorial" }
        .map { it.id }

    /** 通用声明式入口：manifest / capabilities / list-plugins / report / followup / review。 */
    fun invoke(request: PluginRequest): PluginResponse = plugin.invoke(request)

    /** review 缝：对给定报告做确定性复核，不调用模型。 */
    fun review(dataset: Dataset, report: String): AgentReviewResult {
        val response = invoke(PluginRequest("review", mapOf("dataset" to dataset, "report" to report)))
        if (!response.ok) throw IllegalStateException(response.error ?: "str-agent review 失败")
        fun strings(key: String): List<String> = (response.payload[key] as? List<*>)
            ?.mapNotNull { it?.toString() }.orEmpty()
        return AgentReviewResult(
            checked = (response.payload["checked"] as? Number)?.toInt() ?: 0,
            briefNumbers = (response.payload["briefNumbers"] as? Number)?.toInt() ?: 0,
            unsourced = strings("unsourced"),
            formula = strings("formula"),
            arithmetic = strings("arithmetic"),
            relations = strings("relations"),
            fields = strings("fields"),
            passed = response.payload["passed"] as? Boolean ?: false,
        )
    }

    companion object {
        /**
         * 只读 core 的能力**声明**（批 CT-1-e）：声明来自插件清单（`StrAgentPluginManifest.provides`
         * ← 上游 `STR_AGENT_CONTRIBUTE_SEAMS`），**不需要模型端口，也不需要起宿主**。
         *
         * 为什么不走 `AgentHost(...)`：造宿主就得给它一个端口，而"给占位端口"正是 CW-2 那把锁
         * 禁止的形状（它防的是分析那一路绕过 `clientFor`、让 plan 与实跑客户端不同源）。
         * 读一份清单不该为了凑形状去造一个真客户端，也不该去碰那把锁——所以这一格走清单。
         * 运行时视图（真装载了哪些插件）仍由实例的 [capabilities] 供，两者同源于一份清单。
         */
        fun declaredCapabilities(): List<PluginCapability> = StrAgentPlugin().capabilities()

        /** 只读内置报告引擎；不需要模型端口，用于界面在启动时列出可选项。 */
        fun declaredReportEngines(): List<String> = PluginRegistry(null).list()
            .filter { it.kind == "report" || it.kind == "editorial" }
            .map { it.id }
    }

    /** 与 str-agent 产线同形（`stats/Analysis.kt` 的 datasetOf）：解析 → 超 10K 行按确定性抽样收窄 → 成 Dataset。 */
    fun datasetOf(name: String, csvText: String, importedAt: Long): Dataset =
        datasetFromParsed(name, importedAt, Csv.limitRows(Csv.parseDelimited(csvText)))

    private fun selectedEngineOverrides(
        overrides: Map<String, String>,
        engineId: String?,
        localBrief: Boolean,
    ): Map<String, String> = when {
        localBrief -> overrides + (ReportMaterialPolicy.ENGINE_KEY to AgentEngine.CLASSIC)
        engineId.isNullOrBlank() -> overrides
        else -> overrides + (ReportMaterialPolicy.ENGINE_KEY to engineId)
    }

    /** [styleOverrides]：`analysis.industry/reportType/style/depth/audience/requirements`（契约 v1 §3）；空 = 用 prefs 里的值。 */
    @Suppress("LongParameterList")
    fun report(
        dataset: Dataset,
        styleOverrides: Map<String, String> = emptyMap(),
        cancelSignal: () -> Boolean = { false },
        context: ContextEnvelope? = null,
        engineId: String? = null,
        localBrief: Boolean = false,
    ): AgentRunResult {
        val started = System.currentTimeMillis()
        val effectiveOverrides = if (localBrief) LocalReportPolicy.forceOverrides(styleOverrides) else styleOverrides
        val selected = selectedEngineOverrides(effectiveOverrides, engineId, localBrief)
        val requestedEngine = if (localBrief) {
            AgentEngine.CLASSIC
        } else {
            selected[ReportMaterialPolicy.ENGINE_KEY] ?: AgentEngine.getEngineId(prefsStore)
        }
        val routedOverrides = ReportMaterialPolicy.route(dataset, requestedEngine, selected)
        val generated: InsightResult = plugin.generateInsight(
            dataset, useWeb = false, cancelSignal = cancelSignal,
            styleOverrides = ReportWritingPolicy.merge(routedOverrides),
            context = context?.let(CoreContextMapper::toCore),
        )
        val result = if (ReportMaterialPolicy.routed(dataset, requestedEngine, selected)) {
            generated.copy(engineFallback = true, engineFallbackReason = ReportMaterialPolicy.REASON)
        } else {
            generated
        }
        val elapsedMs = System.currentTimeMillis() - started
        val typeId = effectiveOverrides[ReportLib.TYPE_PREF_KEY] ?: ReportLib.getReportType(prefsStore).id
        val length = ReportLengthPolicy.enforce(typeId, result.report)
        val brief = buildReportEvidenceBrief(dataset)
        val verification = verifyReport(length.text, brief)
        val reviewResult = review(dataset, length.text)
        val gateFailed = if (localBrief) {
            LocalReportPolicy.gateFailed(verification, reviewResult, result.qualityNotes)
        } else {
            result.gateFailed || length.truncated
        }
        val localNotes = if (localBrief) {
            buildList {
                addAll(result.qualityNotes)
                LocalReportPolicy.gateNote(verification)?.let(::add)
                if (length.truncated) add("本地简略报告超过篇幅上限，已按句读收短")
            }
        } else {
            result.qualityNotes
        }
        val reviewOutcome = if (localBrief) {
            reviewResult.copy(passed = !gateFailed)
        } else {
            reviewResult
        }
        val viewResult = if (localBrief) result.copy(gateFailed = gateFailed, qualityNotes = localNotes) else result
        return AgentRunResult(
            datasetName = dataset.name,
            rows = dataset.rows.size,
            report = length.text,
            engineId = result.engineId,
            gateFailed = gateFailed,
            verification = verification,
            view = ReportView.of(viewResult, provenanceVerdict(verification)),
            agentTrace = result.agentTrace,
            elapsedMs = elapsedMs,
            review = reviewOutcome,
        )
    }

    /**
     * 追问（CT-1-d）：接 core 的顶层 `askFollowup`。
     *
     * 两条如实口径写在这里而不是藏在调用方：
     *  · core 明写「不感知 agent 存在」（`Followup.kt:96` 上方注释），所以这一路走的是**经典流水线**，
     *    不经 agent 工具循环 ⇒ 界面只能说"按经典流水线追问"，不许沿用"由智能体自己挑能力"；
     *  · 返回 `ChatResult.content` 是整份答复，**没有增量** ⇒ 这一路不假装逐字流式。
     * `gateFailed` / `gateIssues` / `truncated` 原样透出，由界面与归档各自如实说（与报告那路的门禁并列不折一档）。
     */
    fun followup(request: AgentFollowupRequest): ChatResult = askFollowup(
        llm = llm,
        prefs = prefsStore,
        dataset = request.dataset,
        history = request.history,
        question = request.question,
        model = request.model,
        cancelSignal = request.cancelSignal,
        context = request.context?.let(CoreContextMapper::toCore),
    )

    fun close() = host.list().map { it.manifest.id }.forEach(host::unload)
}
