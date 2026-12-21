package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReportResponseSanitizerTest {
    @Test
    fun `thinking tags are removed from body and retained`() {
        val result = ReportResponseSanitizer.sanitize(
            "<thinking>先核对数据，再组织章节。</thinking>\n\n## 结论\n\n销售额为 4450。",
        )
        assertEquals("## 结论\n\n销售额为 4450。", result.body)
        assertTrue(result.diagnostics.contains("先核对数据"))
        assertFalse(result.body.contains("思考"))
    }

    @Test
    fun `process headings and everything after them are folded`() {
        val result = ReportResponseSanitizer.sanitize(
            "## 报告正文\n\n客观结论。\n\n## 推理说明\n\n内部推导。\n\n## 调试信息\n\nrequest=1",
        )
        assertEquals("## 报告正文\n\n客观结论。", result.body)
        assertTrue(result.diagnostics.contains("内部推导"))
        assertTrue(result.diagnostics.contains("request=1"))
    }

    @Test
    fun `ordinary report headings are not treated as diagnostics`() {
        val raw = "## 分析要点\n\n- 数据完整。\n\n## 报告正文\n\n正文。"
        val result = ReportResponseSanitizer.sanitize(raw)
        assertEquals(raw, result.body)
        assertEquals("", result.diagnostics)
    }

    @Test
    fun `bare reasoning without report structure is invalid and retained`() {
        val raw = "Okay, let's see. The user provided a data brief. First, I need to check the numbers."
        val result = ReportResponseSanitizer.sanitize(raw, requireReportShape = true)
        assertFalse(result.isValid)
        assertEquals("", result.body)
        assertTrue(result.diagnostics.contains("Okay, let's see"))
    }

    @Test
    fun `reasoning preamble before a real report heading is folded`() {
        val raw = "Okay, let's see. First, I need to organize the report.\n\n**核心指标分析**\n\n销售额为 4450。"
        val result = ReportResponseSanitizer.sanitize(raw, requireReportShape = true)
        assertTrue(result.isValid)
        assertEquals("**核心指标分析**\n\n销售额为 4450。", result.body)
        assertTrue(result.diagnostics.contains("Okay, let's see"))
    }

    @Test
    fun `plain report prose without reasoning markers remains valid`() {
        val raw = "销售额为 4450，较上期增长 12%。数据来自本机沙箱。"
        val result = ReportResponseSanitizer.sanitize(raw, requireReportShape = true)
        assertTrue(result.isValid)
        assertEquals(raw, result.body)
    }

    @Test
    fun `embedded continuation reasoning invalidates report and is retained`() {
        val raw = "#### 运营建议\n\n- 区域优化：加强销售激励。\n\n" +
            "然后，用户可能在此处被截断，所以需要从“#### 运营建议”之后继续。\n\n" +
            "#### 运营建议\n\n- 区域优化：加强销售激励，并跟踪月度销售额。"
        val result = ReportResponseSanitizer.sanitize(raw, requireReportShape = true)
        assertFalse(result.isValid)
        assertEquals("", result.body)
        assertTrue(result.diagnostics.contains("用户可能在此处被截断"))
        assertTrue(result.diagnostics.contains("#### 运营建议"))
    }

    @Test
    fun `ordinary report prose mentioning users is not treated as reasoning`() {
        val raw = "## 用户反馈\n\n用户希望报告保持专业严谨的风格，报告据此列出可核验的数据。"
        val result = ReportResponseSanitizer.sanitize(raw, requireReportShape = true)
        assertTrue(result.isValid)
        assertEquals(raw, result.body)
        assertEquals("", result.diagnostics)
    }

    @Test
    fun `followup reasoning draft is invalid and retained`() {
        val raw = "好的，用户现在提到“topstore”，需要根据之前提供的数据摘要和首轮报告来分析这个问题。首先，我需要回顾之前的对话内容。"
        val result = ReportResponseSanitizer.sanitizeFollowup(raw)
        assertFalse(result.isValid)
        assertEquals("", result.body)
        assertTrue(result.diagnostics.contains("好的，用户现在提到"))
    }

    @Test
    fun `ordinary followup answer remains valid`() {
        val raw = "topstore 对应 West 门店；2026-02 销售额为 760 万元，较 2026-01 的 980 万元下降。"
        val result = ReportResponseSanitizer.sanitizeFollowup(raw)
        assertTrue(result.isValid)
        assertEquals(raw, result.body)
        assertEquals("", result.diagnostics)
    }
}
