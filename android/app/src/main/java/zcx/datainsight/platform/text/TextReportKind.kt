package zcx.datainsight.platform.text

/**
 * T2（文本第二链）：模型总结的档位。三档都由上游 `summarizeText`（map-reduce + quote-first +
 * 数字白名单 + 块缓存）承接，差异只在 focus / requirements / maxWords 三处参数——
 * 不另造第二套总结链，也不把"章节综述"（`generateTextReview` 的程序定章节）混进本档位冒充。
 *
 * 档位名会进界面与导出件；用户拍板的四档里"章节综述"留给后续批次（需要综述分支接线），
 * 这里三档先立，枚举里不放没有实现的档位。
 */
enum class TextReportKind(
    val id: String,
    val label: String,
    val hint: String,
) {
    SUMMARY(
        id = "summary",
        label = "内容摘要",
        hint = "全文概括，保留主要事实与数字；数字只许来自原文",
    ),
    KEY_POINTS(
        id = "key-points",
        label = "要点提取",
        hint = "逐条要点＋段号＋原文引文；引文未逐字命中的会单独标出",
    ),
    ARGUMENTS(
        id = "arguments",
        label = "观点与论据",
        hint = "梳理作者的核心观点与支撑论据，每条指回原文段号",
    ),
    CHAPTER_REVIEW(
        id = "chapter-review",
        label = "章节综述",
        hint = "程序定章节的完整综述（要点→章节→门禁），篇幅更长、结构固定；走综述分支而非摘要链",
    ),
    ;

    /** `summarizeText(focus=)`：BM25 相关度重排与提示词都读它；null = 不注入。 */
    fun focus(): String? = when (this) {
        SUMMARY, KEY_POINTS, CHAPTER_REVIEW -> null
        ARGUMENTS -> "作者的核心观点是什么、用哪些论据支撑"
    }

    /** `summarizeText(requirements=)`：附加输出要求；null = 不注入（keep 空串口径）。 */
    fun requirements(): String? = when (this) {
        SUMMARY, KEY_POINTS, CHAPTER_REVIEW -> null
        ARGUMENTS -> "按「观点 → 论据 → 出处（段 N）」组织；没有论据的观点单独标出，不许补造论据。"
    }

    /** `summarizeText(maxWords=)`：终稿字数上限（[CHAPTER_REVIEW] 走综述分支，不读这一格）。 */
    fun maxWords(): Int = when (this) {
        SUMMARY -> 800
        KEY_POINTS -> 500
        ARGUMENTS -> 1_200
        CHAPTER_REVIEW -> 2_000
    }

    companion object {
        fun byId(id: String): TextReportKind? = entries.firstOrNull { it.id == id }
    }
}
