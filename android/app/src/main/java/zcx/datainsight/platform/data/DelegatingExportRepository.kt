package zcx.datainsight.platform.data

import zcx.datainsight.platform.domain.model.Dataset
import zcx.datainsight.platform.domain.model.ExportFormat
import zcx.datainsight.platform.domain.model.Report
import zcx.datainsight.platform.domain.repository.ExportArtifact
import zcx.datainsight.platform.domain.repository.ExportRepository

/** 导出适配器：渲染委托注入的既有导出链；本层只收领域报告/数据集，回领域回执。 */
class DelegatingExportRepository(
    private val reportRenderer: (Report, ExportFormat) -> ExportArtifact?,
    private val datasetRenderer: (Dataset, ExportFormat) -> ExportArtifact?,
) : ExportRepository {
    override fun renderReport(report: Report, format: ExportFormat): ExportArtifact? =
        reportRenderer(report, format)

    override fun renderDataset(dataset: Dataset, format: ExportFormat): ExportArtifact? =
        datasetRenderer(dataset, format)
}
