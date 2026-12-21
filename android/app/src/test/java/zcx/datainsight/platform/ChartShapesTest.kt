package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 结果图的判据：**能画才画、画出的每个数都能在表里找到、认不出就退回表格**。
 *
 * 这里是"形状驱动"的底线——不认能力名、不写专用图；引擎新加一条返回
 * label/value 表的能力，界面自动有图，靠的就是这几条判据。
 */
class ChartShapesTest {
    private fun table(
        columns: List<String>,
        rows: List<List<String>>,
        types: List<String?> = columns.map { null },
    ) = ResultShape.Table(
        columns = columns.mapIndexed { index, name -> TableColumn(name, types.getOrNull(index)) },
        rows = rows,
        facts = emptyList(),
        viaKey = "items",
        viaLabel = "候选 items",
        expandedNote = "",
    )

    @Test
    fun `标签列加数值列画条形并带上占比`() {
        val chart = ChartShapes.fromTable(
            table(
                columns = listOf("label", "value", "share", "count"),
                rows = listOf(
                    listOf("东店", "2400", "0.3", "3"),
                    listOf("西店", "5400", "0.7", "3"),
                ),
                types = listOf("text", "number", "number", "number"),
            ),
        )
        assertEquals(ChartKind.Bar, chart?.kind)
        assertEquals("label", chart?.labelColumn)
        assertEquals("value", chart?.valueColumn)
        assertEquals(listOf("东店", "西店"), chart?.points?.map { it.label })
        assertEquals(listOf(2400.0, 5400.0), chart?.points?.map { it.value })
        assertEquals(0.3, chart?.points?.first()?.share ?: -1.0, 0.0001)
    }

    @Test
    fun `月份标签画折线`() {
        val chart = ChartShapes.fromTable(
            table(
                columns = listOf("月份", "销售额"),
                rows = listOf(
                    listOf("2024-01", "1200"),
                    listOf("2024-02", "900"),
                    listOf("2024-03", "300"),
                ),
            ),
        )
        assertEquals(ChartKind.Line, chart?.kind)
        assertEquals(3, chart?.points?.size)
    }

    @Test
    fun `负值行不画进图但如实计数`() {
        val chart = ChartShapes.fromTable(
            table(
                columns = listOf("label", "value"),
                rows = listOf(
                    listOf("东店", "2400"),
                    listOf("西店", "5400"),
                    listOf("回流", "-800"),
                ),
            ),
        )
        assertEquals(2, chart?.points?.size)
        assertEquals(1, chart?.skipped)
    }

    @Test
    fun `认不出的表返回空——不拿数值列硬充标签`() {
        val chart = ChartShapes.fromTable(
            table(
                columns = listOf("value", "share"),
                rows = listOf(listOf("2400", "0.3"), listOf("5400", "0.7")),
            ),
        )
        assertNull(chart)
    }

    @Test
    fun `只有一行不画图`() {
        val chart = ChartShapes.fromTable(
            table(columns = listOf("label", "value"), rows = listOf(listOf("东店", "2400"))),
        )
        assertNull(chart)
    }

    @Test
    fun `千分位与百分号按同一套口径解析`() {
        assertEquals(1234567.0, ChartShapes.parseNumber("1,234,567") ?: -1.0, 0.0001)
        assertEquals(0.423, ChartShapes.parseNumber("42.3%") ?: -1.0, 0.0001)
        assertEquals(88.0, ChartShapes.parseNumber("¥88") ?: -1.0, 0.0001)
        assertNull(ChartShapes.parseNumber("12 万"))
        assertNull(ChartShapes.parseNumber("东店"))
    }

    @Test
    fun `超过十二个点只画前十二个并说明`() {
        val rows = (1..15).map { listOf("G$it", "${it * 10}") }
        val chart = ChartShapes.fromTable(table(columns = listOf("label", "value"), rows = rows))
        assertEquals(ChartShapes.MaxPoints, chart?.points?.size)
        assertEquals(3, chart?.skipped)
        assertEquals("G1", chart?.points?.first()?.label)
        assertTrue(chart?.points?.last()?.label == "G12")
    }

