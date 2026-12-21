package zcx.datainsight.platform

import com.stragent.core.csv.Csv
import com.stragent.core.dataset.AggregateItem
import com.stragent.core.dataset.datasetFromParsed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.ColumnRoles
import zcx.datainsight.platform.agent.FactLedger
import zcx.datainsight.platform.agent.FactLedgerBuilder

/**
 * 账本供图（批 CO-2 / D-6 的"诚实补路"）：进程内那路的图只能从**本轮事实**取点，
 * 且引擎那一侧的规矩要在这里逐条钉住——点不够不画、少画要数得出来、名字不许编。
 */
class LedgerChartsTest {
    private val channelCsv = "月份,渠道,金额\n2026-01,线上,10\n2026-02,线上,12\n2026-01,门店,5\n2026-02,门店,7\n"

    private fun ledgerOf(csv: String, name: String): FactLedger =
        FactLedgerBuilder.build(datasetFromParsed(name, 0L, Csv.parseDelimited(csv)), ColumnRoles())

    @Test
    fun 有分组就有一张结构分布图() {
        val ledger = ledgerOf(channelCsv, "渠道表")
        val charts = LedgerCharts.of(ledger)
        assertEquals("账本里有分组就该有图（留空会把本可成立的证据读成缺陷）", 1, charts.size)
        val chart = charts[0]
        assertEquals("structure", chart.id)
        assertTrue("标题要带上账本用的维度列名，实际「${chart.title}」", chart.title.contains(ledger.dimensionColumn))
        assertTrue("标题形状与引擎那路同字：结构分布 · …", chart.title.startsWith("结构分布 · "))
        assertEquals(ledger.aggregates.size, chart.series.points.size)
    }

    @Test
    fun 点的数值逐字来自账本不加工() {
        val ledger = ledgerOf(channelCsv, "渠道表")
        val points = LedgerCharts.of(ledger)[0].series.points
        for ((index, point) in points.withIndex()) {
            val item = ledger.aggregates[index]
            assertEquals(item.label, point.label)
            assertEquals(item.value, point.value, 0.0)
            assertEquals("显示文本就是那个数本身，不许换一套格式", item.value.toString(), point.display)
        }
    }

    @Test
    fun 单根柱子不画() {
        val ledger = ledgerOf("月份,渠道,金额\n2026-01,线上,10\n", "只有一组")
        assertTrue("点少于两个 ⇒ 交空表（摆一根柱子是噪声）", LedgerCharts.of(ledger).isEmpty())
    }

    @Test
    fun 没有分组就没有图() {
        val empty = ledgerOf("月份,金额\n", "空表")
        assertTrue(LedgerCharts.of(empty).isEmpty())
        assertTrue("空账本的 aggregates 本身就该是空", empty.aggregates.isEmpty())
    }

    /**
     * 上限这一档**故意不从 CSV 造**：15 行各不相同的渠道，账本实测只交出 **9** 个分组
     * （为什么是 9 条没查——那是 core 那侧的口径，本层不替它编原因）。
     * 拿它测本层那把 12 的闸会测出一个永远到不了的分支，所以直接把分组改成 15 条：
     * 要证的是"账本交出 15 条时，本层只画 12 条并把少画的 3 条报出来"。
     */
    @Test
    fun 超出上限的点要在少画里数得出来() {
        val base = ledgerOf(channelCsv, "多组表")
        val many = base.copy(aggregates = (1..LedgerCharts.MAX_POINTS + 3).map { AggregateItem("渠道$it", it.toDouble(), 0.05, 1) })
        val chart = LedgerCharts.of(many)[0]
        assertEquals("画出来的点数就是上限", LedgerCharts.MAX_POINTS, chart.series.points.size)
        assertEquals(
            "少画的三个必须在 skipped 里看得见（图下那句「有 N 个分组没画」靠它）",
            3,
            chart.series.skipped,
        )
    }

    @Test
    fun 没有账本就交空表不猜点() {
        assertTrue("账本可选入参缺席时不许凭空画一张图", LedgerCharts.of(null).isEmpty())
    }

    @Test
    fun 认不出维度名就兜底不编名() {
        val ledger = ledgerOf(channelCsv, "渠道表").copy(dimensionColumn = "", valueColumn = "")
        val chart = LedgerCharts.of(ledger)[0]
        assertTrue("兜底名与引擎同字：未标注分组列，实际「${chart.title}」", chart.title.contains("未标注分组列"))
        assertEquals("未标注指标列", chart.series.valueColumn)
    }
}
