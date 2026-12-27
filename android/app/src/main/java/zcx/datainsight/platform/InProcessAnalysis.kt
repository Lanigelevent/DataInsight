package zcx.datainsight.platform

import com.stragent.core.ai.ChatResult
import com.stragent.core.ai.ChatTurn
import com.stragent.core.dataset.Dataset
import com.stragent.core.verify.verifyReport
import zcx.datainsight.platform.agent.AgentFollowupRequest
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.AmooNarrationPrompt
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.ColumnRoles
import zcx.datainsight.platform.agent.DeterministicNarration
import zcx.datainsight.platform.agent.FactFollowup
import zcx.datainsight.platform.agent.FactLedger
import zcx.datainsight.platform.agent.FactLedgerBuilder
import zcx.datainsight.platform.agent.LocalReportPolicy
import zcx.datainsight.platform.agent.ModelChannels
import zcx.datainsight.platform.agent.ProvenanceVerdict
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.evidence.ReportEvidenceBuilder
import zcx.datainsight.platform.evidence.ReportEvidenceSummary
import zcx.datainsight.platform.agent.provenanceVerdict
import zcx.datainsight.platform.context.ContextEnvelope

/** 一份数据集在引擎侧的标识（编排层不自己拼字符串，也不自己猜时间）。 */
data class DatasetMeta(val name: String, val importedAt: Long)

/** 一次进程内分析的输入：通道选择与就绪度由调用方交进来——本层不读 prefs、不碰引擎。 */
data class InProcessRequest(
    val datasetId: String,
    val chosen: Channel?,
    val readiness: ChannelReadiness,
    val ctx: InProcessRunContext,
    /** MA-2.1 显式上下文契约；null = 既有调用零行为差异。 */
    val context: ContextEnvelope? = null,
    /** str-agent 报告引擎 id；null = 使用上游默认选择。 */
    val engineId: String? = null,
    /** 协作式取消（排期 §三② 第 7 步）：由调用方给一个"这一轮按没按停止"的读口，本层不自造状态。 */
    val cancel: () -> Boolean = { false },
)

/**
 * 三态产出：界面对每一态的说法不同，**不许把 Unavailable 折成失败，也不许把 Narrated 说成模型结论**。
 *
 * 批 CO-2 那一阵只有 `Narrated` 可能出现（决策 S1：没有通道选择面，`chosen` 恒为 null）。
 * **批 CW-2 起这条路真的会选通道**：`chosen` 由接入面读进来、四个就绪度生产者各有出处，
 * 所以 `Modelled` 从今天起是可达分支，不再是"留着假装接好了"的空壳——
 * 但它要真跑起来仍需用户填过 Key（没 Key 就落回 `Narrated` 并点名缺哪一样）。
 */
sealed class InProcessOutcome {
    data class Narrated(val report: AgentReport) : InProcessOutcome()
    data class Modelled(val report: AgentReport) : InProcessOutcome()
    data class Unavailable(val reason: String) : InProcessOutcome()
}

/**
 * 进程内这一路的编排（决策 B 路 / D-15）。
 *
 * 数据来源仍**以引擎为唯一权威**：行由 `csvOf` 只读取回，交给 [AgentHost.datasetOf] 造 core 的
 * `Dataset`。本仓那份 `DatasetSandbox` 今天还没被应用实例化，**不在这里提前双写**——两份存储各自
 * 成为权威，比这条路慢更糟。CT 退役 Node 时把 `csvOf` 换成沙盒读取，是一次有名字的迁移。
 *
 * ⚠ `datasetOf` 内含 `Csv.limitRows`：超过 1 万行按确定性抽样收窄。所以两路对同一份大表的
 * **关键数字天然可能不同**，那是 core 的口径不是缺陷：对照读数要用 ≤1 万行的样本，
 * 而且这层差异要让读者看得出来，不许只记在开发笔记里。
 */
