package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReportLengthPolicyTest {
    @Test
    fun `一页纸与快讯超过硬上限时收短并标记截断`() {
        val executive = ReportLengthPolicy.enforce("executive", "甲".repeat(500))
        assertTrue(executive.truncated)
        assertTrue(executive.text.length <= 401)
        val bulletin = ReportLengthPolicy.enforce("bulletin", "乙".repeat(400))
        assertTrue(bulletin.truncated)
        assertTrue(bulletin.text.length <= 301)
    }

    @Test
    fun `未超限或其他报告类型不截断`() {
        assertFalse(ReportLengthPolicy.enforce("executive", "短句。").truncated)
        assertEquals("原文", ReportLengthPolicy.enforce("standard", "原文").text)
        assertFalse(ReportLengthPolicy.enforce("deepdive", "长".repeat(5000)).truncated)
    }

    @Test
    fun `优先在句子或换行边界收短`() {
        val text = "第一句完整。第二句也应该完整。第三句。" + "补".repeat(400)
        val result = ReportLengthPolicy.enforce("bulletin", text)
        assertTrue(result.text.contains("第一句完整。"))
        assertTrue(result.text.endsWith("…"))
        assertFalse("不能在数字中间截断：${result.text.takeLast(12)}", result.text.substringBeforeLast('…').endsWith("1"))
    }
}
