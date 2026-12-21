package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 收件文件名净化：外部来源的名字不可信，但必须留下一个能落盘、能显示的名字。 */
class InboxNameTest {
    @Test
    fun `路径只留最后一段`() {
        assertEquals("销售.xlsx", InboxName.safe("/sdcard/Download/销售.xlsx"))
        assertEquals("销售.xlsx", InboxName.safe("C:\\Users\\me\\销售.xlsx"))
    }

    @Test
    fun `保留字符换成下划线`() {
        assertEquals("b_c_d", InboxName.safe("a/b:c*d"))
        assertEquals("问号_", InboxName.safe("问号?"))
    }

    @Test
    fun `控制字符被滤掉 前后空白被裁掉`() {
        assertEquals("报告", InboxName.safe(" 报\u0000告 "))
    }

    @Test
    fun `前导点被去掉 不产生隐藏文件`() {
        assertEquals("hidden.csv", InboxName.safe("...hidden.csv"))
        assertFalse(InboxName.safe(".x").startsWith("."))
    }

    @Test
    fun `空名字与点号走兜底`() {
        assertEquals(InboxName.Fallback, InboxName.safe(null))
        assertEquals(InboxName.Fallback, InboxName.safe("   "))
        assertEquals(InboxName.Fallback, InboxName.safe(".."))
        assertEquals(InboxName.Fallback, InboxName.safe("."))
    }

    @Test
    fun `超长名字截断但保留短扩展名`() {
        val long = "数据".repeat(60) + ".xlsx"
        val safe = InboxName.safe(long)
        assertEquals(InboxName.MaxLength, safe.length)
        assertTrue(safe.endsWith(".xlsx"))
    }

    @Test
    fun `超长且扩展名太长时直接截断`() {
        val long = "数据".repeat(60) + "." + "x".repeat(20)
        val safe = InboxName.safe(long)
        assertEquals(InboxName.MaxLength, safe.length)
        assertFalse(safe.contains("."))
    }

    @Test
    fun `普通中文名原样保留`() {
        assertEquals("10月门店销售.xlsx", InboxName.safe("10月门店销售.xlsx"))
    }
}
