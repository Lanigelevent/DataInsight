package zcx.datainsight.platform.dataset

import com.stragent.core.dataset.Dataset
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.DatasetSummary

/** 一份数据集的来源标注（迁移件从原件里读，沙箱原生导入按文件名扩展名说源格式）。 */
data class DatasetSource(val format: String, val file: String)

/**
 * 数据权威换面（批 CT-0a）的纯映射层：沙箱的条目 / core 的 [Dataset] 与界面、导出、引擎临时副本
 * 之间的形状换算都住在这里，ViewModel 只接线不解释语义。
 *
 * 为什么要有这一层：换面之前清单来自引擎的 `insight_list_datasets`，换面之后来自 [DatasetSandbox]，
 * 两边的字段名与缺值约定不同（引擎给 `datasetId/format/sourceName`，沙箱给 `id` 与 origin）。
 * 把换算散在 ViewModel 里，就会出现"一侧空串、一侧 null"的第二套真值（本仓记过两次的那一族）。
 */
object DatasetAuthority {

    /** 沙箱条目 → 界面摘要。来源标注读不到就留空，界面不标注（与旧引擎缺字段同一口径）。 */
    fun summary(entry: DatasetEntry, source: DatasetSource?): DatasetSummary = DatasetSummary(
        datasetId = entry.id,
        name = entry.name,
        rows = entry.rows,
        columns = entry.columns,
        importedAt = entry.importedAt,
        hasTime = entry.importedAt > 0L,
        format = source?.format.orEmpty(),
        sourceName = source?.file.orEmpty(),
        proseChars = entry.proseChars,
        tableCount = entry.metrics.tableCount,
        imageCount = entry.metrics.imageCount,
        ocrImageCount = entry.metrics.ocrImageCount,
    )

    /** 名称筛选：不区分大小写的包含匹配，与引擎 `insight_list_datasets` 的 nameContains 同口径。 */
    fun filter(entries: List<DatasetEntry>, query: String): List<DatasetEntry> {
        val needle = query.trim().lowercase()
        if (needle.isEmpty()) return entries
        return entries.filter { it.name.lowercase().contains(needle) }
    }

    /** core 的数据集 → CSV 文本（导出与进程内那路的原料）。编码后再解一遍自证往返一致。 */
    fun csvOf(dataset: Dataset): String {
        val csv = StrictDatasetCsv.encode(dataset.columns, dataset.rows)
        val parsed = StrictDatasetCsv.parse(csv)
        require(parsed.columns == dataset.columns && parsed.rows == dataset.rows) {
            "数据集 ${dataset.name} 的 CSV 往返不一致：原件未截断，也不许拿一份对不上的文本去分析"
        }
        return csv
    }

    /** core 的数据集 → 列名清单（本机导出器要的 columnList 形状：与引擎同形，[{name,type}]，type 取 number/text）。 */
    fun columnList(dataset: Dataset): JSONArray = JSONArray().apply {
        dataset.columns.forEachIndexed { index, name ->
            val type = dataset.columnTypes.getOrNull(index)?.name?.lowercase() ?: "text"
            put(JSONObject().put("name", name).put("type", type))
        }
    }
}
