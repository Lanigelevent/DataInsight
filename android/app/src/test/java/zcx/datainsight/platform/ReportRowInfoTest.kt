package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Test

/** R7：列表行只留一个时间——由谁生成那一截要能从副标题里稳定取出来。 */
class ReportRowInfoTest {

    private fun entry(subtitle: String) = ArchivedReport(
        id = "a|b|c|1", savedAt = 0L, title = "标题", subtitle = subtitle, markdown = "# 正文",
    )

    @Test
    fun `由谁生成与生成时间分开取`() {
        val e = entry("不使用 AI 模型（固定规则） · 2026-11-19 01:23:30")
        assertEquals("不使用 AI 模型（固定规则）", e.executorLabel)
    }

    @Test
    fun `没有生成时间时副标题整串就是由谁生成`() {
        assertEquals("未标注由谁生成", entry("未标注由谁生成").executorLabel)
    }

    @Test
    fun `由谁生成自身含分隔符时不被截断`() {
        val e = entry("模型 · 轻量档 · 2026-11-19 01:23:30")
        assertEquals("模型 · 轻量档", e.executorLabel)
    }

    @Test
    fun `末段不是时间时整串都是由谁生成`() {
        assertEquals("不使用 AI 模型 · 无模型", entry("不使用 AI 模型 · 无模型").executorLabel)
    }
}