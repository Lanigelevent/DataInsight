package zcx.datainsight.platform

import zcx.datainsight.platform.export.SanitizationSummary
import java.io.File
import java.util.Locale

/**
 * 一份已生成、等待保存或分享的导出文件。
 *
 * `file` 只在本机应用私有目录里（引擎 outbox / 客户端 exports），**不显示给用户**：
 * 界面只说文件名与大小，绝对路径不进界面、不进日志、不进报告（宿主不代管用户路径）。
 *
 * MA-3.2：回执必须能说清这份东西**脱敏到什么程度**——报告件带 [sanitization] 读数；
 * 数据表按原文导出时 [rawData] 为真，不许把"没脱敏"说成"已匿名"。
 */
data class ExportFileResult(
    val format: String,
    val filename: String,
    val mime: String,
    val bytes: Long,
    val file: File,
    val title: String,
    val sheets: List<String> = emptyList(),
    val digest: String = "",
    val sanitization: SanitizationSummary? = null,
    val rawData: Boolean = false,
    /** 已脱敏正文的片段（分享前预览用）；数据表导出为空。 */
    val preview: String = "",
) {
    /** 界面上那一行「1.2 KB · Word」；字节数按 1024 进位，不写"约"。 */
    val sizeLabel: String
        get() = when {
            bytes >= 1024 * 1024 -> String.format(Locale.US, "%.1f MB", bytes / 1024.0 / 1024.0)
            bytes >= 1024 -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
            else -> "$bytes B"
        }

    /** 回执里关于安全的几行（读数 + 边界声明），顺序固定：命中数 → 原文数据 → 不保证匿名。
     * 有原文数据时命中数限定在"报告页/报告正文"，不许让整份文件看起来都被检查过。 */
    val safetyLines: List<String>
        get() {
            val lines = mutableListOf<String>()
            sanitization?.let {
                lines += if (rawData) "报告页：${it.headline}" else it.headline
            }
            if (rawData) lines += SanitizationSummary.RawDataNote
            if (sanitization != null) lines += sanitization.caveat
            return lines
        }
}
