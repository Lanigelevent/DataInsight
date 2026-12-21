package zcx.datainsight.platform.agent

import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.dataset.FilterOp
import zcx.datainsight.platform.dataset.RowFilter

private fun ds(csv: String) = datasetFromParsed("t", 0L, Csv.parseDelimited(csv))

class FactLedgerTest {
    private val csv = "月,门店,金额\n2024-01,A,10\n2024-02,A,20\n2024-03,A,5\n2024-01,B,50\n2024-02,B,50\n2024-03,B,50\n"

    @Test
    fun `账本组装出列画像聚合与异常且brief非空`() {
        val l = FactLedgerBuilder.build(ds(csv))
        assertEquals(6, l.rows)
        assertTrue(l.columns.isNotEmpty())
        assertTrue(l.aggregates.isNotEmpty())
        assertNotNull(l.anomalies)
        assertTrue(l.brief.isNotBlank())
    }

    @Test
    fun `空数据给空账本不假装统计过`() {
        val l = FactLedgerBuilder.build(ds("月,门店,金额\n"))
        assertEquals(0, l.rows)
        assertTrue(l.columns.isEmpty())
        assertTrue(l.aggregates.isEmpty())
        assertEquals("", l.brief)
        assertNull(l.trend)
        assertNull(l.cross)
    }

    @Test
    fun `topFacts受k限制且不含LOW`() {
        val l = FactLedgerBuilder.build(ds(csv))
        val top = l.topFacts(2)
        assertTrue(top.size <= 2)
        assertTrue(top.none { it.startsWith("LOW/") })
    }

    @Test
    fun `topFacts零不抛`() {
        assertTrue(FactLedgerBuilder.build(ds(csv)).topFacts(0).isEmpty())
    }

    @Test
    fun `列角色覆盖默认挑列`() {
        val d = ds(csv)
        val l = FactLedgerBuilder.build(d, ColumnRoles(metric = 2, dimension = 1))
        assertTrue(l.aggregates.isNotEmpty())
    }
}

class RowFilterTest {
    private val csv = "门店,金额\nA,10\nB,20\nA,30\n"

    @Test
    fun `EQ只命中相等行且不改动原数据`() {
        val d = ds(csv)
        val r = RowFilter.filter(d, 0, FilterOp.EQ, "A")
        assertEquals(2, r.matched)
        assertEquals(3, r.total)
        assertEquals(3, d.rows.size)
    }

    @Test
    fun `GT数值比较与读不成不匹配`() {
        val d = ds(csv)
        assertEquals(2, RowFilter.filter(d, 1, FilterOp.GT, "10").matched)
        assertEquals(0, RowFilter.filter(d, 0, FilterOp.GT, "10").matched) // 文本列读不成数值
        assertEquals(0, RowFilter.filter(d, 1, FilterOp.GT, "abc").matched)
    }

    @Test
    fun `CONTAINS与NE`() {
        val d = ds(csv)
        assertEquals(3, RowFilter.filter(d, 0, FilterOp.CONTAINS, "").matched)
        assertEquals(1, RowFilter.filter(d, 0, FilterOp.NE, "A").matched)
    }

    @Test(expected = IllegalArgumentException::class)
    fun `越界列下标抛错不静默`() {
        RowFilter.filter(ds(csv), 9, FilterOp.EQ, "A")
    }
}