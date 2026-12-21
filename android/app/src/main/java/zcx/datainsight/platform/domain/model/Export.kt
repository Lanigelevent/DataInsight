package zcx.datainsight.platform.domain.model

/** 导出格式（与既有 platform/ExportFormat.kt 的 id 同字；映射在 data 层做）。 */
enum class ExportFormat(val id: String, val label: String, val needsDataset: Boolean) {
    MD("md", "Markdown", false),
    HTML("html", "HTML", false),
    PDF("pdf", "PDF", false),
    DOCX("docx", "Word", false),
    XLSX("xlsx", "Excel", false),
    CSV("csv", "CSV", true),
    TSV("tsv", "TSV", true),
    JSON("json", "JSON", true),
    ;

    val extension: String get() = id
}

/** 一次导出请求：只回文件名，不带路径（路径由系统保存/分享决定）。 */
data class ExportRequest(val reportId: String, val format: ExportFormat, val fileName: String)

/** 导出回执：文件名、格式与字节数；不承诺文件落盘位置。 */
data class ExportReceipt(val fileName: String, val format: ExportFormat, val bytes: Long)
