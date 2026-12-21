package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * OCR 表格重建的判据（D3-D-056 第 7 条）。
 *
 * 这里的每一组输入与期望，与 `stepx/test/format-check.js` 第 [9] 节**逐字同形**
 * （同一张表、同一个缺格、同一个 `3,4O0`、同一个半高框）：两份实现各自跑同一套夹具，
 * 对不上就是分叉。尺子全部来自被验对象之外——期望写成"这一格该不该被信"的结论，
 * 而不是"代码走到哪个分支"。
 */
class OcrTableTest {

    private fun cell(text: String, col: Int, row: Int) = OcrBlock(
        text = text,
        left = 40 + col * 160,
        top = 30 + row * 44,
        right = 40 + col * 160 + 120,
        bottom = 30 + row * 44 + 28,
    )

    private fun sample(): List<OcrBlock> {
        val out = mutableListOf<OcrBlock>()
        listOf("门店", "销量", "金额").forEachIndexed { c, t -> out.add(cell(t, c, 0)) }
        listOf(
            listOf("东店", "120", "3,400"),
            listOf("西店", "88", "2,150"),
            listOf("南店", "7", "980"),
        ).forEachIndexed { i, row -> row.forEachIndexed { c, t -> out.add(cell(t, c, i + 1)) } }
        return out
    }

    @Test
    fun `一张完好的表 三列三行 零未确认`() {
        val t = OcrTable.build(sample())
        assertEquals(listOf("门店", "销量", "金额"), t.header)
        assertEquals(3, t.rows.size)
        assertEquals(listOf("东店", "120", "3,400"), t.rows[0])
        assertEquals(0, t.uncertain.flatten().count { it })
        assertEquals(0, t.rejected)
        assertEquals(12, t.blocks)
    }

    @Test
    fun `少读一格时那一格标未确认 且所在列不许自动进数值推断`() {
        val t = OcrTable.build(sample().filterNot { it.text == "980" })
        assertEquals(listOf("南店", "7", ""), t.rows[2])
        assertTrue("缺格必须被标出来：空串不等于这格确实是空的", t.uncertain[2][2])
        assertFalse(t.uncertain[2][0])
        assertEquals(1, t.partialRows)
        val eligible = OcrTable.numericEligible(t).toMap()
        assertEquals(false, eligible["金额"])
        assertEquals(true, eligible["销量"])
    }

    @Test
    fun `数字里混易混字形标未确认 纯字母列不被整列误标`() {
        val t = OcrTable.build(sample().map { if (it.text == "3,400") it.copy(text = "3,4O0") else it })
        assertTrue(t.uncertain[0][2])
        assertEquals(0, t.uncertain[0].count { it } - 1)
        assertEquals(false, OcrTable.numericEligible(t).toMap()["金额"])
        // 「门店」那一列全是字母：一个都没被标
        assertTrue(t.uncertain.all { !it[0] })
    }

    @Test
    fun `框高离群那一格标未确认`() {
        val t = OcrTable.build(sample().map { if (it.text == "88") it.copy(bottom = it.top + 10) else it })
        assertEquals(1, t.uncertain.flatten().count { it })
        assertTrue(t.uncertain[1][1])
    }

    @Test
    fun `空输入不猜 坏形状不静默丢`() {
        val empty = OcrTable.build(emptyList())
        assertEquals(0, empty.columns)
        assertTrue(empty.notes[0].contains("没有表格可重建"))
        val bad = OcrTable.build(listOf(OcrBlock("x", 0, 0, 0, 0), OcrBlock("", 0, 0, 9, 9)))
        assertEquals(2, bad.rejected)
        assertEquals(0, bad.blocks)
        // 连"一个框都没剩下"这一支也得出声：只报"没有表格"会把"宿主把 Rect 映射错了"读成"图上没字"
        assertTrue(bad.notes.any { it.contains("个块形状不成立") })
    }

    @Test
    fun `口径话术说明未确认来自可测量的形状而不是编出来的分数`() {
        val t = OcrTable.build(sample())
        assertTrue(t.notes.any { it.contains("不给逐字置信度") && it.contains("不是编出来的分数") })
    }

    @Test
    fun `同一格挤进两个块时拼起来而不是静默只留前一半`() {
        val blocks = sample().toMutableList()
        blocks.add(OcrBlock("00", 40 + 2 * 160 + 4, 30 + 1 * 44, 40 + 2 * 160 + 60, 30 + 1 * 44 + 28))
        val t = OcrTable.build(blocks)
        assertEquals("3,40000", t.rows[0][2])
    }

    @Test
    fun `易混字形判定要同时有数字与易混字形`() {
        assertTrue(OcrTable.looksNumericButConfusable("12O5"))
        assertFalse("纯字母不是数值误读的形状", OcrTable.looksNumericButConfusable("OSS"))
        assertFalse("全是数字没有易混字形", OcrTable.looksNumericButConfusable("1205"))
    }
}
