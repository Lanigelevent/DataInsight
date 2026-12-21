package zcx.datainsight.platform.domain.usecase.report

import zcx.datainsight.platform.domain.model.Report
import zcx.datainsight.platform.domain.repository.ReportRepository

/** 报告保存：归档清单的新增/覆盖语义在仓库实现里委托 ReportArchive。 */
class SaveReportUseCase(private val repository: ReportRepository) {
    fun execute(report: Report): String = repository.save(report)
}
