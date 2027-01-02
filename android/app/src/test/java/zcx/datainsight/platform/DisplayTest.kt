package zcx.datainsight.platform

import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 引擎给的值 → 界面给人看的值：时刻换算、路径缩写、描述首句去重。
 *
 * 这些判据住在纯 Kotlin 层，JVM 单测直接验（不用真机）。
 */
class DisplayTest {
    @Test
    fun `ISO 时刻换成本地时刻`() {
        val original = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Shanghai"))
            assertEquals("10-26 19:54:26", formatEngineTime("2026-10-26T11:54:26.107Z"))
        } finally {
            TimeZone.setDefault(original)
        }
    }

    @Test
    fun `没有毫秒的 ISO 也能认`() {
        val original = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Shanghai"))
            assertEquals("10-26 19:54:26", formatEngineTime("2026-10-26T11:54:26Z"))
        } finally {
            TimeZone.setDefault(original)
        }
    }

    @Test
    fun `认不出的时刻原样返回不编`() {
        assertEquals("昨天", formatEngineTime("昨天"))
        assertEquals("", formatEngineTime("   "))
        /* 越界字段：宽松解析会把它进位成 2027-02-13 的某个"看起来正常"的时刻。
         * 界面宁可原样显示这串怪字符，也不能凭空造一个引擎没说过的时间（D5-T-073）。 */
        assertEquals("2026-13-45T99:00:00Z", formatEngineTime("2026-13-45T99:00:00Z"))
        /* 尾部还有没消化完的字符 = 形状不对，不是"多写了点东西"。 */
        assertEquals("2026-10-26T11:54:26Z 备注", formatEngineTime("2026-10-26T11:54:26Z 备注"))
    }

    @Test
    fun `长路径只留尾部`() {
        assertEquals("…/files/data", shortenPath("/data/user/0/zcx.datainsight/files/data"))
        assertEquals("/data", shortenPath("/data"))
        assertEquals("", shortenPath("  "))
    }

    @Test
    fun `描述首句不重复出现`() {
        val ability = demoAbility("第一句。第二句第三句。")
        assertEquals("第一句。", ability.summary)
        assertEquals("第二句第三句。", ability.detail)
        assertFalse(ability.detail.startsWith(ability.summary))
    }

    @Test
    fun `没有句号的描述整段都是首句`() {
        val ability = demoAbility("没有句号的一段说明")
        assertEquals("没有句号的一段说明", ability.summary)
        assertEquals("", ability.detail)
    }

    @Test
    fun `长计数按 K M B 缩写且小值原样`() {
        assertEquals("0", formatCompactTokens(0L))
        assertEquals("999", formatCompactTokens(999L))
        assertEquals("1K", formatCompactTokens(1000L))
        assertEquals("15K", formatCompactTokens(15500L))
        assertEquals("1M", formatCompactTokens(1000000L))
        assertEquals("2.5M", formatCompactTokens(2500000L))
        assertEquals("1B", formatCompactTokens(1000000000L))
        assertEquals("131K", formatCompactTokens(131072))
    }

    @Test
    fun `长字符数按万亿缩写并保留小值单位格式`() {
        assertEquals("0", formatCharValue(0))
        assertEquals("700", formatCharValue(700))
        assertEquals("700 字", formatCharCount(700))
        assertEquals("9999", formatCharValue(9999))
        assertEquals("1万", formatCharValue(10000))
        assertEquals("4.5万", formatCharValue(44906))
        assertEquals("4.5万字", formatCharCount(44906))
        assertEquals("1.2亿", formatCharValue(120000000))
        assertEquals("1.2亿字", formatCharCount(120000000))
    }

    @Test
    fun `正文被截断才给展开按钮`() {
        assertTrue(showExpandToggle(expanded = false, truncated = true))
        assertFalse(showExpandToggle(expanded = false, truncated = false))
    }

    @Test
    fun `展开态给的是收起按钮`() {
        assertTrue(showExpandToggle(expanded = true, truncated = false))
        assertTrue(showExpandToggle(expanded = true, truncated = true))
    }

    private fun demoAbility(description: String) = AbilityDescriptor(
        method = "insight_demo",
        description = description,
        keywords = emptyList(),
        params = emptyList(),
        timeoutSeconds = 15,
        execType = "LOCAL",
        confirmRequired = false,
    )
}
