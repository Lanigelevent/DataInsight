package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * S5：正文呈现单元的分块与列宽（从 UI 私有件搬到平台层后的行为锁）。
 *
 * 钉四件事：① 连续表格行成一块、其余一行一块；② 表头只吃真正是表头的那一行；
 * ③ 列宽按块内最长单元格定并夹在 4..26；④ 折叠时"还剩多少字"的口径。
 */
class BodyPiecesTest {

    private fun head(vararg cells: String) = ReportLine(ReportLineKind.TableHead, cells.joinToString("|"), cells.toList())
    private fun row(vararg cells: String) = ReportLine(ReportLineKind.TableRow, cells.joinToString("|"), cells.toList())
    private fun para(text: String) = ReportLine(ReportLineKind.Paragraph, text)

    @Test
    fun `连续表格行成一块其余一行一块`() {
        val pieces = BodyPieces.of(
            listOf(
                para("前言。"),
                head("门店", "金额"),
                row("东店", "1200"),
                row("西店", "5400"),
                para("结尾。"),
            ),
        )
        assertEquals(3, pieces.size)
        assertTrue(pieces[0] is BodyPiece.Line)
        val table = pieces[1] as BodyPiece.Table
        assertEquals(2, table.rows.size)
        assertEquals(2, table.weights.size)
        assertTrue(pieces[2] is BodyPiece.Line)
    }

    @Test
    fun `表头只吃真正是表头的那一行`() {
        val pieces = BodyPieces.of(listOf(row("A", "B"), row("1", "2")))
        val table = pieces.single() as BodyPiece.Table
        assertEquals("没有表头时第一行留在 rows 里", null, table.head)
        assertEquals(2, table.rows.size)
    }

    @Test
    fun `列宽按最长单元格定并夹在上下限`() {
        val long = "长".repeat(40)
        val pieces = BodyPieces.of(listOf(head("A", "B", "C"), row("1", long, "中")))
        val weights = (pieces.single() as BodyPiece.Table).weights
        assertEquals(listOf(4f, 26f, 4f), weights)
    }

    @Test
    fun `列数在无表头时由第一行决定`() {
        val pieces = BodyPieces.of(listOf(row("A", "B", "CCCCCC"), row("1", "2", "3")))
        val table = pieces.single() as BodyPiece.Table
        assertEquals(3, table.weights.size)
        assertEquals("第三列比下限长时就按实际长度", 6f, table.weights[2])
    }

    @Test
    fun `两张表被段落分开`() {
        val pieces = BodyPieces.of(
            listOf(
                head("A"), row("1"),
                para("中间。"),
                head("B"), row("2"),
            ),
        )
        assertEquals(3, pieces.size)
        assertTrue(pieces[0] is BodyPiece.Table && pieces[2] is BodyPiece.Table)
    }

    @Test
    fun `折叠字数口径是表头加各行文本`() {
        val table = BodyPiece.Table(
            head = head("门店", "金额"),
            rows = listOf(row("东店", "1200"), row("西店", "5400")),
            weights = listOf(4f, 4f),
        )
        val expected = "门店|金额".length + "东店|1200".length + "西店|5400".length
        assertEquals(expected, BodyPieces.chars(table))
        assertEquals("一行字".length, BodyPieces.chars(BodyPiece.Line(para("一行字"))))
    }

    @Test
    fun `空输入给空块`() {
        assertTrue(BodyPieces.of(emptyList()).isEmpty())
    }
}