package zcx.datainsight.platform

/**
 * 正文的呈现单元：单行，或一整块表格（列宽按块内最长单元格定，行与行才对得齐）。
 *
 * S5：原住在 `ui/screens/AgentModule.kt`（私有），只能靠界面截图看；搬到平台层后
 * 属于 detekt 零容忍射程，JVM 单测直接钉"表格成块、权重夹住、不丢行"。
 */
sealed class BodyPiece {
    data class Line(val line: ReportLine) : BodyPiece()
    data class Table(val head: ReportLine?, val rows: List<ReportLine>, val weights: List<Float>) : BodyPiece()
}

object BodyPieces {
    /** 列宽权重下限/上限（再窄也读得出字，再宽也留得住邻列）。 */
    private const val MIN_CELL_WEIGHT = 4
    private const val MAX_CELL_WEIGHT = 26

    /** 把解析出来的行串成块：连续的表格行归成一张表，其余一行一块。 */
    fun of(lines: List<ReportLine>): List<BodyPiece> {
        val out = ArrayList<BodyPiece>()
        var index = 0
        while (index < lines.size) {
            val line = lines[index]
            if (!isTableLine(line)) {
                out.add(BodyPiece.Line(line))
                index++
                continue
            }
            val head = line.takeIf { it.kind == ReportLineKind.TableHead }
            if (head != null) index++
            val rows = ArrayList<ReportLine>()
            while (index < lines.size && lines[index].kind == ReportLineKind.TableRow) {
                rows.add(lines[index])
                index++
            }
            out.add(BodyPiece.Table(head, rows, weightsOf(head, rows)))
            if (head == null && rows.isEmpty()) index++ // 防御：孤立的 TableRow 归类错误时不许原地打转
        }
        return out
    }

    /** 正文的"字数"口径（分段加载时按它算被折叠掉多少字）：表头 + 各行文本，不含分隔符。 */
    fun chars(piece: BodyPiece): Int = when (piece) {
        is BodyPiece.Line -> piece.line.text.length
        is BodyPiece.Table -> (piece.head?.text?.length ?: 0) + piece.rows.sumOf { it.text.length }
    }

    private fun isTableLine(line: ReportLine): Boolean =
        line.kind == ReportLineKind.TableHead || line.kind == ReportLineKind.TableRow

    /** 列宽按块内最长单元格定，夹在 [MIN_CELL_WEIGHT]..[MAX_CELL_WEIGHT]。 */
    private fun weightsOf(head: ReportLine?, rows: List<ReportLine>): List<Float> {
        val columns = (head?.cells ?: rows.firstOrNull()?.cells ?: emptyList()).size
        return (0 until columns).map { column ->
            var longest = MIN_CELL_WEIGHT
            val headCell = head?.cells?.getOrNull(column)
            if (headCell != null && headCell.length > longest) longest = headCell.length
            for (row in rows) {
                val width = row.cells.getOrNull(column)?.length ?: 0
                if (width > longest) longest = width
            }
            longest.coerceAtMost(MAX_CELL_WEIGHT).toFloat()
        }
    }
}
