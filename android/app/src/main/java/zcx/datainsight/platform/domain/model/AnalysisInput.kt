package zcx.datainsight.platform.domain.model

import com.stragent.core.csv.ColumnType
import com.stragent.core.dataset.TextContent

/** 分析运行所需的输入快照：表格或正文；不携带存储路径。 */
data class AnalysisInput(
    val name: String,
    val importedAtMs: Long,
    val columns: List<String>,
    val rows: List<List<String>>,
    val columnTypes: List<ColumnType>,
    val text: TextContent? = null,
)
