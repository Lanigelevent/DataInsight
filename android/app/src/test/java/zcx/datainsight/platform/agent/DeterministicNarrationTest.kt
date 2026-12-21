package zcx.datainsight.platform.agent

import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import com.stragent.core.report.AnomalySeverity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 确定性叙述（决策 S1）：不叫模型也要交出一份东西，但那份东西里不许有一个编出来的数。 */
class DeterministicNarrationTest {
    private val channelCsv = "月份,渠道,金额\n2026-01,线上,10\n2026-02,线上,12\n2026-01,门店,5\n2026-02,门店,7\n"

    private fun ledgerOf(csv: String, name: String) =
        FactLedgerBuilder.build(datasetFromParsed(name, 0L, Csv.parseDelimited(csv)), ColumnRoles())

    @Test
    fun 空数据那一档是未核对不是通过() {
        val out = DeterministicNarration.of(ledgerOf("月份,金额\n", "空表"), reason = null)
        assertTrue("概览段要在", out.markdown.contains("## 概览"))
        assertTrue("聚合缺位要明说不编数", out.markdown.contains("不编数"))
        assertEquals(
            "没有可核对的数 ⇒ SKIPPED；把这一档报成 PASSED 就是 C-040 禁的那件事",
            ProvenanceVerdict.SKIPPED,
            out.provenance,
        )
    }

    @Test
    fun 关键数字逐字来自账本不加工() {
        val ledger = ledgerOf(channelCsv, "渠道表")
        val out = DeterministicNarration.of(ledger, reason = null)
        val facts = out.markdown.lineSequence()
            .filter { it.startsWith("- ") && it.contains("（") && it.endsWith("行）") }
            .toList()
        assertEquals(ledger.aggregates.take(6).size, facts.size)
        for ((index, line) in facts.withIndex()) {
            val item = ledger.aggregates[index]
            assertEquals("- ${item.label} = ${item.value}（${item.count} 行）", line)
        }
    }

    @Test
    fun 正文里的数字都能在账本里对上() {
        val ledger = ledgerOf(channelCsv, "渠道表")
        val out = DeterministicNarration.of(ledger, reason = null)
        val supply = buildSet {
            add(ledger.rows.toString())
            ledger.aggregates.forEach { add(it.value.toString()); add(it.count.toString()) }
            ledger.columns.forEach { add(it.count.toString()); add(it.missing.toString()) }
        }
        val numbersInFactsSection = out.markdown
            .substringAfter("## 关键数字")
            .substringBefore("## ")
            .let { Regex("""\d+(?:\.\d+)?""").findAll(it).map { m -> m.value }.toList() }
        for (number in numbersInFactsSection) {
            assertTrue("正文出现了账本里没有的数「$number」", supply.any { it == number || it.endsWith(number) })
        }
    }

    @Test
    fun 低度异常不进正文() {
        val ledger = ledgerOf(channelCsv, "渠道表")
        val out = DeterministicNarration.of(ledger, reason = null)
        val low = ledger.anomalies.findings.filter { it.severity == AnomalySeverity.LOW }
        low.forEach { assertFalse("LOW 档不该出现在异常段", out.markdown.contains(it.detail)) }
    }

    @Test
    fun 算得出趋势时不写那句没有趋势() {
        val trendLedger = ledgerOf(channelCsv, "渠道表")
        val withTrend = DeterministicNarration.of(trendLedger, reason = null)
        // 条件式断言会造出"这一格今天什么都没验"的恒绿：这里把两边都钉住——
        // 那句话出现 ⟺ 账本真的没算出趋势。trend 在不在都验得到，不随数据形状漂。
        assertEquals(
            "趋势缺位句只该在账本没算出趋势时出现",
            trendLedger.trend == null,
            withTrend.markdown.contains("这一轮没有算出分组趋势"),
        )
        val without = DeterministicNarration.of(ledgerOf("月份,金额\n", "空表"), reason = null)
        assertTrue("空账本要说出缺的是哪一段", without.markdown.contains("这一轮没有算出分组趋势"))
    }

    @Test
    fun 为什么没走模型这句话只留在折叠诊断里() {
        val ledger = ledgerOf(channelCsv, "渠道表")
        val named = DeterministicNarration.of(ledger, reason = "选了 API Key 通道但还没填 Key")
        assertFalse("正文不再夹带过程说明", named.markdown.contains("选了 API Key 通道但还没填 Key"))
        assertTrue("具体原因要保留在诊断里", named.diagnostics.contains("选了 API Key 通道但还没填 Key"))

        val blank = DeterministicNarration.of(ledger, reason = "   ")
        assertTrue("空白原因退回如实默认句", blank.diagnostics.contains("这一轮没有选择模型通道"))
    }

    @Test
    fun AMOO叙述只换概览且数字核验照跑() {
        val ledger = ledgerOf(channelCsv, "渠道表")
        val out = DeterministicNarration.withAmooNarration(ledger, "线上与门店两个渠道在两个月里都在增长。")
        assertTrue("模型叙述替换概览段", out.markdown.contains("线上与门店两个渠道在两个月里都在增长。"))
        assertTrue("要标明叙述归属", out.markdown.contains("由手机系统助手 AMOO 撰写"))
        assertTrue("关键数字段仍由账本给出", out.markdown.contains("## 关键数字"))
        assertFalse("没编数不该核验失败", out.provenance == ProvenanceVerdict.FAILED)
    }

    @Test
    fun AMOO叙述里编了账本外的数就核验失败() {
        val ledger = ledgerOf(channelCsv, "渠道表")
        val out = DeterministicNarration.withAmooNarration(ledger, "这份数据的金额增长了 999 倍。")
        assertEquals("编出来的数必须被同一把尺子抓到", ProvenanceVerdict.FAILED, out.provenance)
    }
}