    /**
     * 单位与少画的说明要**读得出去**（挂账批 B 第二条）。
     *
     * `unit` 过去由形状层生产（数值列带百分号 ⇒ "%"）却没有任何消费方：屏上那一格 `display`
     * 自带百分号，看不出缺了单位，但读屏等价物与导出的 Markdown 里的 "40" 到底是 40% 还是
     * 40 个单位，用户只能猜。生产了就得有人读，否则那一格是个假字段。
     */
    @Test
    fun `百分数列的单位进图名与读屏等价物`() {
        val chart = ChartShapes.fromTable(
            table(
                columns = listOf("label", "占比"),
                rows = listOf(listOf("东店", "40%"), listOf("西店", "60%")),
            ),
        )
        assertEquals("%", chart?.unit)
        assertEquals("占比（%）", chart?.valueTitle)
        // 少画为 0 时不编一句说明（空串，界面与导出都不摆空话）
        assertEquals("", chart?.skippedSuffix)
    }

    /** 没有单位就不摆空括号；有少画才出那句简短说明——两格都不许由缺省冒充。 */
    @Test
    fun `无单位不摆空括号且少画才出说明`() {
        val plain = ChartShapes.fromTable(
            table(
                columns = listOf("label", "value"),
                rows = listOf(listOf("东店", "2400"), listOf("西店", "5400"), listOf("回流", "-800")),
            ),
        )
        assertEquals("", plain?.unit)
        assertEquals("value", plain?.valueTitle)
        assertEquals(1, plain?.skipped)
        assertEquals("（另有 1 个点没画进图）", plain?.skippedSuffix)
    }

    // ---------------------------------- D12 EX-11 第 8 步：空标签不许"静默少一条"，也不许冒充业务标签

    @Test
    fun `空标签不画进图，但如实计入没画的条数`() {
        // 注释早就写了"空标签计入 skipped"，代码却只在标签非空时计数 ⇒ 表里三行、图上两根、
        // 下面一句"有 0 个点没画"。少的那条必须在纸面上出现。
        val chart = ChartShapes.fromTable(
            table(
                columns = listOf("label", "value"),
                rows = listOf(listOf("东店", "2400"), listOf("", "5400"), listOf("西店", "300")),
            ),
        )
        assertEquals(listOf("东店", "西店"), chart?.points?.map { it.label })
        assertEquals("少一条就得说一条：空标签也计入 skipped", 1, chart?.skipped)
    }

    @Test
    fun `空值被转成字符串的字面量不当业务标签`() {
        // undefined / null / NaN / 缺值记号是"这里没有名字"，不是一个组的名字：
        // 画出来就成了"undefined 店占比 40%"这种谎（引擎 String(undefined) 正是这条路）。
        val chart = ChartShapes.fromTable(
            table(
                columns = listOf("label", "value"),
                rows = listOf(
                    listOf("东店", "2400"),
                    listOf("undefined", "5400"),
                    listOf("null", "600"),
                    listOf("NaN", "700"),
                    listOf("—", "800"),
                    listOf("（空）", "900"),
                ),
            ),
        )
        assertEquals(listOf("东店", "（空）"), chart?.points?.map { it.label })
        assertEquals(4, chart?.skipped)
    }

    @Test
    fun `纯空白与全角破折号同样不算标签`() {
        assertFalse(ChartShapes.isRealLabel("   "))
        assertFalse(ChartShapes.isRealLabel("UNDEFINED"))
        assertFalse(ChartShapes.isRealLabel("Null"))
        assertFalse(ChartShapes.isRealLabel("–"))
        // 真实数据里的名字不许被误杀：带空格、带数字、带连字符的组名都要照画
        assertTrue(ChartShapes.isRealLabel(" 东店 "))
        assertTrue(ChartShapes.isRealLabel("A-3 仓"))
        assertTrue(ChartShapes.isRealLabel("2024-Q1"))
    }
}
