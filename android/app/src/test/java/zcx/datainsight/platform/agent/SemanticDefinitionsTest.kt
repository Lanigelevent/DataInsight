package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 步 5.1 手算金标（`docs/07-tasks/semantic-layer-spec-2026-11-23.md` §3）。
 * 小表：1 月 甲100 乙50；2 月 甲300 乙空 ⇒ 合计 450、数值非空行 3。
 */
class SemanticDefinitionsTest {

    @Test
    fun `行均按数值非空行算 且空行不进分母`() {
        val values = listOf<Double?>(100.0, 50.0, 300.0, null)
        val total = SemanticDefinitions.sum(values)
        assertEquals(450.0, total, 0.0)
        assertEquals(3, SemanticDefinitions.numericRows(values))
        assertEquals(150.0, SemanticDefinitions.rowAvg(total, SemanticDefinitions.numericRows(values))!!, 1e-9)
        // 分母为 0 ⇒ null，不写 0（"空"与 0 是两件事）
        assertNull(SemanticDefinitions.rowAvg(0.0, 0))
    }

    @Test
    fun `占比按全量合计 且总零给空不给零`() {
        val shareA = SemanticDefinitions.share(400.0, 450.0)!!
        val shareB = SemanticDefinitions.share(50.0, 450.0)!!
        assertEquals(0.8888888888888888, shareA, 1e-12)
        assertEquals(0.1111111111111111, shareB, 1e-12)
        assertEquals(1.0, shareA + shareB, 1e-12)
        assertNull(SemanticDefinitions.share(1.0, 0.0))
    }

    @Test
    fun `趋势三态 阈值百分之五`() {
        assertEquals(SemanticDefinitions.Trend.UP, SemanticDefinitions.trend(100.0, 300.0))
        assertEquals(SemanticDefinitions.Trend.DOWN, SemanticDefinitions.trend(300.0, 100.0))
        assertEquals(SemanticDefinitions.Trend.FLAT, SemanticDefinitions.trend(100.0, 104.9))
        assertEquals(SemanticDefinitions.Trend.FLAT, SemanticDefinitions.trend(100.0, 95.1))
        assertNull(SemanticDefinitions.trend(0.0, 10.0))
    }

    @Test
    fun `交叉上限与高基数口径是常量且按拍板值`() {
        assertEquals(400, SemanticDefinitions.CROSS_MAX_CELLS)
        assertEquals(20, SemanticDefinitions.TOP_ROWS)
        assertEquals(0.05, SemanticDefinitions.FLAT_THRESHOLD, 0.0)
        assertTrue(SemanticDefinitions.label(SemanticDefinitions.Trend.FLAT) == "持平")
    }

    @Test
    fun `语义上下文块携带已拍口径且摘要可供渲染`() {
        val context = SemanticDefinitions.context()
        assertEquals(1, context.version)
        assertEquals("数值非空行数", context.rowAvgDenominator)
        assertEquals("全量合计", context.shareDenominator)
        assertEquals(2, context.trendMinPoints)
        assertEquals(400, context.crossMaxCells)
        assertEquals(20, context.topRows)
        assertTrue(context.summaryLines().any { it.contains("5%") })
        assertTrue(context.summaryLines().any { it.contains("400") })
    }
}
