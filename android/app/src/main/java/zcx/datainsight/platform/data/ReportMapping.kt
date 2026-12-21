package zcx.datainsight.platform.data

import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.ReportArchive
import zcx.datainsight.platform.domain.model.Report

/** AgentReport → 领域报告：正文/辅助信息与归档同源，id 与保存时刻沿用归档口径。 */
internal fun AgentReport.toDomainReport(savedAtMs: Long): Report {
    val entry = ReportArchive.entryOf(this, savedAtMs)
    return Report(
        id = entry.id,
        datasetId = datasetId,
        headline = entry.title,
        subtitle = entry.subtitle,
        body = entry.markdown,
        savedAtMs = entry.savedAt,
        auxiliary = entry.auxiliary,
    )
}

/** 领域报告 → 归档条目：savedAt 优先用领域里的保存时刻，保证 id 与 savedAt 一致。 */
internal fun Report.toArchived(nowMs: Long): ArchivedReport = ArchivedReport(
    id = id,
    savedAt = savedAtMs ?: nowMs,
    title = headline,
    subtitle = subtitle,
    markdown = body,
    auxiliary = auxiliary,
    datasetId = datasetId,
)
