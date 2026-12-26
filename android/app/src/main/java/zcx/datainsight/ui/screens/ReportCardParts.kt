package zcx.datainsight.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import zcx.datainsight.platform.ReportHighlight
import zcx.datainsight.platform.agent.AgentProgress
import zcx.datainsight.platform.evidence.ReportEvidenceWording
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.AgentStep
import zcx.datainsight.platform.AuditWording
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.ui.ChartView
import zcx.datainsight.ui.MonoText
import zcx.datainsight.ui.TagChip
import zcx.datainsight.ui.Tone
import zcx.datainsight.ui.toneColors

/** 报告卡的五段与三件单次使用的私有件（S5-26 从 AgentModule.kt 搬出；文本逐字未改）。 */

@Composable
internal fun ReportLead(report: AgentReport, usesOldGoal: Boolean) {
    /* 由谁生成标注（T-AGENT-4）：报告卡抬头已经写着由谁生成（subtitle 第一段），
     * 这一行**只在回落时**补一枚警示 chip——"你开的模型没跑成"必须显眼；
     * 正常轮不再重复同一句话（批 U5：真机截图里由谁生成说了两遍）。 */
    val fallbackLabel = report.engine?.fallbackLabel ?: ""
    if (fallbackLabel.isNotEmpty()) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            TagChip(text = fallbackLabel, tone = Tone.WARNING)
        }
    }
    /* 目标改过了，而这份报告是按改之前的目标算出来的（EX-04 第 6 步选的是"标明"不是"作废"）：
     * 一行说清三件事——这份结论对应的是哪个目标、要看新目标请再跑一轮、追问仍按这份报告问。
     * 报告不清空是因为它确实是那一轮真实算出来的东西，改一个字就抹掉反而不属实。 */
    if (usesOldGoal) {
        /* 措辞分两档是因为**不能替引擎猜它没交出的东西**：报告回显了当时那个目标就点名它，
         * 没回显（旧引擎没带 goal）就只说"对不上"，不写成"当时没填"。 */
        Text(
            if (report.goal.isBlank()) {
                "你已经改过分析目标，而这份报告没有回显它用的目标——它不是按现在这句话算的；" +
                    "要看新目标的结论请再跑一轮，追问仍按这份报告来问。"
            } else {
                "这份报告用的是当时的目标「${report.goal}」；你已经改过目标——" +
                    "要看新目标的结论请再跑一轮，追问仍按这份报告来问。"
            },
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    /* 结论先行（D3-D-049）：先把这一轮算出来的事实摆成几张卡，再往下才是正文与轨迹。
     * 这些卡由引擎从已算出的能力返回提炼，没算到的主题不会出现——不在这里现编。 */
    if (report.highlights.isNotEmpty()) {
        Text(
            "分析要点",
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (highlight in report.highlights) HighlightCard(highlight)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ReportQualityCharts(report: AgentReport, briefLine: String) {
    /* 质量四维（P1-6）：只摆标签与三态，明细留在正文的「质量维度」一节。
     * 三态口径固定：pass / gap / unchecked，**未检查绝不画成通过**。 */
    if (report.quality.isNotEmpty()) {
        Text(
            "质量维度",
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurface,
        )
        /* 四个维度横排一行在窄屏上会把第四档裁出屏外（模拟器实测「及时性」只剩半个字，
         * 而用户不一定会去横滑一排状态标签）⇒ 换行排：一行放不下就折到下一行，
         * 四档必须**同时可读**，这是质量卡的意义。 */
        FlowRow(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            for (dimension in report.quality) {
                TagChip(
                    text = "${dimension.label} · ${dimension.statusLabel}",
                    tone = when (dimension.status) {
                        "pass" -> Tone.SUCCESS
                        "gap" -> Tone.WARNING
                        else -> Tone.NEUTRAL
                    },
                )
            }
        }
        Text(
            "未检查 = 这轮没有证据，不代表通过；明细见正文。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    if (briefLine.isNotEmpty()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            TagChip(text = "分析设定", tone = Tone.INFO)
            Text(
                briefLine,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
    }
    /* 报告内嵌图（P1-7）：点全部来自本轮能力返回，与正文数字同源；
     * 引擎没算出可画的点就没有这一段，客户端不补图。 */
    if (report.charts.isNotEmpty()) {
        Text(
            "图表",
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurface,
        )
        for (chart in report.charts) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    chart.title,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                ChartView(chart.series)
            }
        }
    }
}

@Composable
internal fun ReportTrace(report: AgentReport) {
    var showTrace by remember(report.generatedAt) { mutableStateOf(false) }
    // 调用轨迹：默认收起成一行摘要，点开才逐步展开。
    TextButton(onClick = { showTrace = !showTrace }) {
        Text(
            if (showTrace) "收起调用轨迹（${report.calls} 步）"
            else "调用轨迹（${report.calls} 步 · 失败 ${report.failed} 步）",
        )
    }
    if (showTrace) {
        for (step in report.steps) StepRow(step)
    }
}

@Composable
internal fun ReportFacts(report: AgentReport) {
    var showHeader by remember(report.generatedAt) { mutableStateOf(false) }
    // 执行口径（元信息）：由谁生成、数据集、分析设定、提示词指纹。要看得到，但不抢结论的位置。
    if (report.reportHeader.isNotBlank()) {
        TextButton(onClick = { showHeader = !showHeader }) {
            Text(if (showHeader) "收起口径与依据" else "口径与依据（由谁生成 / 设定 / 提示词指纹）")
        }
        if (showHeader) {
            AuditFacts(report)
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = 300.dp)
                    .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.medium)
                    .verticalScroll(rememberScrollState())
                    .padding(12.dp),
            ) {
                Text(
                    report.reportHeader,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/** 分析中的过程气泡：默认折叠只显示阶段与概括；展开看调用明细，再按需展开全部推理。 */
@Composable
internal fun AgentProcessBubble(progress: AgentProgress) {
    val trace = progress.trace
    var open by remember(trace.runId) { mutableStateOf(false) }
    var showReasoning by remember(trace.runId) { mutableStateOf(false) }
    Bubble(mine = false) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                progress.wording(),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (trace.stage.isNotBlank() || trace.calls.isNotEmpty()) {
                Text(
                    trace.summaryLine(),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                TextButton(onClick = { open = !open }, contentPadding = PaddingValues(0.dp)) {
                    Text(if (open) "收起分析过程" else "展开分析过程")
                }
                if (open) {
                    Text(
                        "调用 ${trace.calls.size} 次 · 重试 ${trace.retryCount} · 已记录 ${trace.totalTokens} tokens",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    for (call in trace.calls) {
                        val status = if (call.ok) "" else " · 失败 ${call.code.orEmpty()}".trimEnd()
                        Text(
                            "${call.stage.ifBlank { "模型调用" }} · ${call.model} · ${call.elapsedMs}ms · ${call.tokens ?: "?"} tokens$status",
                            style = MaterialTheme.typography.labelSmall,
                            color = if (call.ok) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error,
                        )
                    }
                    if (trace.reasoning.isNotBlank()) {
                        Text(
                            if (showReasoning) "推理全文（${trace.reasoning.length} 字）" else "推理摘录（默认折叠）",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(
                            if (showReasoning) trace.reasoning else trace.reasoning.take(240) +
                                if (trace.reasoning.length > 240) "…" else "",
                            style = MaterialTheme.typography.bodySmall,
                        )
                        TextButton(onClick = { showReasoning = !showReasoning }, contentPadding = PaddingValues(0.dp)) {
                            Text(if (showReasoning) "收起推理" else "展开全部推理（${trace.reasoning.length} 字）")
                        }
                    } else {
                        Text(
                            "该通道未返回推理内容",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun ReportDiagnostics(report: AgentReport) {    val summary = report.diagnostics.lineSequence()
        .map { it.trim() }
        .firstOrNull { it.startsWith("推理过程：") }
    CollapsedReportAuxiliary(report.diagnostics, summary)
}

/** 历史归档里的执行口径、提示词与诊断：默认折叠，正文预览/复制/分享不带这一段。 */
@Composable
internal fun CollapsedReportAuxiliary(text: String, summary: String? = null) {
    if (text.isBlank()) return
    var open by remember(text) { mutableStateOf(false) }
    TextButton(onClick = { open = !open }) {
        Text(
            when {
                open -> "收起过程与调试信息"
                !summary.isNullOrBlank() -> "$summary · 过程与调试信息（${text.length} 字）"
                else -> "过程与调试信息（${text.length} 字 · 默认折叠）"
            },
        )
    }
    if (open) {
        Box(
            Modifier.fillMaxWidth().heightIn(max = 360.dp)
                .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.medium)
                .verticalScroll(rememberScrollState()).padding(12.dp),
        ) {
            Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
internal fun ReportPrompt(report: AgentReport) {
    var showPrompt by remember(report.generatedAt) { mutableStateOf(false) }
    if (report.prompt.isNotEmpty()) {
        TextButton(onClick = { showPrompt = !showPrompt }) {
            Text(
                if (showPrompt) "收起提示词" else "查看交给智能体的提示词（${report.prompt.length} 字）",
            )
        }
        if (showPrompt) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = 320.dp)
                    .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.medium)
                    .verticalScroll(rememberScrollState())
                    .padding(12.dp),
            ) {
                Text(
                    report.prompt,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
        }
    }
}

/** 一张要点卡：主题标签 + 一句可核对的事实（数字来自本轮能力返回）。 */
@Composable
internal fun HighlightCard(highlight: ReportHighlight) {
    val tone = when (highlight.tone) {
        "good" -> Tone.SUCCESS
        "warn" -> Tone.WARNING
        "info" -> Tone.INFO
        else -> Tone.NEUTRAL
    }
    val (fg, _) = toneColors(tone)
    val shape = MaterialTheme.shapes.medium
    Row(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surfaceContainerLow, shape)
            .border(1.dp, fg.copy(alpha = 0.14f), shape)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(
            imageVector = when (tone) {
                Tone.SUCCESS -> AppIcons.CheckCircle
                Tone.WARNING -> AppIcons.Warning
                Tone.INFO -> AppIcons.Info
                else -> AppIcons.Description
            },
            contentDescription = null,
            tint = fg,
            modifier = Modifier.padding(top = 2.dp).size(18.dp),
        )
        TagChip(text = highlight.title, tone = tone)
        Text(
            highlight.detail,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f),
        )
    }
}

/**
 * 写作审计与模型循环实况（T-AGENT-5）：这是"审计在跑但没人看见"的补丁。
 *
 * 不使用 AI 模型路径没有循环、也不写引用编号——就明说**审计未跑**，不冒充"通过"；
 * 模型路径按引擎的 auditStatus 如实标注，未知值原样带出来让用户知道引擎变了。
 * 步数耗尽时把预算与最后一轮的形状写出来（只看形状，不含正文）。
 */
@Composable
internal fun ReportEvidenceLine(evidence: zcx.datainsight.platform.evidence.ReportEvidenceSummary?) {
    evidence ?: return
    val color = MaterialTheme.colorScheme.onSurfaceVariant
    Text("数字证据：${ReportEvidenceWording.line(evidence)}", style = MaterialTheme.typography.labelMedium, color = color)
    val reason = ReportEvidenceWording.reason(evidence.reasonCode)
    if (reason.isNotBlank()) {
        Text(reason, style = MaterialTheme.typography.labelSmall, color = color)
    }
}

@Composable
internal fun AuditFacts(report: AgentReport) {
    val loop = report.loop
    val color = MaterialTheme.colorScheme.onSurfaceVariant
    val style = MaterialTheme.typography.labelSmall
    /* 「没有循环」不是「状态未知」：不使用 AI 模型路径根本不走模型循环（loop 为 null），
     * 它也不写引用编号、没有逐数溯源——正确的话就是「未跑」。话术表住在纯层
     * （AuditWording，D12 EX-11 第 8 步搬出去）：这句话是对用户的承诺，不是排版，
     * 得让 JVM 单测钉得住；界面只照它说，不留第二份说法。 */
    Text(AuditWording.line(loop?.auditStatus), style = style, color = color)
    /* 数字回溯档位与上面那句同源同纪律：说法住在纯层（ProvenanceVerdict.words），界面只照它说。
     * 没交过裁决（Node 那路与旧历史）就整行不出现——沉默不等于"核对通过"，这一点由归档侧的测钉住。 */
    report.provenance?.let { Text(it.words, style = style, color = color) }
    val l = loop
    if (l != null && listOf(l.steps > 0, l.maxSteps > 0, l.stopReason.isNotBlank(), l.elapsedMs > 0).any { it }) {
        val shape = l.turnShape
        val last = shape?.lastTurnLabel?.takeIf { it.isNotBlank() } ?: "未标注"
        val budget = if (l.maxSteps > 0) "预算 ${l.maxSteps} 步" else "预算 未自报"
        val parts = mutableListOf(
            "模型循环：停因 ${l.stopReason.ifBlank { "未自报" }}",
            "$budget、用了 ${l.steps} 步",
        )
        if (l.elapsedMs > 0) parts.add("耗时 ${l.elapsedMs} ms")
        parts.add("修复 ${l.repairs} 次")
        parts.add("最后一轮：$last")
        Text(parts.joinToString("｜"), style = style, color = color)
        if (l.stopReason == "steps-exhausted") {
            val detail = if (l.maxSteps > 0) {
                "预算用满仍未收口：该档案预算 ${l.maxSteps} 步、本次用到第 ${l.steps} 步（最后一轮：$last）。"
            } else {
                "预算用满仍未收口：agent 未自报上限，本次用到第 ${l.steps} 步；已交回部分结果（最后一轮：$last）。"
            }
            Text(detail, style = style, color = MaterialTheme.colorScheme.error)
        }
    }
}

/** 调用轨迹的一步：序号 + 中文名 + 方法名 + 成败 + 耗时。 */@Composable
internal fun StepRow(step: AgentStep) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                step.label.ifBlank { step.method },
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
            )
            MonoText(text = step.method, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (step.error.isNotEmpty()) {
                Text(
                    "失败原因：${step.error}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.error,
                )
            }
        }
        TagChip(
            text = if (step.ok) "成功" else "失败",
            tone = if (step.ok) Tone.SUCCESS else Tone.ERROR,
        )
        Text(
            "${step.ms}ms",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
