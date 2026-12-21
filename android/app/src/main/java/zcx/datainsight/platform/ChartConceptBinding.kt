package zcx.datainsight.platform

/** 一个可选的概念对：用哪一列当维度、哪一列当指标。 */
data class ChartConceptChoice(val dimension: String, val metric: String)

/**
 * 图表概念绑定（F7 / P4.3）：用户选字段/概念 → 图规格（[ChartSeries]）。
 *
 * 只做选择与校验；取点、标签过滤、少画计数、条形/折线的判定全部复用 [ChartShapes.fromColumns]，
 * 不在这里另写一份口径（同一张表两条路画出的图必须逐点相同）。
 * 选不出（列不在表里/指标不是数值/维度无标签）就返回 null，并把原因交给 [validate]——不猜、不兜底。
 */
object ChartConceptBinding {

    /** 当前结果里可选的维度×指标对；同一列不能既当维度又当指标。 */
    fun candidates(table: ResultShape.Table): List<ChartConceptChoice> {
        if (table.rows.size < 2 || table.columns.size < 2) return emptyList()
        val labelIndexes = table.columns.indices.filter { index ->
            table.rows.any { row -> row.getOrNull(index)?.trim().orEmpty().isNotEmpty() }
        }
        val valueIndexes = table.columns.indices.filter { index ->
            table.rows.count { row -> ChartShapes.parseNumber(row.getOrNull(index)?.trim().orEmpty()) != null } >= 2
        }
        return labelIndexes.flatMap { dimension ->
            valueIndexes.filter { it != dimension }.map { metric ->
                ChartConceptChoice(table.columns[dimension].name, table.columns[metric].name)
            }
        }.take(24)
    }

    /** 这一对为什么画不出；null = 可画。 */
    fun validate(table: ResultShape.Table, dimension: String, metric: String): String? {
        if (table.rows.size < 2) return "结果不足两行，画不出图"
        val dimensionIndex = table.columns.indexOfFirst { it.name == dimension }
        val metricIndex = table.columns.indexOfFirst { it.name == metric }
        if (dimensionIndex < 0) return "维度列「$dimension」不在结果里"
        if (metricIndex < 0) return "指标列「$metric」不在结果里"
        if (dimensionIndex == metricIndex) return "维度与指标不能是同一列"
        val numeric = table.rows.count { ChartShapes.parseNumber(it.getOrNull(metricIndex)?.trim().orEmpty()) != null }
        if (numeric < 2) return "指标列「$metric」不是数值（至少要有两个可解析的值）"
        if (table.rows.none { it.getOrNull(dimensionIndex)?.trim().orEmpty().isNotEmpty() }) {
            return "维度列「$dimension」没有可用标签"
        }
        return null
    }

    fun bind(table: ResultShape.Table, dimension: String, metric: String): ChartSeries? {
        if (validate(table, dimension, metric) != null) return null
        val dimensionIndex = table.columns.indexOfFirst { it.name == dimension }
        val metricIndex = table.columns.indexOfFirst { it.name == metric }
        return ChartShapes.fromColumns(table, dimensionIndex, metricIndex)
    }
}
