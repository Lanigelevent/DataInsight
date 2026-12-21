package zcx.datainsight.platform

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.AgentRunResult
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.DeterministicReport
import zcx.datainsight.platform.agent.FactLedger
import zcx.datainsight.platform.agent.ProvenanceVerdict
import zcx.datainsight.platform.agent.ReportCardView
import zcx.datainsight.platform.agent.RunTraceStore
import zcx.datainsight.platform.agent.SemanticDefinitions
import zcx.datainsight.platform.agent.DatasetIdentity
import zcx.datainsight.platform.evidence.ReportEvidenceBuilder
import zcx.datainsight.platform.evidence.ReportEvidenceSummary

/**
 * 这一轮的选择——上游结果里没有、必须由调用方交进来的那些上下文。
 *
 * `roles` 是**列名**而不是列序号：`ColumnRoles` 交的是下标，翻译在本仓的选择层做，
 * 这里不再猜一次（两处各猜一遍就会对不上）。
 */
data class InProcessRunContext(
    val datasetId: String,
    val datasetDigest: String = "",
    val goal: String,
    val generatedAt: String,
    /** 界面口径：写进报告的 `brief`，供"这轮用的设定"那一行显示与追问原样带回。 */
    val brief: Map<String, String>,
    val model: String,
    val plan: ChannelPlan,
    val roles: Map<String, String>,
    val rolesSource: String,
    /** 引擎口径：上游 id 的 `styleOverrides`，只往 `generateInsight` 发，不用于显示（决策 N1 / D-17）。 */
    val overrides: Map<String, String> = emptyMap(),
    /** 「本轮模型」抬头行（T-MODEL-REPORT-CARD-1 / D5-T-425 写侧）：回合结束后按台账现数，读不出就不出这一行。 */
    val usageLine: (() -> String)? = null,
    /** 统一材料的正文读数；纯表格为 0。 */
    val proseChars: Int = 0,
    val segmentCount: Int = 0,
    /** str-agent 报告引擎 id；null = 使用上游默认选择。 */
    val reportEngineId: String? = null,
)

/**
 * 进程内那条路径往界面类型折算的**唯一去处**（阶段 F）。
 *
 * 为什么在 `platform/` 根而不是 `platform/agent/`：agent 包是"上游结果的纯层"，本文件是
 * "往界面类型折算的适配层"；那条同名不裸用的锁（`report-view-contract`）射程正是 agent 包
 * ⇒ 归属改在这里，**锁本身不放宽**（决策 D-11①）。
 *
 * 三条口径：① `degraded` 取**引擎回落标记**，绝不沿用 Node 那路的 `failed > 0` 默认式
 * （本路 `failed` 恒 0，沿用就等于把降级事实洗成"没降级"，决策 D-2）；② 上游没交的键
 * 一律留空而不是造值（`steps/calls/failed/prompt/reportHeader/quality/loop`），
 * 界面那些区由 `isNotEmpty()` 守卫自然不摆（决策 D-6）——**图不在这一列**：账本里本来就有分组聚合，
 * `charts` 由 [LedgerCharts] 从账本画（D-6 的"诚实补路"，留空会把一格本可成立的证据读成缺陷）；
 * ③ `transport` 走既有词表，
 * 进程内身份靠 `agentId` + `note` 表——自造 slug 会落进 `智能体插件（…）` 那句错文案
 * 并把 `isModel` 说成 false（决策 D-12）。
 */
object InProcessReports {
    const val AGENT_NAME = "AI 生成（进程内）"

    /** 通道计划到由谁生成说法：确定性叙述与事实叙述都是"不使用 AI 模型（固定规则）"，classic 才谈模型通道。 */
    fun transportFor(plan: ChannelPlan): String = when (plan) {
        is ChannelPlan.Deterministic -> "local"
        is ChannelPlan.FactNarration -> "local"
        is ChannelPlan.Classic -> when (plan.channel) {
            Channel.OPENAI -> "openai_compatible"
            Channel.STUDIO -> "studio"
            Channel.AMOO -> "local"
            Channel.LOCAL -> "local-runtime"
        }
    }

