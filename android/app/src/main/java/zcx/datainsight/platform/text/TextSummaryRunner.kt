package zcx.datainsight.platform.text

import com.stragent.core.ai.GenerationCancelled
import com.stragent.core.ai.TextSummary
import com.stragent.core.ai.summarizeText
import com.stragent.core.dataset.Dataset
import com.stragent.core.ports.DatasetStore
import com.stragent.core.ports.LlmClient
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ReportWritingPolicy

/**
 * T2：文本总结运行链（宿主侧）。上游 `summarizeText` 承担 map-reduce（quote-first、数字白名单、
 * 块缓存续传、取消）；本层只做三件事：
 * ① 正文 → `Dataset(text=…)`（表格部分为空表——文本链不碰表格统计，混合材料留 T3）；
 * ② 失败分档：取消 / 超上限 / 全失败 / 传输错误各有可解释结果，不把"没跑"说成"跑过"；
 * ③ 引文回指机检与宿主报告形状折算（[TextSummaryReport]）。
 *
 * 通道标签由调用方交进来：本层不读 prefs、不判"该不该打模型"——那是调用方的授权边界。
 */
class TextSummaryRunner(
    private val llm: LlmClient,
    /** 透传给 LlmClient.chat 的模型 id（本机客户端忽略它，用 [modelLabel] 报实际由谁生成）。 */
    private val model: String,
    /** 报告里念的模型说法（如「qwen3-1.7b」「auto」）：与实际通道同源，不折成占位词。 */
    private val modelLabel: String,
    private val channelLabel: String,
    private val kv: DatasetStore? = null,
) {

    /* SwallowedException：原异常随 Failed.cause 交出（用户文案只念 reason），detekt 不认
     * "作为值传递"这一形，故在此显式豁免；不是吞异常。 */
    @Suppress("SwallowedException")
    fun run(request: TextSummaryRequest): TextSummaryOutcome {
        val content = ProseSegments.content(request.prose)
        if (content.segments.isEmpty()) {
            return TextSummaryOutcome.Failed("这条记录的正文是空的，没有可总结的材料。")
        }
        val dataset = Dataset(
            name = request.datasetName,
            importedAt = request.importedAt,
            columns = emptyList(),
            rows = emptyList(),
            columnTypes = emptyList(),
            text = content,
        )
        val summary: TextSummary = try {
            summarizeText(
                llm = llm,
                model = model,
                dataset = dataset,
                focus = request.kind.focus(),
                /* CoD（密度优化）只在本机通道下关：真机 ed1517dc 读数里 1.7B 把
                 * 「密度优化」指令复述成正文（思维泄漏）。上游仅在 maxWords >= 400 时
                 * 触发 CoD，所以关它只需把上限压到阈下沿；1.7B 单次 256 新词的物理
                 * 输出达不到 400 字，这一格不改变实际篇幅。云端通道保持原档。 */
                maxWords = if (request.skipCod) minOf(request.kind.maxWords(), COD_FREE_MAX_WORDS) else request.kind.maxWords(),
                kv = kv,
                cancelSignal = request.cancel,
                onStage = request.onStage,
                requirements = listOfNotNull(request.kind.requirements(), ReportWritingPolicy.REQUIREMENTS)
                    .filter { it.isNotBlank() }.joinToString("\n"),
            )
        } catch (e: GenerationCancelled) {
            return TextSummaryOutcome.Cancelled
        } catch (e: Exception) {
            /* summarizeText 的硬拒绝（材料超上限 / 全块失败 / 终稿为空）已带中文理由，原样透出；
             * 传输错误可能是 LlmTransportException（不带 Key），message 可直接念。
             * 原异常随 Failed 带走，不在这里丢掉（排查用，不拼进用户文案）。 */
            return TextSummaryOutcome.Failed(e.message ?: "文本总结失败（${e.javaClass.simpleName}）", e)
        }
        val cleaned = zcx.datainsight.platform.ReportResponseSanitizer.sanitize(summary.summary)
        val report = TextSummaryReport(
            kind = request.kind,
            datasetId = request.datasetId,
            datasetName = request.datasetName,
            channelLabel = channelLabel,
            model = modelLabel,
            summary = cleaned.body,
            diagnostics = cleaned.diagnostics,
            points = TextCiteCheck.points(content, summary.points),
            numbers = TextCiteCheck.numbers(content, summary.numbersWithAnchors),
            failedChunks = summary.failedChunks,
            route = summary.route,
            chunkCount = summary.chunkCount,
            durationMs = summary.durationMs,
            totalTokens = summary.totalTokens,
            generatedAt = System.currentTimeMillis(),
        )
        return TextSummaryOutcome.Summarized(report)
    }

    companion object {
        /** 上游 CoD 触发阈是 `maxWords >= 400`（TextSummarizer.kt 现读）：压到 399 即跳轮。 */
        const val COD_FREE_MAX_WORDS = 399

        /** 通道的用户面说法（与由谁生成口径同源）：不写内部 slug。 */
        fun channelLabelOf(channel: Channel): String = when (channel) {
            Channel.LOCAL -> "本机模型（本地推理）"
            Channel.STUDIO -> "Step Studio 通道"
            Channel.OPENAI -> "OpenAI 兼容通道"
            Channel.AMOO -> "AMOO 屏幕通道"
        }
    }
}

data class TextSummaryRequest(
    val datasetId: String,
    val datasetName: String,
    val importedAt: Long,
    val prose: String,
    val kind: TextReportKind,
    /** 本机通道（1.7B）跳过 CoD：真机读数里它把「密度优化」指令复述成正文（思维泄漏）。 */
    val skipCod: Boolean = false,
    val cancel: () -> Boolean = { false },
    val onStage: ((String) -> Unit)? = null,
)

sealed class TextSummaryOutcome {
    data class Summarized(val report: TextSummaryReport) : TextSummaryOutcome()
    data object Cancelled : TextSummaryOutcome()
    /** [cause] 只供排查：消息面只念 [reason]，不把异常正文拼给用户。 */
    data class Failed(val reason: String, val cause: Throwable? = null) : TextSummaryOutcome()
}
