package zcx.datainsight.platform.agent

import com.stragent.core.ai.BodyDelta
import com.stragent.core.ai.InsightResult
import com.stragent.core.ai.SearchSource
import com.stragent.core.ai.SemanticIssue

/** 第一层·由谁生成标识：回落是降级事实，必须到达界面（契约 §2 / 对方 T-091 同纪律）。 */
data class EngineIdentity(val engineId: String, val fallback: Boolean, val fallbackReason: String?)

/** 第二层·正文：chapters=null 表示单次成文（无目录跳转）。 */
data class ReportBody(val markdown: String, val chapters: List<Pair<String, Int>>?)

/** 第三层·门禁：与本仓 verify 档位**并列**，不折成一档（契约 §2）。 */
data class GateView(val gateFailed: Boolean, val gateIssues: List<String>, val gateRevisions: Int, val provenance: ProvenanceVerdict)

/** 第三层·用量与来源：AMOO 通道 tokens 为估算并由调用方标明；首期 `useWeb=false` ⇒ sources 恒空，但仍照键交出。 */
data class UsageView(
    val totalTokens: Int,
    val truncated: Boolean,
    val targetChars: Int,
    val actualChars: Int,
    val usedWeb: Boolean,
    val webFailed: Boolean,
    val sources: List<SearchSource>,
)

/** 报告卡视图模型：三层 + 写作注记（注记两支：软提示 `qualityNotes` 与语义问题 `semantic`）。要点层不从这里取（由事实账本供，契约 §2）。 */
data class ReportCardView(
    val identity: EngineIdentity,
    val body: ReportBody,
    val gate: GateView,
    val usage: UsageView,
    val qualityNotes: List<String>,
    val semantic: List<SemanticIssue>,
)

/**
 * InsightResult → 报告卡的**唯一映射处**（契约 §2，阶段 F）。
 * 不用 agentPlan/agentFindings/agentCharts/agentTrace 四键（classic 恒空；要点层改由事实账本供）。
 */
object ReportView {
    fun of(r: InsightResult, provenance: ProvenanceVerdict): ReportCardView = ReportCardView(
        identity = EngineIdentity(r.engineId, r.engineFallback, r.engineFallbackReason),
        body = ReportBody(r.report, r.chapters),
        gate = GateView(r.gateFailed, r.gateIssues, r.gateRevisions, provenance),
        usage = UsageView(r.totalTokens, r.truncated, r.targetChars, r.actualChars, r.usedWeb, r.webFailed, r.sources),
        qualityNotes = r.qualityNotes,
        semantic = r.semantic,
    )
}

/**
 * 正文流式累积（阶段 F）：BodyDelta.attempt 一变 ⇒ **丢该章已拼片段重贴**（上游 InsightOrchestrator
 * 口径：重试会重发该章，旧片段不丢就会叠字）。返回当前已拼全文：章内按到达序、章间按章号（帧到齐顺序
 * 不是正文顺序的依据）；单次成文 chapter 恒 1。
 */
class ChapterStream {
    private class Buf(var attempt: Int, val sb: StringBuilder)
    private val chapters = LinkedHashMap<Int, Buf>()

    fun accept(d: BodyDelta): String {
        val buf = chapters[d.chapter]
        if (buf == null || buf.attempt != d.attempt) {
            chapters[d.chapter] = Buf(d.attempt, StringBuilder(d.text))
        } else {
            buf.sb.append(d.text)
        }
        return assembled()
    }

    fun assembled(): String = buildString {
        chapters.entries.sortedBy { it.key }.forEach { append(it.value.sb) }
    }
}
