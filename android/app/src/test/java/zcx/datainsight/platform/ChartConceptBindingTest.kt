package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChartConceptBindingTest {

    private val table = ResultShape.Table(
        columns = listOf(TableColumn("门店", "text"), TableColumn("销售额", "number"), TableColumn("日期", "text")),
        rows = listOf(
            listOf("东店", "1200", "2024-01"),
            listOf("西店", "900", "2024-02"),
            listOf("南店", "300", "2024-03"),
        ),
        facts = emptyList(),
        viaKey = "",
        viaLabel = "",
        expandedNote = "",
    )

    @Test
    fun `选门店与销售额出条形，选日期与销售额出折线`() {
        val bar = ChartConceptBinding.bind(table, "门店", "销售额")
        assertEquals(ChartKind.Bar, bar!!.kind)
        assertEquals("门店", bar.labelColumn)
        assertEquals("销售额", bar.valueColumn)

        val line = ChartConceptBinding.bind(table, "日期", "销售额")
        assertEquals(ChartKind.Line, line!!.kind)
    }

    @Test
    fun `指标不是数值或列不在表里就不绑`() {
        assertTrue(ChartConceptBinding.validate(table, "门店", "日期").orEmpty().contains("不是数值"))
        assertNull(ChartConceptBinding.bind(table, "门店", "日期"))
        assertTrue(ChartConceptBinding.validate(table, "不存在", "销售额").orEmpty().contains("不在结果里"))
        assertNull(ChartConceptBinding.bind(table, "门店", "门店"))
    }

    @Test
    fun `候选对齐全且与自动形状同点`() {
        val choices = ChartConceptBinding.candidates(table)
        assertTrue(choices.any { it.dimension == "门店" && it.metric == "销售额" })
        assertTrue(choices.any { it.dimension == "日期" && it.metric == "销售额" })
        val manual = ChartConceptBinding.bind(table, "门店", "销售额")!!
        val auto = ChartShapes.fromTable(table)!!
        assertEquals(auto.points, manual.points)
    }
}
