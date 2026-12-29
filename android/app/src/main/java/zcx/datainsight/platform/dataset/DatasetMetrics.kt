package zcx.datainsight.platform.dataset

import zcx.datainsight.platform.DatasetContentKind
import zcx.datainsight.platform.DatasetSummary

/**
 * 来源文件的结构计数：文档里有几张表、几张图片、其中几张交给 OCR。
 * 旧记录没有这些键时一律为 0，界面回退为不含行列数的旧记录说法。
 */
data class DatasetMetrics(
    val tableCount: Int = 0,
    val imageCount: Int = 0,
    val ocrImageCount: Int = 0,
) {
    fun isValid(): Boolean =
        tableCount >= 0 && imageCount >= 0 && ocrImageCount >= 0 && ocrImageCount <= imageCount
}

/** 数据集元信息的一行文案：直接给表格张数/图片数，不再展示表格行列数。 */
object DatasetMetricsWording {
    /** 旧无指标记录里，纯表格按一张计；其余形态保持 0（不把未知冒充多张表）。 */
    fun effectiveTableCount(kind: DatasetContentKind, tableCount: Int): Int =
        if (tableCount > 0) tableCount else if (kind == DatasetContentKind.TABLE) 1 else 0

    /** 首页 / 分析页共用同一个表格张数口径，避免卡片说 1 张、汇总说 0 张。 */
    fun effectiveTableTotal(datasets: Iterable<DatasetSummary>): Int =
        datasets.sumOf { effectiveTableCount(it.contentKind, it.tableCount) }

    fun shape(dataset: DatasetSummary): String =
        shapeOf(dataset.contentKind, dataset.tableCount, dataset.imageCount, dataset.ocrImageCount, dataset.proseChars)

    fun shapeOf(kind: DatasetContentKind, tableCount: Int, imageCount: Int, ocrImageCount: Int, proseChars: Int): String {
        val tables = effectiveTableCount(kind, tableCount)
        val hasMetrics = tables > 0 || imageCount > 0 || ocrImageCount > 0
        if (!hasMetrics) return legacyShape(kind, proseChars)
        val parts = ArrayList<String>()
        if (tables > 0) parts.add("表格 $tables 张")
        if (proseChars > 0) parts.add("文字 $proseChars 字")
        if (imageCount > 0) {
            val ocr = if (ocrImageCount > 0) "OCR $ocrImageCount 张" else "未 OCR"
            parts.add("图片 $imageCount 张（$ocr）")
        }
        return parts.joinToString(" · ")
    }

    private fun legacyShape(kind: DatasetContentKind, proseChars: Int): String = when (kind) {
        DatasetContentKind.TABLE -> "表格 1 张"
        DatasetContentKind.PROSE -> "文字 $proseChars 字"
        DatasetContentKind.MIXED -> "表格张数未记录 · 文字 $proseChars 字"
    }

    /** 只含结构计数、不带正文；正文阅读页自己在后面拼「正文 X 字」。 */
    fun structure(tableCount: Int, imageCount: Int, ocrImageCount: Int): String? {
        val parts = ArrayList<String>()
        if (tableCount > 0) parts.add("表格 $tableCount 张")
        if (imageCount > 0) {
            val ocr = if (ocrImageCount > 0) "OCR $ocrImageCount 张" else "未 OCR"
            parts.add("图片 $imageCount 张（$ocr）")
        }
        return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
    }
}
