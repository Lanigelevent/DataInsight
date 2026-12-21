package zcx.datainsight.platform.dataset

import com.stragent.core.dataset.Dataset

/** insight_filter_rows 在上游无对应物（契约 §6），App 侧新写纯层；不改原数据、不截断单元格。 */
enum class FilterOp { EQ, NE, GT, LT, GE, LE, CONTAINS }

data class RowFilterResult(val rows: List<List<String>>, val matched: Int, val total: Int)

object RowFilter {
    fun filter(dataset: Dataset, columnIndex: Int, op: FilterOp, raw: String): RowFilterResult {
        require(columnIndex in dataset.columns.indices) { "列下标越界：$columnIndex" }
        val num = raw.toDoubleOrNull()
        val out = dataset.rows.filter { row -> matches(row.getOrElse(columnIndex) { "" }, op, raw, num) }
        return RowFilterResult(out, out.size, dataset.rows.size)
    }

    private fun matches(cell: String, op: FilterOp, needle: String, num: Double?): Boolean = when (op) {
        FilterOp.EQ -> cell == needle
        FilterOp.NE -> cell != needle
        FilterOp.CONTAINS -> cell.contains(needle)
        else -> compareNum(cell.toDoubleOrNull(), num, op)
    }

    /** 数值比较任一侧读不成则不匹配（读不到≠匹配，C-079）；非数值算子走不到这里。 */
    private fun compareNum(a: Double?, b: Double?, op: FilterOp): Boolean {
        if (a == null || b == null) return false
        return when (op) {
            FilterOp.GT -> a > b
            FilterOp.LT -> a < b
            FilterOp.GE -> a >= b
            FilterOp.LE -> a <= b
            else -> false
        }
    }
}
