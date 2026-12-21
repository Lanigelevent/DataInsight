package zcx.datainsight.platform.agent

/**
 * 语义层的**单一出处**（步 5.1，拍板 10 已过：采用草案默认口径，2026-11-24）。
 *
 * 口径（见 `docs/07-tasks/semantic-layer-spec-2026-11-23.md`）：
 * - 行均 = 合计 ÷ **数值非空行数**（分母 0 ⇒ null，不写 0）；
 * - 计数只计数值非空行；
 * - 占比 = 组值 ÷ 全量合计（合计为 0 ⇒ null，不写 0%）；
 * - 趋势 = 首末变化：|变化| ÷ 首值 < 5% 记持平；首值 0 或只有 1 点 ⇒ null（"点数不足"由调用方说）；
 * - 交叉表上限 400 格；高基数行维度默认 Top-20 + 其余合计。
 *
 * 本件纯 Kotlin、零 Android 依赖；报告链只许从这里取口径数字（`FactFollowup` / 报告渲染各自
 * 不得再写一份"÷ 行数"或"×100"）。
 */
data class SemanticContext(
    val version: Int,
    val rowAvgDenominator: String,
    val shareDenominator: String,
    val trendRule: String,
    val trendMinPoints: Int,
    val flatThreshold: Double,
    val crossMaxCells: Int,
    val topRows: Int,
) {
    fun summaryLines(): List<String> = listOf(
        "- 行均：合计 ÷ $rowAvgDenominator；分母为 0 时不写 0",
        "- 占比：组值 ÷ $shareDenominator；全量合计为 0 时不写 0%",
        "- 趋势：$trendRule；少于 $trendMinPoints 点时不给趋势结论",
        "- 交叉：最多 $crossMaxCells 格；高基数行维度展开前 $topRows 行，其余计入合计",
    )
}

object SemanticDefinitions {

    const val SEMANTIC_CONTEXT_VERSION = 1

    /** 交叉表格数上限（行×列）。超限降级为仅行维度，由调用方在报告脚注说明。 */
    const val CROSS_MAX_CELLS = 400

    /** 高基数行维度默认展开行数（其余走"其余合计"，仍参与全量占比）。 */
    const val TOP_ROWS = 20

    /** 持平的相对阈值：|变化| ÷ 首值 < 0.05 记持平。 */
    const val FLAT_THRESHOLD = 0.05

    enum class Trend { UP, DOWN, FLAT }

    fun context(): SemanticContext = SemanticContext(
        version = SEMANTIC_CONTEXT_VERSION,
        rowAvgDenominator = "数值非空行数",
        shareDenominator = "全量合计",
        trendRule = "首末变化；|变化| ÷ |首值| < 5% 记持平；首值为 0 时不给结论",
        trendMinPoints = 2,
        flatThreshold = FLAT_THRESHOLD,
        crossMaxCells = CROSS_MAX_CELLS,
        topRows = TOP_ROWS,
    )

    fun sum(values: List<Double?>): Double = values.filterNotNull().sum()

    /** 参与统计的数值非空行数（`count` 的口径：不含数值为空的行）。 */
    fun numericRows(values: List<Double?>): Int = values.count { it != null }

    /** 行均；分母为 0 ⇒ null（"空"与 0 是两件事）。 */
    fun rowAvg(total: Double, numericRowCount: Int): Double? =
        if (numericRowCount <= 0) null else total / numericRowCount

    /** 占比；全量合计为 0（或不存在）⇒ null。 */
    fun share(part: Double, total: Double): Double? =
        if (total == 0.0) null else part / total

    /**
     * 趋势（首末两点）；点数 < 2 或首值为 0 ⇒ null（调用方须说"点数不足/以 0 起跳"）。
     * 阈值用相对变化：|last-first| ÷ |first| < [FLAT_THRESHOLD] ⇒ FLAT。
     */
    fun trend(first: Double, last: Double): Trend? {
        if (first == 0.0) return null
        val delta = (last - first) / kotlin.math.abs(first)
        return when {
            kotlin.math.abs(delta) < FLAT_THRESHOLD -> Trend.FLAT
            delta > 0 -> Trend.UP
            else -> Trend.DOWN
        }
    }

    /** 中文词（报告/追问共用，避免两处各写一套）。 */
    fun label(trend: Trend): String = when (trend) {
        Trend.UP -> "上涨"
        Trend.DOWN -> "下跌"
        Trend.FLAT -> "持平"
    }
}
