package zcx.datainsight.platform.domain.usecase.report

import zcx.datainsight.platform.domain.model.Report
import zcx.datainsight.platform.domain.repository.ReportRepository

/** 报告保存：归档清单的新增/覆盖语义在仓库实现里委托 ReportArchive；suspend 由仓库吞掉 IO 线程细节。 */
class SaveReportUseCase(private val repository: ReportRepository) {
    suspend fun execute(report: Report): String = repository.save(report)
}