    /** 要点层由事实账本供（契约 §2）：标题只编号、tone 不猜语义——账本交的是纯字符串。 */
    /**
     * 质量四维（S4-B）：**可算的算、不可算的明写未检查**。
     * 账本给得出逐列缺失数 ⇒ 完整性真判 pass/gap；整行去重、按列解析失败、日期解析都不在账本里，
     * 一律 unchecked 并说清原因——不把"没算"折成"通过"。
     */
    fun qualityOf(ledger: FactLedger?): List<QualityDimension> {
        ledger ?: return emptyList()
        val cells = ledger.rows * ledger.columns.size
        val missing = ledger.columns.sumOf { it.missing }
        val completeness = when {
            cells <= 0 -> QualityDimension("completeness", "完整性", "unchecked", "没有数据行，缺失去向无从计算")
            missing == 0 -> QualityDimension("completeness", "完整性", "pass", "已检查：$cells 格无缺失")
            else -> QualityDimension(
                "completeness", "完整性", "gap",
                "已检查：缺失 $missing / $cells 格（${String.format(java.util.Locale.US, "%.1f", missing * 100.0 / cells)}%）",
            )
        }
        return listOf(
            completeness,
            QualityDimension("uniqueness", "唯一性", "unchecked", "本机账本不保留整行去重计数"),
            QualityDimension("validity", "有效性", "unchecked", "本机账本未给出按列解析失败的计数口径"),
            QualityDimension("timeliness", "及时性", "unchecked", "本机账本未给出日期解析结果"),
        )
    }

    fun highlights(ledger: FactLedger?, limit: Int = 3): List<ReportHighlight> =
        ledger?.topFacts(limit)?.mapIndexed { index, fact ->
            ReportHighlight(title = "要点 ${index + 1}", detail = fact, tone = "info")
        } ?: emptyList()

