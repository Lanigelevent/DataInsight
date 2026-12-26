package zcx.datainsight.platform.domain.model

/** 一份数据集（只含领域需要的形状与来源信息；不携带正文/路径）。 */
data class Dataset(
    val id: String,
    val name: String,
    val rows: Int,
    val columns: Int,
    val importedAtMs: Long,
    val format: String = "",
    val sourceName: String = "",
    val proseChars: Int = 0,
    val tableCount: Int = 0,
    val imageCount: Int = 0,
    val ocrImageCount: Int = 0,
) {
    val shape: DatasetShape
        get() = DatasetShape.of(this)

    /** 与既有 DatasetAuthority.summary 同口径：导入时刻大于 0 即视为带时间。 */
    val hasTime: Boolean
        get() = importedAtMs > 0L
}

/** 沙箱里读不出或不安全的记录：必须点名，不能折成"没有数据"。 */
data class DatasetProblem(val file: String, val reason: String)

/** 记录的形状：表格 / 正文 / 混合（表 + 正文在同一份记录里）。 */
sealed interface DatasetShape {
    data class Table(val rows: Int, val columns: Int) : DatasetShape
    data class Prose(val chars: Int) : DatasetShape
    data class Mixed(val rows: Int, val columns: Int, val proseChars: Int) : DatasetShape

    companion object {
        fun of(dataset: Dataset): DatasetShape = when {
            dataset.proseChars <= 0 -> Table(dataset.rows, dataset.columns)
            dataset.rows <= 0 && dataset.columns <= 0 -> Prose(dataset.proseChars)
            else -> Mixed(dataset.rows, dataset.columns, dataset.proseChars)
        }
    }
}
