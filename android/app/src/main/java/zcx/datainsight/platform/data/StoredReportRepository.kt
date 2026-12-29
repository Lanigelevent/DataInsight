package zcx.datainsight.platform.data

import java.io.IOException
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.ReportArchive
import zcx.datainsight.platform.domain.model.Report
import zcx.datainsight.platform.domain.repository.ReportRepository

/**
 * ReportRepository 的 data 实现（S-1，2026-12-29）：列表操作委托 `ReportArchive` 的纯函数，
 * 落盘统一走 [ReportHistoryStore]（每报告一文件、IO 线程、diff 写入）。
 * 归档件只有保存时刻，[toArchive] 负责把领域报告映射回既有归档形状（标题/副标题等元数据不在领域层编造）。
 * 写入失败抛 IOException（由发布序列捕获并如实报"报告已生成，但归档失败"），不静默冒充成功。
 */
class StoredReportRepository(
    private val history: ReportHistoryStore,
    private val toArchive: (Report, Long) -> ArchivedReport,
    private val now: () -> Long = System::currentTimeMillis,
) : ReportRepository {
    override suspend fun list(): List<Report> = history.snapshot().map { entry ->
        Report(
            id = entry.id,
            datasetId = "",
            headline = entry.title,
            body = entry.markdown,
            savedAtMs = entry.savedAt,
            auxiliary = entry.auxiliary,
        )
    }

    override suspend fun save(report: Report): String {
        val entry = toArchive(report, now())
        if (!history.mutate { ReportArchive.remember(it, entry) }) throw IOException("报告历史写入失败")
        return entry.id
    }

    override suspend fun delete(reportId: String) {
        if (!history.mutate { ReportArchive.forget(it, reportId) }) throw IOException("报告历史写入失败")
    }

    override suspend fun clear() {
        if (!history.mutate { emptyList() }) throw IOException("报告历史写入失败")
    }
}
