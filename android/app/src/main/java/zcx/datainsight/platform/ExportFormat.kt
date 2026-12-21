package zcx.datainsight.platform

/**
 * 报告 / 数据集的导出格式矩阵（客户端唯一一份）。
 *
 * 与引擎的对应关系（批 CQ 起）：七种格式**全部在客户端生成**（`platform/export/ReportExports`，与引擎那份
 * 逐格对账过），引擎侧那份实现等 CT 退役。`engine` 这一位保留为历史读数，今天恒为 false——
 * 谁把它翻回 true，就必须先让 `insight_export_file` 重新成为产出口（新判据 `export-engine-flag-honesty` 盯着这件事）。
 * PDF 一直由客户端用系统 PdfDocument 排版（中文字体可靠，引擎侧不伪造 PDF）。
 *
 * needsDataset = true 的格式导的是**数据表**（csv / tsv / json），报告里没有数据集时不可选；
 * xlsx 两种都能导：有报告写「报告」表，有数据集再写「数据」表。
 */
enum class ExportFormat(
    val id: String,
    val label: String,
    val mime: String,
    val engine: Boolean,
    val needsDataset: Boolean,
    val note: String,
) {
    MD("md", "Markdown", "text/markdown", false, false, "纯文本，任何编辑器可读"),
    HTML("html", "HTML", "text/html", false, false, "单文件网页，带打印样式"),
    PDF("pdf", "PDF", "application/pdf", false, false, "文本版式，中文由系统字体渲染"),
    DOCX("docx", "Word", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", false, false, "可继续编辑的 Word 文档"),
    XLSX("xlsx", "Excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", false, false, "报告与数据分表"),
    CSV("csv", "CSV", "text/csv", false, true, "数据表，UTF-8 带 BOM"),
    TSV("tsv", "TSV", "text/tab-separated-values", false, true, "数据表，制表符分隔"),
    JSON("json", "JSON", "application/json", false, true, "数据表，对象数组"),
    ;

    /** 文件扩展名与引擎侧的格式 id 同字（md/html/pdf/…）；将来若分家，只改这一处。 */
    val extension: String get() = id


    companion object {
        /** 报告能导出的格式（顺序即界面顺序）。 */
        val report: List<ExportFormat> = listOf(MD, HTML, PDF, DOCX, XLSX, CSV, JSON)

        /** 数据集能导出的格式。 */
        val dataset: List<ExportFormat> = listOf(CSV, TSV, JSON, XLSX)

        fun byId(id: String): ExportFormat? = entries.firstOrNull { it.id == id }

        /**
         * 文件名主体：去掉路径分隔符与 Windows 保留字符，空白折成下划线；
         * 保留中文，长度封顶 40（与引擎侧 safeBaseName 同口径）。
         */
        fun safeName(raw: String, fallback: String = "分析报告"): String {
            val cleaned = raw
                .filter { it.code >= 0x20 }
                .replace(Regex("[\\\\/:*?\"<>|]"), "_")
                .replace(Regex("\\s+"), "_")
                .trim('_', ' ')
                .take(40)
            return cleaned.ifBlank { fallback }
        }
    }
}
