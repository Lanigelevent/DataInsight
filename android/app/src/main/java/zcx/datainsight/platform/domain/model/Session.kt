package zcx.datainsight.platform.domain.model

/** 一次会话的摘要（列表与恢复用；完整消息历史仍在存储层按需读取）。 */
data class Session(
    val id: String,
    val datasetId: String,
    val title: String,
    val messageCount: Int,
    val updatedAtMs: Long,
    val archived: Boolean = false,
    val reportId: String? = null,
)