class InProcessAnalysis(
    private val host: AgentHost,
    private val datasetOf: (String) -> Dataset?,
    /** T-AMOO-NARRATE-1：只对 `FactNarration(AMOO)` 使用——给 prompt、拿回叙述；null = 不接。 */
    private val narration: ((String) -> String?)? = null,
) {
    constructor(
        host: AgentHost,
        csvOf: (String) -> String?,
        metaOf: (String) -> DatasetMeta?,
        narration: ((String) -> String?)? = null,
    ) : this(host, datasetLoader@{ id ->
        val csv = csvOf(id)
        val meta = metaOf(id)
        if (csv == null || meta == null) null else host.datasetOf(meta.name, csv, meta.importedAt)
    }, narration)

    fun run(request: InProcessRequest): InProcessOutcome {
        val plan = ModelChannels.plan(request.chosen, request.readiness)
        val dataset = datasetOf(request.datasetId)
            ?: return InProcessOutcome.Unavailable("这份数据在本机沙箱取不回原始行或正文，进程内这一路没有可分析的材料。")
        val ledger = FactLedgerBuilder.build(dataset, ColumnRoles())
        val materialCtx = request.ctx.copy(
            proseChars = dataset.text?.totalChars ?: 0,
            segmentCount = dataset.text?.segments?.size ?: 0,
            reportEngineId = request.engineId,
        )
        return when (plan) {
            is ChannelPlan.Deterministic -> narrated(plan.reason, dataset, ledger, materialCtx)
            is ChannelPlan.FactNarration -> {
                if (plan.channel == Channel.AMOO && narration != null) {
                    amooNarrated(dataset, ledger, materialCtx)
                } else {
                    narrated(factNarrationReason(plan.channel), dataset, ledger, materialCtx)
                }
            }
            is ChannelPlan.Classic -> modelled(dataset, ledger, materialCtx, request.cancel, request.context)
        }
    }

    private fun narrated(
        reason: String?,
        dataset: Dataset,
        ledger: FactLedger,
        ctx: InProcessRunContext,
    ): InProcessOutcome {
        val narrated = DeterministicNarration.forMaterial(dataset, reason)
        val identity = DatasetIdentity(ctx.datasetId, ctx.datasetDigest)
        val evidence = ReportEvidenceBuilder.deterministic(dataset, identity, ledger)
        val report = InProcessReports.narrated(narrated, ledger, ctx, reason, evidence)
        return SemanticReportGate.problem(report)?.let { InProcessOutcome.Unavailable("报告生成被语义校验闸拒绝：$it") }
            ?: InProcessOutcome.Narrated(report)
    }

    /**
     * T-AMOO-NARRATE-1（2026-12-05，用户拍板「沿用现有版式」）：概览交给 AMOO 写，数字/异常/趋势
     * 仍走事实账本；任何一步不成（异常、空白、数字核验 FAILED）都回落到确定性叙述并写明原因。
     */
    private fun amooNarrated(
        dataset: Dataset,
        ledger: FactLedger,
        ctx: InProcessRunContext,
    ): InProcessOutcome {
        var why: String? = null
        val got = try {
            narration?.invoke(AmooNarrationPrompt.of(ledger))
        } catch (e: Exception) {
            why = e.message
            WorkflowErrors.report(
                workflow = "ANALYSIS",
                stage = "amoo_narration",
                cause = e,
                userMessage = "AMOO 叙述未成，回落到确定性叙述：${e.message ?: e.javaClass.simpleName}",
            )
            null
        }
        if (got.isNullOrBlank()) {
            val tail = why?.let { "（AMOO 叙述未成：${it.take(80)}）" } ?: "（AMOO 叙述为空）"
            return narrated(factNarrationReason(Channel.AMOO) + tail, dataset, ledger, ctx)
        }
        val amoo = DeterministicNarration.withAmooNarration(ledger, got)
        if (amoo.provenance == ProvenanceVerdict.FAILED) {
            return narrated(
                factNarrationReason(Channel.AMOO) + "（AMOO 叙述未通过数字核验，按事实叙述给出）",
                dataset, ledger, ctx,
            )
        }
        val identity = DatasetIdentity(ctx.datasetId, ctx.datasetDigest)
        val evidence = ReportEvidenceBuilder.deterministic(dataset, identity, ledger)
        val report = InProcessReports.amooNarrated(amoo, ledger, ctx, evidence)
        return SemanticReportGate.problem(report)?.let { InProcessOutcome.Unavailable("报告生成被语义校验闸拒绝：$it") }
            ?: InProcessOutcome.Narrated(report)
    }

    /**
     * 交给引擎的是 [InProcessRunContext.overrides]（上游 id 口径），**不是** `brief`（界面显示口径）——
     * 两者混用会出两种错法：把中文当 id 发出去（引擎不认，静默回退到默认包，看起来像"选了没用"），
     * 或把 id 当显示串（用户看到 `ecommerce · standard` 这种内部标识）。
     */
    private fun modelled(
        dataset: Dataset,
        ledger: FactLedger,
        ctx: InProcessRunContext,
        cancel: () -> Boolean,
        context: ContextEnvelope?,
    ): InProcessOutcome {
        val run = host.report(
            dataset,
            ctx.overrides,
            cancelSignal = cancel,
            context = context,
            engineId = ctx.reportEngineId,
            localBrief = LocalReportPolicy.isLocal((ctx.plan as? ChannelPlan.Classic)?.channel),
        )
        val cleaned = ReportResponseSanitizer.sanitize(run.view.body.markdown, requireReportShape = true)
        if (!cleaned.isValid) {
            val reason = "模型正文未形成可交付报告，已按事实叙述给出"
            val fallback = narrated(reason, dataset, ledger, ctx.copy(plan = ChannelPlan.Deterministic(reason)))
            if (fallback is InProcessOutcome.Narrated) {
                val report = fallback.report.copy(
                    diagnostics = listOf(run.view.body.markdown, fallback.report.diagnostics)
                        .filter { it.isNotBlank() }.joinToString("\n\n"),
                    degraded = true,
                    engine = fallback.report.engine?.copy(
                        fallbackReason = "model-invalid-report",
                        note = "模型已调用，但正文未形成可交付报告；按事实账本回落",
                    ),
                    calls = run.agentTrace.size,
                    reportHeader = fallback.report.reportHeader.replace(
                        "本轮模型：0 次（这一轮没有模型调用）",
                        ctx.usageLine?.invoke() ?: "本轮模型：模型已调用，次数读不出",
                    ),
                )
                return InProcessOutcome.Narrated(report)
            }
            return fallback
        }
        val identity = DatasetIdentity(ctx.datasetId, ctx.datasetDigest)
        val reportId = "${ctx.datasetId}:${ctx.generatedAt}"
        val evidence = ReportEvidenceBuilder.model(identity, reportId, cleaned.body)
        val report = InProcessReports.of(run.view, run, ledger, ctx, evidence)
        return SemanticReportGate.problem(report)?.let { InProcessOutcome.Unavailable("报告生成被语义校验闸拒绝：$it") }
            ?: InProcessOutcome.Modelled(report)
    }

    /**
     * 追问（CT-1-d）：进程内那一路不再"如实拒绝"。原料走沙箱（`csvOf` 本就是沙箱口径），
     * **不再回引擎要临时副本** ⇒ `engineCopyOf` 在这一路上被摘掉；取不到就说不取到哪一件，不去猜。
     *
     * 两档分流（2026-11-12 设备取证补）：`Classic` 才交 core 的 `askFollowup`（它无条件调模型端口）；
     * `Deterministic` / `FactNarration` 走 [FactFollowup]，从**同一套事实账本**取材作答。
     * 不分流的话，没配模型的默认配置下追问必然失败——而引擎那一路的替身本来是能答的。
     */
    fun followup(request: InProcessFollowupRequest): InProcessFollowup {
        val dataset = datasetOf(request.datasetId)
            ?: return InProcessFollowup.Unavailable("这份数据在沙箱里取不回原始行或正文，进程内追问没有可分析的原料。")
        val identity = DatasetIdentity(request.datasetId, request.datasetDigest)
        val evidence = ReportEvidenceBuilder.followup(
            identity,
            request.sourceReportId.ifBlank { "${request.datasetId}:unknown-report" },
            request.sourceReportMarkdown.ifBlank { request.question },
        )
        val plan = ModelChannels.plan(request.chosen, request.readiness)
        if (plan !is ChannelPlan.Classic) {
            return factFollowup(dataset, request, evidence)
        }
        val modelled = host.followup(
            AgentFollowupRequest(
                dataset = dataset,
                history = request.history,
                question = request.question,
                model = request.model,
                cancelSignal = request.cancel,
                context = request.context,
            ),
        )
        val cleaned = ReportResponseSanitizer.sanitizeFollowup(modelled.content)
        if (!cleaned.isValid) return factFollowup(dataset, request, evidence, modelled.content)
        return InProcessFollowup.Answered(
            modelled.copy(content = cleaned.body),
            evidence,
            cleaned.diagnostics,
        )
    }

    /** 列角色与报告那一路同源：默认挑列；模型答复不可交付时也走这里，原始稿另存诊断。 */
    private fun factFollowup(
        dataset: Dataset,
        request: InProcessFollowupRequest,
        evidence: ReportEvidenceSummary?,
        diagnostics: String = "",
    ): InProcessFollowup.Answered {
        val ledger = FactLedgerBuilder.build(dataset, ColumnRoles())
        val answer = FactFollowup.answer(ledger, request.question, request.agentName)
        val verdict = provenanceVerdict(verifyReport(answer, ledger.brief))
        return InProcessFollowup.Answered(
            ChatResult(
                content = answer,
                gateFailed = verdict == ProvenanceVerdict.FAILED,
                gateIssues = if (verdict == ProvenanceVerdict.FAILED) listOf(verdict.words) else emptyList(),
            ),
            evidence,
            diagnostics,
        )
    }

    /** AMOO 装不下整份 classic（D3-D-063 的尺寸实测）：说清是**哪一条限制**，不含糊成"模型不可用"。 */
    private fun factNarrationReason(channel: Channel): String =
        "所选通道 ${channel.label} 承接不了整份分章报告，这一轮按事实叙述给出（尺寸上限见通道画像）。"
}