    /**
     * 确定性叙述那份（`ChannelPlan.Deterministic` 的产物，决策 S1 / D-16）：这里**没有** `InsightResult`
     * 可映射，所以不走 [ReportCardView]——硬造一个 view 就是编一次没发生过的模型调用。
     *
     * `reason` 是纯层给的那句中文（如"选了 API Key 通道但还没填 Key"）：非 null ⇒ 算降级（用户选了却
     * 没就绪）；为 null ⇒ 用户本来就没选通道，**不报降级**，否则会把"没配置"演成"配置坏了"。
     * 这里刻意不塞英文 slug：`ExecutionEngine.fallbackLabel` 对不认识的值为原样透出，
     * 内部标识会漏到用户面上。
     */
    fun narrated(
        narr: DeterministicReport,
        ledger: FactLedger,
        ctx: InProcessRunContext,
        reason: String?,
        evidence: ReportEvidenceSummary = ReportEvidenceSummary(
            zcx.datainsight.platform.evidence.ReportEvidenceState.INSUFFICIENT,
            emptyList(),
            "MISSING_EVIDENCE",
        ),
    ): AgentReport = AgentReport(
        agentId = AnalysisPaths.IN_PROCESS_AGENT_ID,
        agentName = AGENT_NAME,
        datasetId = ctx.datasetId,
        datasetName = ledger.datasetName,
        goal = ctx.goal,
        report = narr.markdown,
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = reason != null,
        generatedAt = ctx.generatedAt,
        brief = ctx.brief,
        prompt = "",
        engine = ExecutionEngine(
            transport = transportFor(ctx.plan),
            backend = "str_agent",
            model = ctx.model,
            fallbackReason = reason.orEmpty(),
            note = "事实账本直接成文，未经模型；数据取回与抽样口径见由谁生成说明",
        ),
        /* 2026-11-22：确定性路径也要交出**执行口径抬头**——此前这里恒为空字符串，
         * 界面的「口径与依据」因此整块不渲染，用户核对不到"这一轮谁写的、设定是什么、
         * 有没有走模型"。抬头逐行写实话：不使用 AI 模型、审计未跑、参考知识无、本轮模型 0，
         * 窗口两端用 ISO（与引擎侧 modelUsageLine 同一口径）。 */
        reportHeader = buildString {
            appendLine("由谁生成：不使用 AI 模型（固定规则）")
            appendLine(datasetLine(ledger.datasetName, ledger.rows, ctx))
            if (ctx.brief.isNotEmpty()) {
                appendLine("分析设定：${ctx.brief.entries.joinToString(" · ") { "${it.key}=${it.value}" }}")
            }
            appendLine("写作审计：未跑（这一轮没有模型撰写）")
            appendLine("参考知识：这一轮没有命中任何领域知识包")
            val at = java.time.Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS).toString()
            appendLine("本轮模型：0 次（这一轮没有模型调用） · 本轮口径=这一次分析 $at → $at（台账每行的时刻与这两端是同一把钟）")
        }.trimEnd(),
        reportBody = narr.markdown,
        diagnostics = narr.diagnostics,
        highlights = highlights(ledger),
        roles = ctx.roles,
        rolesSource = ctx.rolesSource,
        quality = qualityOf(ledger),
        charts = LedgerCharts.of(ledger),
        loop = null,
        provenance = narr.provenance,
        semanticContext = SemanticDefinitions.context(),
        evidence = evidence,
    )

    /**
     * T-AMOO-NARRATE-1（2026-12-05，用户拍板「沿用现有版式」）：AMOO 撰写的概览 + 事实账本给的
     * 关键数字/异常/趋势/质量；抬头上写由谁生成与写作审计，calls=1、degraded=false。
     */
    fun amooNarrated(
        narr: DeterministicReport,
        ledger: FactLedger,
        ctx: InProcessRunContext,
        evidence: ReportEvidenceSummary = ReportEvidenceSummary(
            zcx.datainsight.platform.evidence.ReportEvidenceState.INSUFFICIENT,
            emptyList(),
            "MISSING_EVIDENCE",
        ),
    ): AgentReport = AgentReport(
        agentId = AnalysisPaths.IN_PROCESS_AGENT_ID,
        agentName = AGENT_NAME,
        datasetId = ctx.datasetId,
        datasetName = ledger.datasetName,
        goal = ctx.goal,
        report = narr.markdown,
        steps = emptyList(),
        calls = 1,
        failed = 0,
        degraded = false,
        generatedAt = ctx.generatedAt,
        brief = ctx.brief,
        prompt = "",
        engine = ExecutionEngine(
            transport = "amoo_screen",
            backend = "str_agent",
            model = ctx.model.ifBlank { "amoo" },
            fallbackReason = "",
            note = "AMOO 屏幕通道撰写叙述；关键数字、异常与趋势仍由本仓事实账本给出",
        ),
        reportHeader = buildString {
            appendLine("由谁生成：手机系统助手 AMOO（屏幕通道）")
            appendLine("数据集：${ledger.datasetName}（${ledger.rows} 行）")
            if (ctx.brief.isNotEmpty()) {
                appendLine("分析设定：${ctx.brief.entries.joinToString(" · ") { "${it.key}=${it.value}" }}")
            }
            appendLine("写作审计：AMOO 屏幕通道 · 本轮 1 次")
            appendLine("参考知识：这一轮没有命中任何领域知识包")
            appendLine(ctx.usageLine?.invoke()?.takeIf { it.isNotBlank() } ?: "本轮模型：1 次（AMOO 屏幕）")
        }.trimEnd(),
        reportBody = narr.markdown,
        diagnostics = narr.diagnostics,
        highlights = highlights(ledger),
        roles = ctx.roles,
        rolesSource = ctx.rolesSource,
        quality = qualityOf(ledger),
        charts = LedgerCharts.of(ledger),
        loop = null,
        provenance = narr.provenance,
        semanticContext = SemanticDefinitions.context(),
        evidence = evidence,
    )

    fun of(
        view: ReportCardView,
        run: AgentRunResult,
        ledger: FactLedger?,
        ctx: InProcessRunContext,
        evidence: ReportEvidenceSummary = ReportEvidenceSummary(
            zcx.datainsight.platform.evidence.ReportEvidenceState.INSUFFICIENT,
            emptyList(),
            "MISSING_EVIDENCE",
        ),
    ): AgentReport {
        val engine = ExecutionEngine(
            transport = transportFor(ctx.plan),
            backend = "str_agent",
            model = ctx.model,
            fallbackReason = view.identity.fallbackReason.orEmpty(),
            note = "设备内进程构建，无 Node 进程",
            reportEngineId = view.identity.engineId,
        )
        val loop = loopOf(run.agentTrace, run.view.usage.truncated, run.elapsedMs, auditStatusOf(run.verdict))
        val cleaned = ReportResponseSanitizer.sanitize(view.body.markdown, requireReportShape = true)
        return AgentReport(
            agentId = AnalysisPaths.IN_PROCESS_AGENT_ID,
            agentName = AGENT_NAME,
            datasetId = ctx.datasetId,
            datasetName = run.datasetName,
            goal = ctx.goal,
            report = cleaned.body,
            steps = emptyList(),
            calls = run.agentTrace.size,
            failed = run.agentTrace.count { (it["ok"] as? JsonPrimitive)?.booleanOrNull == false },
            degraded = view.identity.fallback,
            generatedAt = ctx.generatedAt,
            brief = ctx.brief,
            prompt = "",
            engine = engine,
            reportHeader = headerOf(run, ctx, engine),
            reportBody = cleaned.body,
            diagnostics = listOf(
                cleaned.diagnostics,
                reviewNote(run.review),
                RunTraceStore.snapshot().takeIf { it.calls.isNotEmpty() }?.reasoningText().orEmpty(),
            ).filter { it.isNotBlank() }.joinToString("\n\n"),
            highlights = highlights(ledger),
            roles = ctx.roles,
            rolesSource = ctx.rolesSource,
            quality = qualityOf(ledger),
            charts = LedgerCharts.of(ledger),
            loop = loop,
            provenance = view.gate.provenance,
            semanticContext = SemanticDefinitions.context(),
            evidence = evidence,
        )
    }

    /**
     * 模型路径的执行口径抬头（T-MODEL-REPORT-CARD-1）：与 [narrated] 同口径，逐行写实。
     * 「本轮模型」那一行由 `ctx.usageLine` 从台账现数；读不出就不出这一行，不编一个数。
     * 参考知识与规则路径一致——本机这一轮没有知识包命中。
     */
    private fun headerOf(run: AgentRunResult, ctx: InProcessRunContext, engine: ExecutionEngine): String = buildString {
        appendLine("由谁生成：${engine.label}")
        appendLine(datasetLine(run.datasetName, run.rows, ctx))
        if (ctx.brief.isNotEmpty()) {
            appendLine("分析设定：${ctx.brief.entries.joinToString(" · ") { "${it.key}=${it.value}" }}")
        }
        appendLine(AuditWording.line(auditStatusOf(run.verdict)))
        appendLine("参考知识：这一轮没有命中任何领域知识包")
        ctx.usageLine?.invoke()?.takeIf { it.isNotBlank() }?.let { appendLine(it) }
    }.trimEnd()

    private fun datasetLine(name: String, rows: Int, ctx: InProcessRunContext): String = when {
        ctx.proseChars > 0 && rows > 0 -> "数据集：$name（$rows 行 ＋ 正文 ${ctx.proseChars} 字 / ${ctx.segmentCount} 段）"
        ctx.proseChars > 0 -> "数据集：$name（正文 ${ctx.proseChars} 字 / ${ctx.segmentCount} 段）"
        else -> "数据集：$name（$rows 行）"
    }

    /** 溯源裁决 → 抬头审计状态词表（与引擎侧 auditStatus 同一批字面量）。 */
    private fun auditStatusOf(verdict: ProvenanceVerdict): String = when (verdict) {
        ProvenanceVerdict.PASSED -> "passed"
        ProvenanceVerdict.FAILED -> "failed"
        ProvenanceVerdict.SKIPPED -> "skipped"
    }

    /**
     * core 的逐 step 轨迹 → 报告卡的「模型循环」一格（仅监控档）。
     *
     * 停因只读 agent 自己交回的 error/truncated；`maxSteps` 不编（core 的 `InsightResult`
     * 没有自报上限 ⇒ 留 0，界面说「未自报」）。这里**不**设任何应用侧工作预算。
     */
    internal fun loopOf(trace: List<JsonObject>, truncated: Boolean, elapsedMs: Long, auditStatus: String): ModelLoop {
        val lastError = (trace.lastOrNull()?.get("error") as? JsonPrimitive)?.contentOrNull.orEmpty().trim()
        val stop = when {
            lastError.contains("steps-exhausted") || lastError.contains("预算") -> "steps-exhausted"
            lastError.isNotBlank() -> lastError.take(80)
            truncated -> "报告被截断"
            else -> ""
        }
        return ModelLoop(stopReason = stop, auditStatus = auditStatus, steps = trace.size, maxSteps = 0, elapsedMs = elapsedMs)
    }
}

private fun reviewNote(review: zcx.datainsight.platform.agent.AgentReviewResult?): String {
    review ?: return ""
    val issues = review.unsourced.size + review.formula.size + review.arithmetic.size +
        review.relations.size + review.fields.size
    return "报告审查：${if (review.passed) "通过" else "发现 $issues 项待核查"} " +
        "（核对 ${review.checked} 个数字，简报数字 ${review.briefNumbers} 个）"
}
