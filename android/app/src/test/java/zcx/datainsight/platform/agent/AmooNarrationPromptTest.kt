package zcx.datainsight.platform.agent

import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** T-AMOO-NARRATE-1：叙述 prompt 只带账本事实，并明令不许编数、不许分条。 */
class AmooNarrationPromptTest {
    private val csv = "月份,渠道,金额\n2026-01,线上,10\n2026-02,线上,12\n2026-01,门店,5\n2026-02,门店,7\n"

    private fun ledgerOf(csvText: String, name: String) =
        FactLedgerBuilder.build(datasetFromParsed(name, 0L, Csv.parseDelimited(csvText)), ColumnRoles())

    @Test
    fun 提示词带上数据集与事实并禁止编数() {
        val prompt = AmooNarrationPrompt.of(ledgerOf(csv, "渠道表"))
        assertTrue(prompt.contains("数据集：渠道表"))
        assertTrue("事实列表要在", prompt.contains("事实："))
        assertTrue(prompt.contains("\n- "))
        assertTrue("要给出篇幅约束", prompt.contains("100~180"))
        assertTrue("要禁止编造数字", prompt.contains("不要编造数字"))
        assertTrue("要禁止分条列举", prompt.contains("不要分条"))
        assertTrue("不超过通道给的单条预算", prompt.length <= AmooNarrationPrompt.MAX_CHARS)
    }

    @Test
    fun 没有事实时明说不要编数字() {
        val prompt = AmooNarrationPrompt.of(ledgerOf("月份,金额\n", "空表"))
        assertTrue(prompt.contains("不要编造任何数字"))
        assertFalse("空账本不该编出事实列表", prompt.contains("\n- "))
    }
}