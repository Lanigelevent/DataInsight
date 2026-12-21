package zcx.datainsight.platform.text

import com.stragent.core.ai.GenerationCancelled
import com.stragent.core.dataset.Dataset
import zcx.datainsight.platform.agent.AgentRunResult

/**
 * T2 二刀：章节综述运行链（宿主侧薄包装）。上游 `generateTextReview` 承担
 * 要点 map → 程序定章节 → 逐章生成 → claim 级门禁；本层只做：
 * ① 正文 → `Dataset(text=…)`；② 失败分档（取消 / 空正文 / 传输与门禁外异常）；
 * ③ 折算成 [TextChapterReview]。宿主用 [ReviewReportHost] 接口注入，JVM 可直接钉映射。
 */
fun interface ReviewReportHost {
    fun report(dataset: Dataset, cancel: () -> Boolean): AgentRunResult
}

class TextReviewRunner(
    private val host: ReviewReportHost,
    private val channelLabel: String,
    private val modelLabel: String,
) {

    /* SwallowedException：原异常随 Failed.cause 交出（用户文案只念 reason），detekt 不认
     * "作为值传递"这一形，故在此显式豁免；不是吞异常（与 TextSummaryRunner 同口径）。 */
    @Suppress("SwallowedException")
    fun run(request: TextReviewRequest): TextReviewOutcome {
        if (request.cancel()) return TextReviewOutcome.Cancelled
        val content = ProseSegments.content(request.prose)
        if (content.segments.isEmpty()) {
            return TextReviewOutcome.Failed("这条记录的正文是空的，没有可综述的材料。")
        }
        /* T3-b 混合记录：综述是**唯一**吃双轨材料的链（上游 generateTextReview 对 rows+text
         * 自动做"要点池＋表格 brief"合并、数字白名单两源并放）；摘要三档与追问仍只取段落、
         * 主报告与章节综述统一消费两类材料；摘要和追问按各自选定的材料处理，不互相冒充。 */
        val dataset = if (!request.tableCsv.isNullOrBlank()) {
            com.stragent.core.dataset.datasetFromParsed(
                request.datasetName,
                request.importedAt,
                com.stragent.core.csv.Csv.limitRows(com.stragent.core.csv.Csv.parseDelimited(request.tableCsv)),
            ).copy(text = content)
        } else {
            Dataset(
                name = request.datasetName,
                importedAt = request.importedAt,
                columns = emptyList(),
                rows = emptyList(),
                columnTypes = emptyList(),
                text = content,
            )
        }
        val run = try {
            host.report(dataset, request.cancel)
        } catch (e: GenerationCancelled) {
            return TextReviewOutcome.Cancelled
        } catch (e: Exception) {
            return TextReviewOutcome.Failed(e.message ?: "综述失败（${e.javaClass.simpleName}）", e)
        }
        if (run.report.isBlank()) {
            return TextReviewOutcome.Failed("综述跑完但正文是空的——不拿一份空报告交差。")
        }
        val cleaned = zcx.datainsight.platform.ReportResponseSanitizer.sanitize(run.report)
        return TextReviewOutcome.Reviewed(
            TextChapterReview(
                datasetId = request.datasetId,
                datasetName = request.datasetName,
                channelLabel = channelLabel,
                model = modelLabel,
                markdown = cleaned.body,
                diagnostics = cleaned.diagnostics,
                gateFailed = run.gateFailed,
                elapsedMs = run.elapsedMs,
                generatedAt = System.currentTimeMillis(),
                segmentCount = content.segments.size,
            ),
        )
    }
}

data class TextReviewRequest(
    val datasetId: String,
    val datasetName: String,
    val importedAt: Long,
    val prose: String,
    /** T3-b：混合记录的表格半（CSV）。非空 ⇒ Dataset 带 rows+text，综述走双轨；空 = 纯正文。 */
    val tableCsv: String? = null,
    val cancel: () -> Boolean = { false },
)

sealed class TextReviewOutcome {
    data class Reviewed(val review: TextChapterReview) : TextReviewOutcome()
    data object Cancelled : TextReviewOutcome()
    /** [cause] 只供排查：消息面只念 [reason]。 */
    data class Failed(val reason: String, val cause: Throwable? = null) : TextReviewOutcome()
}