/** 追问请求（CT-1-d）：`history` 由那份报告的正文重建，不读"当前下拉框"（EX-04 的绑报告不变式）。 */
data class InProcessFollowupRequest(
    val datasetId: String,
    /** 数据集内容摘要；空串 = 旧路径没交，证据只能落 Insufficient。 */
    val datasetDigest: String = "",
    /** 被追问的原报告身份与正文摘要，用于可回查引用。 */
    val sourceReportId: String = "",
    val sourceReportMarkdown: String = "",
    val history: List<ChatTurn>,
    val question: String,
    val model: String,
    /** 通道与就绪度由调用方现读后交进来：本层不读 prefs，也不自己判"该不该打模型"。 */
    val chosen: Channel?,
    val readiness: ChannelReadiness,
    /** 抬头用那份报告的智能体名（追问是接着它问的），不读当前下拉框。 */
    val agentName: String,
    /** MA-2.1 显式上下文契约；null = 既有调用零行为差异。 */
    val context: ContextEnvelope? = null,
    val cancel: () -> Boolean = { false },
)

/** 追问结论：`Answered` 交回 core 的整份 `ChatResult`（门禁与截断标记原样透出）；`Unavailable` 是这一路没原料，不是模型坏了。 */
sealed class InProcessFollowup {
    data class Answered(
        val result: ChatResult,
        val evidence: ReportEvidenceSummary? = null,
        /** 模型原始稿或净化掉的过程内容；只供折叠查看，不进入回答正文。 */
        val diagnostics: String = "",
    ) : InProcessFollowup()
    data class Unavailable(val why: String) : InProcessFollowup()
}
