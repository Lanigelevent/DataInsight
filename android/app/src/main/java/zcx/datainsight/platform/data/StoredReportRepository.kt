package zcx.datainsight.platform.data

import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.ReportArchive
import zcx.datainsight.platform.domain.model.Report
import zcx.datainsight.platform.domain.repository.ReportRepository

/**
 * ReportRepository 的 data 实现：列表操作委托 `ReportArchive` 的纯函数，落盘由注入的读写委托完成。
 * 归档件只有保存时刻，[toArchive] 负责把领域报告映射回既有归档形状（标题/副标题等元数据不在领域层编造）。
 */
class StoredReportRepository(
    private val load: () -> List<ArchivedReport>,
    private val store: (List<ArchivedReport>) -> Unit,
    private val toArchive: (Report, Long) -> ArchivedReport,
    private val now: () -> Long = System::currentTimeMillis,
    /** 给了就走串行读-改-写（分析归档与文本归档共用一个锁），否则退回既有 load/store 测试形态。 */
    private val history: ReportHistoryStore? = null,
) : ReportRepository {
    override fun list(): List<Report> = load().map { entry ->
        Report(
            id = entry.id,
            datasetId = "",
            headline = entry.title,
            body = entry.markdown,
            savedAtMs = entry.savedAt,
            auxiliary = entry.auxiliary,
        )
    }

    override fun save(report: Report): String {
        val entry = toArchive(report, now())
        if (history != null) history.mutate { ReportArchive.remember(it, entry) }
        else store(ReportArchive.remember(load(), entry))
        return entry.id
    }

    override fun delete(reportId: String) {
        if (history != null) history.mutate { ReportArchive.forget(it, reportId) }
        else store(ReportArchive.forget(load(), reportId))
    }

    override fun clear() {
        if (history != null) history.mutate { emptyList() }
        else store(emptyList())
    }
}
