package zcx.datainsight.platform

/**
 * 把"带框的文本块"重建成表格（D3-D-056 第 7 条）——与 `stepx/lib/ocr-table.js` **同一套口径**。
 *
 * 为什么要两份同源而不是"界面自己随便拼一下"：同一张表截图，界面上预览的样子与引擎侧
 * 将来直接吃到的形状必须是同一个重建结果；两份各写一遍早晚分叉，所以既有惯例是
 * **跨语言同一份口径 + 夹具对拍**（ShareCrypto / SseParser / InlineMarkdown 同族），
 * 四枚阈值与那份易混字形名单由 `android/ci-probe.mjs` 的 `ocr-table` 判据**逐字对账**。
 *
 * **ML Kit 捆绑模型不给逐字置信度**——这是事实。所以"未确认"只由量得出来的形状推出：
 * ① 这一行缺了这一格（漏读）；② 框高偏离本行中位高度太多；③ 看着像数字却混着易混字形
 * （`O o I l b B Z S G`，那是"0 读成 O"的形状）。第 ③ 条同时是数值推断的闸门：
 * 被标未确认的格所在的那一列，不许自动判成数值列（D3-D-056 第 6 条）。
 *
 * 几何那一半（谁与谁同一行、列网格、落哪一列）住在 [OcrGeometry]，阈值由这里传进去——
 * 这两次搬家都是 detekt 在说"职责混了"（`LongMethod` / `CyclomaticComplexMethod` /
 * `TooManyFunctions`），处置是**拆职责，不放门槛**（同批 L 的 `healthUsageExtras`）。
 */
data class OcrBlock(val text: String, val left: Int, val top: Int, val right: Int, val bottom: Int)

/** 重建出的表格：`rows` 与 `uncertain` 都**不含表头那一行**（表头由第一行当）。 */
data class OcrGrid(
    val header: List<String>,
    val rows: List<List<String>>,
    val uncertain: List<List<Boolean>>,
    val notes: List<String>,
    val blocks: Int,
    val rejected: Int,
    val columns: Int,
    val partialRows: Int,
)

object OcrTable {
    /** 竖向重叠 ≥ 较矮框高的这个比例 ⇒ 同一行。 */
    const val ROW_OVERLAP_RATIO = 0.5

    /** 相邻左边界差 > 全表中位字高 × 这个系数 ⇒ 换一列。 */
    const val GAP_HEIGHT_FACTOR = 0.75

    /** 框高偏离本行中位高度超过这个比例 ⇒ 这一格未确认。 */
    const val HEIGHT_DEV_RATIO = 0.4

    /** 数字上下文里最容易读错的字形（0/O、1/l、5/S、8/B、2/Z）。 */
    const val CONFUSABLE_GLYPHS = "OoIlbBZSG"

    private const val NUMERICISH = "^[0-9,.\\-+%()\\s¥\$€]+\$"

    /** 一格可能挤进多个块：**每一块的高度都要留着**，JS 那份按"任一子块离群即离群"判。 */
    private class Cell(first: String, firstHeight: Int) {
        var text: String = first
            private set

        val heights: MutableList<Int> = mutableListOf(firstHeight)

        fun append(more: String, height: Int) {
            text += more
            heights.add(height)
        }
    }

    /** ③ 归位：同一格挤进两个块时**拼起来**（漏切列的形状要看得见，不能静默只留前一半）。 */
    private fun placeCells(row: List<OcrBlock>, edges: List<Double>): Array<Cell?> {
        val cells = arrayOfNulls<Cell>(edges.size)
        for (block in row) {
            val col = OcrGeometry.nearestEdge(edges, block.left)
            if (col < 0) continue
            val cell = cells[col]
            if (cell == null) {
                cells[col] = Cell(block.text, OcrGeometry.heightOf(block))
            } else {
                cell.append(block.text, OcrGeometry.heightOf(block))
            }
        }
        return cells
    }

    /** 一格该不该被信：缺格 / 框高离群 / 数字里混易混字形。 */
    private fun cellUncertain(cell: Cell?, rowMedian: Double): Boolean = when {
        cell == null -> true
        rowMedian > 0.0 &&
            cell.heights.any { kotlin.math.abs(it - rowMedian) / rowMedian > HEIGHT_DEV_RATIO } -> true
        looksNumericButConfusable(cell.text) -> true
        else -> false
    }

