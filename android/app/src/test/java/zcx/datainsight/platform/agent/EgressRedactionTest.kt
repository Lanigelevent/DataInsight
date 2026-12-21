package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EgressRedactionTest {

    @Test
    fun `手机号证件邮箱与银行卡按形态替换`() {
        val (out, summary) = EgressRedaction.redact(
            "手机 13812345678，证件 11010519491231002X，邮箱 person@example.invalid，卡 4111111111111111",
        )
        assertFalse(out.contains("13812345678"))
        assertFalse(out.contains("11010519491231002X"))
        assertFalse(out.contains("person@example.invalid"))
        assertFalse(out.contains("4111111111111111"))
        assertTrue(out.contains("[手机号]"))
        assertTrue(out.contains("[身份证号]"))
        assertTrue(out.contains("[邮箱]"))
        assertTrue(out.contains("[银行卡]"))
        assertEquals(4, summary.hits)
    }

    @Test
    fun `银行卡要 Luhn，长订单号不按长度误杀`() {
        val (out, summary) = EgressRedaction.redact("订单 1234567890123456 与卡 4111111111111111")
        assertTrue("Luhn 不成立的 16 位编号不该被当卡号：$out", out.contains("1234567890123456"))
        assertTrue(out.contains("[银行卡]"))
        assertEquals(1, summary.hits)
    }

    @Test
    fun `只抹带币种前缀的金额，裸数字与日期不动`() {
        val (out, summary) = EgressRedaction.redact("金额 ¥1,234.56，另一个 1234.56，日期 2026-01-01")
        assertTrue(out.contains("[金额]"))
        assertTrue("裸数字是数据面，不许被当金额：$out", out.contains("1234.56"))
        assertTrue("日期不是金额：$out", out.contains("2026-01-01"))
        assertEquals(1, summary.hits)
    }

    @Test
    fun `自定义词表逐字替换且保留未命中的词`() {
        val (out, summary) = EgressRedaction.redact("项目甲与项目乙", listOf("项目甲", "项目甲"))
        assertEquals("[自定义词]与项目乙", out)
        assertEquals(1, summary.hits)
    }

    @Test
    fun `多条消息逐条脱敏并汇总命中`() {
        val (messages, summary) = EgressRedaction.redactMessages(
            listOf("system" to "不要泄露 13812345678", "user" to "邮箱 person@example.invalid"),
        )
        assertEquals("system", messages[0].first)
        assertEquals("不要泄露 [手机号]", messages[0].second)
        assertEquals("邮箱 [邮箱]", messages[1].second)
        assertEquals(2, summary.hits)
    }
}