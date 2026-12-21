package zcx.datainsight.platform.text

/**
 * T2 二刀：章节综述的**宿主报告形状**。与摘要三档不同，这一档走上游综述分支
 * （`generateInsight` 在 `dataset.text != null` 时自动进 `generateTextReview`）：
 * 章节骨架由程序定义、内容由模型填写、claim 级门禁在链上。
 *
 * 性质句 [NATURE_LINE] 单源：界面与导出都念这一句——门禁未过时宁可保留原稿并如实标记，
 * 不静默改稿，也不把"程序定章节"说成"模型自主规划"。
 */
data class TextChapterReview(
    val datasetId: String,
    val datasetName: String,
    val channelLabel: String,
    val model: String,
    /** 综述全文（上游 `InsightResult.report`，程序定章节的成稿）。 */
    val markdown: String,
    /** 模型回包中的过程与调试内容；默认折叠。 */
    val diagnostics: String = "",
    /** 上游门禁：true = 修订轮次用尽仍不过（成稿保留、上方如实标）。 */
    val gateFailed: Boolean,
    val elapsedMs: Long,
    val generatedAt: Long,
    val segmentCount: Int,
) {
    fun caption(): String = "章节综述（程序定章节）· $channelLabel · $model" +
        if (gateFailed) " · 门禁未过（保留原稿）" else ""

    /** 归档/导出用的全文：性质句与由谁生成口径随文带走，正文保持上游原稿逐字。 */
    fun archiveMarkdown(): String = buildString {
        appendLine("> $NATURE_LINE")
        appendLine("> ${caption()}")
        appendLine()
        append(markdown)
    }

    companion object {
        const val NATURE_LINE = "章节综述：章节骨架由程序定义、内容由模型填写；标注「门禁未过」时表示修订轮次用尽仍不过，原稿保留、请对照原文核对。"
    }
}
