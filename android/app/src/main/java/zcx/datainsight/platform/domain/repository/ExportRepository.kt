package zcx.datainsight.platform.domain.repository

import zcx.datainsight.platform.domain.model.Dataset
import zcx.datainsight.platform.domain.model.ExportFormat
import zcx.datainsight.platform.domain.model.Report

/** 渲染结果：只带文件名、MIME、大小与可预览片段；绝对路径不进领域层。 */
data class ExportArtifact(
    val fileName: String,
    val mime: String,
    val bytes: Long,
    val preview: String = "",
)

interface ExportRepository {
    fun renderReport(report: Report, format: ExportFormat): ExportArtifact?
    fun renderDataset(dataset: Dataset, format: ExportFormat): ExportArtifact?
}