    private fun flagRow(row: Array<Cell?>, widest: Int): Pair<List<String>, List<Boolean>> {
        val rowMedian = OcrGeometry.median(row.filterNotNull().flatMap { it.heights })
        val texts = (0 until widest).map { c -> row.getOrNull(c)?.text ?: "" }
        val flags = (0 until widest).map { c -> cellUncertain(row.getOrNull(c), rowMedian) }
        return texts to flags
    }

    private fun emptyGrid(rejected: Int): OcrGrid {
        /* 一个框都没剩下时也要把"被挡掉几块"说出来——与 JS 那份同一口径（两条红先于行为写出来）。 */
        val notes = mutableListOf("一个可用的文本框都没有：没有表格可重建（不猜、不凭空补一行）")
        if (rejected > 0) {
            notes.add("$rejected 个块形状不成立被挡在外面（坐标缺失或右下不大于左上），没有静默当成空文本")
        }
        return OcrGrid(
            header = emptyList(), rows = emptyList(), uncertain = emptyList(),
            notes = notes,
            blocks = 0, rejected = rejected, columns = 0, partialRows = 0,
        )
    }

    /** 主入口。缺格给空串，所以只有配上 `uncertain` 才分得开"漏读"与"这格确实是空的"。 */
    fun build(blocks: List<OcrBlock>): OcrGrid {
        val kept = OcrGeometry.usable(blocks)
        val rejected = blocks.size - kept.size
        if (kept.isEmpty()) return emptyGrid(rejected)
        val edges = OcrGeometry.columnEdges(kept, GAP_HEIGHT_FACTOR)
        val grid = OcrGeometry.clusterRows(kept, ROW_OVERLAP_RATIO).map { placeCells(it, edges) }
        val widest = grid.maxOfOrNull { row -> row.count { it != null } } ?: 0
        val partial = grid.count { row -> row.count { it != null } < widest }
        val matrix = grid.map { flagRow(it, widest) }
        val header = matrix.firstOrNull()?.first ?: emptyList()
        return OcrGrid(
            header = header,
            rows = matrix.drop(1).map { it.first },
            uncertain = matrix.drop(1).map { it.second },
            notes = notesFor(grid.size, widest, partial, rejected, header),
            blocks = kept.size,
            rejected = rejected,
            columns = widest,
            partialRows = partial,
        )
    }

    private fun notesFor(rowCount: Int, widest: Int, partial: Int, rejected: Int, header: List<String>): List<String> {
        val notes = mutableListOf<String>()
        if (partial > 0) {
            notes.add("$partial/$rowCount 行没读满 $widest 列：缺的那些格一律标\"未确认\"，不拿空串冒充\"这格是空的\"")
        }
        if (rejected > 0) {
            notes.add("$rejected 个块形状不成立被挡在外面（坐标缺失或右下不大于左上），没有静默当成空文本")
        }
        notes.add("ML Kit 捆绑模型不给逐字置信度：这里的\"未确认\"来自可测量的形状（缺格 / 框高离群 / 数字里混易混字形），不是编出来的分数")
        if (header.any { it.isBlank() }) {
            notes.add("首行有空标题：按第一行当表头是这一层的默认，标题本身没读全时请让用户在预览里补")
        }
        return notes
    }

    /** "看着像数字、却混了易混字形"——必须**真的含数字**且**真的含一个易混字形**。 */
    fun looksNumericButConfusable(text: String): Boolean {
        val stripped = text.filterNot { CONFUSABLE_GLYPHS.contains(it) }
        if (stripped.isEmpty()) return false
        if (!Regex(NUMERICISH).matches(stripped)) return false
        return stripped.any { it.isDigit() } && text.any { CONFUSABLE_GLYPHS.contains(it) }
    }

    /** 数值推断的闸门（D3-D-056 第 6 条）：一列里只要有一格未确认，这一列就不许自动判成数值列。 */
    fun numericEligible(grid: OcrGrid): List<Pair<String, Boolean>> =
        grid.header.mapIndexed { c, name -> name to grid.uncertain.none { row -> row.getOrNull(c) == true } }
}
