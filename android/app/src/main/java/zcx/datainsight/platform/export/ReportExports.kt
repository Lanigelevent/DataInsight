package zcx.datainsight.platform.export

/**
 * 导出总入口：格式 id → 字节（与引擎 `insight_export_file` 的七种格式同形）。
 *
 * 批 CQ 起，这七种在客户端本地生成；[ExportFormat.engine] 的 `true` 全部翻成 `false` 之后，
 * 这条就是唯一实现。格式 id 与扩展名同字（`ExportFormat.id`），所以分派用 id 而不是枚举，
 * 免得 `platform` 层为了一张表反向依赖界面枚举。
 */
internal object ReportExports {
    const val BOM = "\uFEFF"

    /**
     * 报告侧（md/html/docx/xlsx）与数据侧（csv/tsv/json）的分界与引擎那份一致。
     *
     * MA-3.2 起**只接收脱敏件** [SanitizedReportDocument]：标题与正文都已经过同一把脱敏尺子，
     * 这一层不再接裸 Markdown——"先脱敏再排版"不是调用方的自觉，而是签名的约束。
     */
    fun of(formatId: String, document: SanitizedReportDocument, dataset: ExportDataset?): ByteArray {
        val title = document.title
        val md = document.markdown
        return when (formatId) {
            "md" -> (MarkdownBlocks.ensureTitle(md, title) + "\n").toByteArray(Charsets.UTF_8)
            "html" -> ReportHtml.of(md, title).toByteArray(Charsets.UTF_8)
            "docx" -> ReportDocx.of(md, title)
            "xlsx" -> ReportXlsx.of(md, dataset)
            "csv" -> (BOM + TableText.delimitedForSpreadsheet(requireDataset(dataset), ',') + "\n").toByteArray(Charsets.UTF_8)
            "tsv" -> (BOM + TableText.delimitedForSpreadsheet(requireDataset(dataset), '\t') + "\n").toByteArray(Charsets.UTF_8)
            "json" -> (TableText.jsonRows(requireDataset(dataset)) + "\n").toByteArray(Charsets.UTF_8)
            else -> throw IllegalArgumentException("不支持的导出格式：$formatId")
        }
    }

    private fun requireDataset(dataset: ExportDataset?): ExportDataset =
        dataset ?: error("这个格式导的是数据表，但没有给出数据集")
}
