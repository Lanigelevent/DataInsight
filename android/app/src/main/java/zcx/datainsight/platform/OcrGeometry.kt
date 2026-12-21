package zcx.datainsight.platform

/**
 * OCR 重建里的**几何**那一半：谁与谁同一行、列网格怎么切、某个左边界属于第几列。
 *
 * 从 [OcrTable] 里分出来有两个理由，都不是审美：① detekt 的 `TooManyFunctions`（11）
 * 在说这个 object 承担了两种职责——按老规矩**拆职责而不是放门槛**（同批 L 的
 * `healthUsageExtras`）；② 阈值由调用方**传进来**，`OcrTable` 那四枚 `const` 因此是唯一的
 * 数值出处，几何层自己不藏数——藏了就等于给"两边各改一份阈值"留了地方。
 *
 * 零 Android 依赖（D3-D-045）。
 */
internal data class ColumnMeasurement(
    val edges: List<Double>,
    val medianHeight: Double,
    val adjacentGaps: List<Double>,
    val splitGaps: List<Double>,
) {
    val columnCount: Int get() = edges.size
}

internal object OcrGeometry {
    /** 中位数：偶数个取中间两个的平均——与 JS 那份 `median()` 同定义（不同定义会让列数分叉）。 */
    fun median(values: List<Int>): Double {
        if (values.isEmpty()) return 0.0
        val v = values.sorted()
        val mid = v.size / 2
        return if (v.size % 2 == 1) v[mid].toDouble() else (v[mid - 1] + v[mid]) / 2.0
    }

    fun heightOf(block: OcrBlock) = block.bottom - block.top

    /** 竖向重叠 ≥ 较矮框高的 [overlapRatio] ⇒ 同一行。 */
    fun sameRow(a: OcrBlock, b: OcrBlock, overlapRatio: Double): Boolean {
        val shorter = minOf(heightOf(a), heightOf(b))
        if (shorter <= 0) return false
        val overlap = minOf(a.bottom, b.bottom) - maxOf(a.top, b.top)
        return overlap.toDouble() / shorter >= overlapRatio
    }

    /** 形状不成立的块**不静默丢**：由调用方计数并在 notes 里点名原因。 */
    fun usable(blocks: List<OcrBlock>): List<OcrBlock> =
        blocks.filter { it.text.isNotBlank() && it.right > it.left && it.bottom > it.top }
            .sortedWith(compareBy({ it.top }, { it.left }))

    /** 按 y 聚成行（按 top 排好之后贪心成组，组内按左边界排）。 */
    fun clusterRows(kept: List<OcrBlock>, overlapRatio: Double): List<List<OcrBlock>> {
        val rows = mutableListOf<MutableList<OcrBlock>>()
        for (block in kept) {
            val last = rows.lastOrNull()
            if (last != null && last.any { sameRow(it, block, overlapRatio) }) last.add(block) else rows.add(mutableListOf(block))
        }
        return rows.map { it.sortedBy { b -> b.left } }
    }

    /**
     * 列网格：把所有框的**左边界**排序，相邻差 > 全表中位字高 × [gapFactor] 就断一刀。
     *
     * 用左边界而不是中心：单元格左边界是最稳的锚（中心随内容长短漂）；而"间隙多大算换列"
     * 必须有一把与字号同量纲的尺子——绝对像素在截图缩放后会失真，中位字高则跟着图一起缩放。
     */
    fun columnEdges(kept: List<OcrBlock>, gapFactor: Double): List<Double> =
        measureColumns(kept, gapFactor).edges

    /** 长截图分栏的离线测量：把列边界、字高尺度与真正触发换列的间隙一起交回。 */
    fun measureColumns(kept: List<OcrBlock>, gapFactor: Double): ColumnMeasurement {
        val unit = median(kept.map(::heightOf))
        if (unit <= 0.0) return ColumnMeasurement(emptyList(), unit, emptyList(), emptyList())
        val lefts = kept.map { it.left }.distinct().sorted()
        val gaps = lefts.zipWithNext { a, b -> (b - a).toDouble() }
        val groups = mutableListOf<MutableList<Int>>()
        for (left in lefts) {
            val group = groups.lastOrNull()
            if (group != null && left - group.last() <= unit * gapFactor) group.add(left) else groups.add(mutableListOf(left))
        }
        val edges = groups.map { it.map { v -> v.toDouble() }.average() }
        val threshold = unit * gapFactor
        return ColumnMeasurement(edges, unit, gaps, gaps.filter { it > threshold })
    }

    /** 落在哪一列：取最近的列边界（并列时取靠前的那个，与 JS 那份同规则）。 */
    fun nearestEdge(edges: List<Double>, left: Int): Int {
        if (edges.isEmpty()) return -1
        var best = 0
        var bestGap = kotlin.math.abs(left - edges[0])
        for (i in 1 until edges.size) {
            val gap = kotlin.math.abs(left - edges[i])
            if (gap < bestGap) { best = i; bestGap = gap }
        }
        return best
    }
}
