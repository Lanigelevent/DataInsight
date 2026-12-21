package zcx.datainsight.ui.screens

import zcx.datainsight.platform.text.TextChapterReview
import zcx.datainsight.platform.text.TextFollowupTurn
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.platform.text.TextSummaryReport

/** 正文阅读页的三态输入（读到了 / 还在读 / 读不出）；三格一起给，避免"读到却还在转圈"的半截组合。 */
data class TextRecordUi(
    val view: TextRecordView?,
    val loading: Boolean,
    val error: String?,
    /** T2：模型总结的档位选择与运行三态（跑着 / 结果 / 失败），与阅读三态分开两组。 */
    val summaryKind: String = "summary",
    val summaryRunning: Boolean = false,
    val summaryStage: String = "",
    val summaryReport: TextSummaryReport? = null,
    val summaryError: String? = null,
    /** T2 二刀：章节综述（四档中的 chapter-review）结果。 */
    val chapterReview: TextChapterReview? = null,
    /** T3-a：文本追问（材料只从段落取）——运行三态与已完成的问答。 */
    val followupRunning: Boolean = false,
    val followupError: String? = null,
    val followupTurns: List<TextFollowupTurn> = emptyList(),
)
