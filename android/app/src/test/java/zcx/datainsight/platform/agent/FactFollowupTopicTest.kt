package zcx.datainsight.platform.agent

import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import org.junit.Assert.assertTrue
import org.junit.Test

class FactFollowupTopicTest {
    private fun ledgerOf(csv: String) =
        FactLedgerBuilder.build(datasetFromParsed("门店表", 0L, Csv.parseDelimited(csv)), ColumnRoles())

    private val twoStores = "门店,金额\nA,100\nB,50\n"

    @Test
    fun `最小与结构分布主题走各自排序与标题`() {
        val asc = FactFollowup.answer(ledgerOf(twoStores), "哪个门店最小？", "分析师")
        assertTrue(asc.contains("排名（从小到大）"))
        assertTrue("B 应在 A 前", asc.indexOf("B = 50.0") in 0 until asc.indexOf("A = 100.0"))

        val share = FactFollowup.answer(ledgerOf(twoStores), "各门店占比", "分析师")
        assertTrue(share.contains("结构分布"))
        assertTrue(share.contains("A = 100.0"))
    }

    @Test
    fun `数据规模缺失质量与列统计主题各有明确标题`() {
        val scale = FactFollowup.answer(ledgerOf(twoStores), "有多少行几列", "分析师")
        assertTrue(scale.contains("数据规模"))
        assertTrue(scale.contains("共 2 行 × 2 列"))

        val quality = FactFollowup.answer(ledgerOf(twoStores), "数据质量怎样", "分析师")
        assertTrue(quality.contains("缺失与完整性"))
        assertTrue(quality.contains("门店"))

        val stats = FactFollowup.answer(ledgerOf(twoStores), "平均值是多少", "分析师")
        assertTrue(stats.contains("列统计"))
        assertTrue(stats.contains("金额"))
    }

    @Test
    fun `缺交叉与空问题走兜底或明确说未算出`() {
        val cross = FactFollowup.answer(ledgerOf(twoStores), "二维交叉看看", "分析师")
        assertTrue(cross.contains("二维交叉"))
        assertTrue(cross.contains("没有算出二维交叉"))

        val empty = FactFollowup.answer(ledgerOf(twoStores), "   ", "分析师")
        assertTrue(empty.contains("（未填问题）"))
        assertTrue(empty.contains("全部内容"))
    }

    @Test
    fun `趋势主题在账本无趋势时明说未算`() {
        val trend = FactFollowup.answer(ledgerOf(twoStores), "最近走势怎么样", "分析师")
        assertTrue(trend.contains("分组趋势"))
        assertTrue(trend.contains("没有算出分组趋势"))
    }
}
