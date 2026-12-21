package zcx.datainsight.platform.text

import com.stragent.core.ai.ChatResult
import com.stragent.core.ai.ChatTurn
import com.stragent.core.ai.GenerationCancelled
import com.stragent.core.dataset.Dataset

/**
 * T3-a：文本记录的**追问**（材料只从段落取）。上游 `askFollowup` 在 `dataset.text != null` 时
 * 走段落检索分支（段号索引 / BM25 / 引文锚，现读 Followup.kt:129）；本层只做三件事：
 * ① 正文 → `Dataset(text=…)`（表格部分空表——这段材料没有表格，不冒充有）；
 * ② 失败分档（空正文 / 取消 / 异常 / 空回答）；
 * ③ 交出一句**材料口径**（段数、段号范围、回答只从段落取），界面与归档读同一句。
 *
 * 首版**单轮**：每问独立针对段落，不把前几轮问答拼进历史（多轮压缩与保留期归 T3-b）。
 */
fun interface TextFollowupHost {
    fun ask(dataset: Dataset, history: List<ChatTurn>, question: String, cancel: () -> Boolean): ChatResult
}

class TextFollowupRunner(
    private val host: TextFollowupHost,
    private val channelLabel: String,
    private val modelLabel: String,
) {

    /* SwallowedException：原异常随 Failed.cause 交出（用户文案只念 reason），与文本总结同口径。 */
    @Suppress("SwallowedException")
    fun ask(request: TextFollowupRequest): TextFollowupOutcome {
        if (request.cancel()) return TextFollowupOutcome.Cancelled
        val content = ProseSegments.content(request.prose)
        if (content.segments.isEmpty()) {
            return TextFollowupOutcome.Failed("这条记录的正文是空的，没有可追问的材料。")
        }
        val dataset = Dataset(
            name = request.datasetName,
            importedAt = request.importedAt,
            columns = emptyList(),
            rows = emptyList(),
            columnTypes = emptyList(),
            text = content,
        )
        val result = try {
            host.ask(dataset, emptyList(), request.question, request.cancel)
        } catch (e: GenerationCancelled) {
            return TextFollowupOutcome.Cancelled
        } catch (e: Exception) {
            return TextFollowupOutcome.Failed(e.message ?: "追问失败（${e.javaClass.simpleName}）", e)
        }
        if (result.content.isBlank()) {
            return TextFollowupOutcome.Failed("追问跑完但回答是空的——不拿空回答交差。")
        }
        return TextFollowupOutcome.Answered(
            result = result,
            materialLine = materialLineOf(content.segments.size, content.paragraphCount),
        )
    }

    private fun materialLineOf(segmentCount: Int, paragraphCount: Int): String =
        "材料范围：正文 $paragraphCount 段（段号 1–$segmentCount）；回答只从段落取，引文可回指段号 · $channelLabel · $modelLabel"

    companion object {
        /** 口径行文案的唯一出处（界面与导出读同一句的前缀）。 */
        const val MATERIAL_PREFIX = "材料范围：正文"
    }
}

data class TextFollowupRequest(
    val datasetId: String,
    val datasetName: String,
    val importedAt: Long,
    val prose: String,
    val question: String,
    val cancel: () -> Boolean = { false },
)

sealed class TextFollowupOutcome {
    data class Answered(val result: ChatResult, val materialLine: String) : TextFollowupOutcome()
    data object Cancelled : TextFollowupOutcome()
    /** [cause] 只供排查：消息面只念 [reason]。 */
    data class Failed(val reason: String, val cause: Throwable? = null) : TextFollowupOutcome()
}

/** 一条已完成的文本追问（内存态；首版不落会话——保留期与多轮压缩归 T3-b）。 */
data class TextFollowupTurn(
    val question: String,
    val answer: String,
    val materialLine: String,
    val usageLine: String? = null,
    /** 推理/过程诊断，默认折叠；不混进回答正文。 */
    val diagnostics: String = "",
)
