package zcx.datainsight.platform.domain.usecase.export

import zcx.datainsight.platform.export.ExportDataset
import zcx.datainsight.platform.export.ReportExports
import zcx.datainsight.platform.export.SanitizedReportDocument

/** 导出渲染：七种本地格式的分派仍在 ReportExports 纯层；本类是用例入口，不碰台账与落盘。 */
internal class RenderReportExportUseCase {
    fun render(formatId: String, document: SanitizedReportDocument, dataset: ExportDataset?): ByteArray =
        ReportExports.of(formatId, document, dataset)
}
