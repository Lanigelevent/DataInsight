package zcx.datainsight.platform.domain.model

/** 一份报告的领域视图：正文与"过程与口径"分开放，复制/分享/导出只取正文。 */
data class Report(
    val id: String,
    val datasetId: String,
    val headline: String,
    /** 归档列表的副标题（由谁生成 · 生成时间）；生成路径可留空。 */
    val subtitle: String = "",
    val body: String,
    /** 生成时刻与保存时刻分开；归档件只有保存时刻时，生成时刻保持 null。 */
    val generatedAtMs: Long? = null,
    val savedAtMs: Long? = null,
    val auxiliary: String = "",
)
